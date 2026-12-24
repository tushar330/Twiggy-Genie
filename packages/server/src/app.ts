import express, { type Response, type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { authRoutes, authorize, problem, prune, validSession } from './auth.js'
import { db } from './db.js'
import { history, tick } from './commerce.js'
import { connectMcp, execute, publicError, rpc } from './mcp.js'

import { seed } from './seed.js'

function stream(res: Response) {
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders()
  return (type: string, data: unknown) => {
    if (!res.destroyed && !res.writableEnded)
      res.write('event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n')
  }
}
function sanitize(data: unknown) {
  return JSON.parse(
    JSON.stringify(data, (k, v) =>
      ['confirmation_id', 'second_challenge', 'token'].includes(k) ? undefined : v,
    ),
  )
}
export function createApp() {
  const app = express()
  const busy = new Set<string>()
  // Only trust the hosting proxy when running behind its managed ingress.
  const onRender = process.env.RENDER === 'true'
  if (onRender) app.set('trust proxy', 1)
  const publicUrl = process.env.PUBLIC_ORIGIN || (onRender && process.env.RENDER_EXTERNAL_URL)
  const allowed = publicUrl ? new URL(publicUrl).origin : undefined
  app.disable('x-powered-by')
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': null } },
      strictTransportSecurity: process.env.COOKIE_SECURE === 'true' ? undefined : false,
    }),
  )
  app.use((req, res, next) => {
    if (/^\/(?:api\/|mcp\/?$)/i.test(req.path)) res.set('Cache-Control', 'no-store')
    const origin = req.get('origin')
    if (
      origin &&
      origin !== allowed &&
      (allowed || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
    )
      return next(problem('ORIGIN_DENIED', 'Untrusted origin.', 403))
    if (!allowed && !['127.0.0.1', 'localhost', '[::1]'].includes(req.hostname))
      return next(problem('HOST_DENIED', 'Configure PUBLIC_ORIGIN for remote access.', 403))
    if (allowed && !['127.0.0.1', 'localhost', '[::1]', new URL(allowed).hostname].includes(req.hostname))
      return next(problem('HOST_DENIED', 'Unexpected host.', 403))
    if (
      ['POST', 'PUT'].includes(req.method) &&
      req.path.toLowerCase().startsWith('/api/') &&
      !req.is('application/json') &&
      req.path !== '/api/auth/logout'
    )
      return next(problem('JSON_REQUIRED', 'Use application/json.', 415))
    next()
  })
  app.use(express.json({ limit: '32kb' }))
  app.get('/healthz', (_req, res) => {
    const ready = !!db.prepare('SELECT 1 FROM restaurants LIMIT 1').get()
    res.status(ready ? 200 : 503).json({ ready })
  })
  authRoutes(app)
  app.all('/mcp', authorize, rpc)
  app.post('/api/tools/:name', authorize, (req, res) => {
    res.json(execute(res.locals.user.id, String(req.params.name), req.body))
  })
  app.get('/api/orders', authorize, (_req, res) => {
    res.json({ orders: history(res.locals.user.id) })
  })
  app.get('/api/events', authorize, (_req, res) => {
    const emit = stream(res)
    let last = '',
      heartbeat = 0
    const send = () => {
      if (!validSession(res.locals.user.token)) {
        res.end()
        return
      }
      const orders = history(res.locals.user.id)
      const current = JSON.stringify(orders)
      if (current !== last) {
        emit('orders', { orders })
        last = current
      } else if (++heartbeat % 15 === 0) res.write(': keepalive\n\n')
    }
    send()
    const timer = setInterval(send, 1000)
    const expiry = setTimeout(() => res.end(), 300000)
    res.once('close', () => {
      clearInterval(timer)
      clearTimeout(expiry)
    })
  })
  app.post(
    '/api/chat',
    authorize,
    rateLimit({ windowMs: 60000, limit: 40, keyGenerator: (_req, res) => res.locals.user.id }),
    async (req, res) => {
      const { message } = z.strictObject({ message: z.string().trim().min(1).max(1500) }).parse(req.body)
      const { id, profile, token } = res.locals.user
      if (busy.has(id)) throw problem('CHAT_BUSY', 'Wait for the previous message to finish.', 409)
      busy.add(id)
      const emit = stream(res)
      const keepalive = setInterval(() => res.write(': processing\n\n'), 15000)
      let mcp: Awaited<ReturnType<typeof connectMcp>> | undefined
      try {
        // Always use loopback here. An untrusted Host header must never receive our bearer.
        mcp = await connectMcp('http://127.0.0.1:' + req.socket.localPort, token)
        const state = JSON.parse(
          String(db.prepare('SELECT state FROM conversations WHERE user_id=?').get(id)?.state ?? '{}'),
        )
        const call = async (name: string, args: Record<string, unknown> = {}) => {
          if (res.destroyed) throw problem('DISCONNECTED', 'Client disconnected.')
          const start = performance.now()
          try {
            const result = await mcp!.call(name, args)
            emit('tool', sanitize({ name, args, result, ms: Math.round(performance.now() - start) }))
            return result
          } catch (e) {
            emit(
              'tool',
              sanitize({ name, args, error: publicError(e), ms: Math.round(performance.now() - start) }),
            )
            throw e
          }
        }
        const { chat } = await import('../../agent/src/index.js')
        const result = await chat({ message, profile, state, call, emit, history: history(id) })
        if (db.prepare('SELECT profile FROM users WHERE id=?').get(id)?.profile === JSON.stringify(profile)) {
          db.prepare(
            'INSERT INTO conversations(user_id,state) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET state=excluded.state',
          ).run(id, JSON.stringify(result.state))
        }
        const cart = await call('view_cart', {})
        emit('done', {
          reply: result.reply,
          kind: result.kind,
          usage: result.usage,
          choices:
            result.kind === 'suggest'
              ? result.state.choices?.map((choice) => ({
                  ...choice,
                  quantity: result.state.choiceQuantity ?? 1,
                }))
              : undefined,
          cart,
        })
      } catch (e) {
        emit('error', publicError(e))
      } finally {
        clearInterval(keepalive)
        busy.delete(id)
        res.end()
        await mcp?.close()
      }
    },
  )
  const dist = resolve('packages/web/dist')
  if (existsSync(resolve(dist, 'index.html'))) {
    app.use(express.static(dist))
    app.get(/^\/(?!api(?:\/|$)|mcp(?:\/|$)).*/, (_req, res) => res.sendFile(resolve(dist, 'index.html')))
  }
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } })
  })
  const handle: ErrorRequestHandler = (err, _req, res, _next) => {
    if (res.headersSent) {
      res.end()
      return
    }
    const error = publicError(err)
    res.status(error.code === 'INTERNAL' ? 500 : err.status || 400).json({ error })
  }
  app.use(handle)
  return app
}
export async function start(port = Number(process.env.PORT || 3000), host = '127.0.0.1') {
  if (!db.prepare('SELECT 1 FROM restaurants LIMIT 1').get()) seed()
  tick()
  prune()
  const server = createApp().listen(port, host)
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  const lifecycle = setInterval(
    tick,
    Math.max(100, Math.min(1000, Number(process.env.ORDER_STEP_MS) || 30000)),
  )
  const cleanup = setInterval(prune, 3600000)
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Cannot determine listening port')
  const origin = 'http://127.0.0.1:' + address.port
  return {
    origin,
    close: async () => {
      clearInterval(lifecycle)
      clearInterval(cleanup)
      await new Promise<void>((done) => {
        server.close(() => done())
        server.closeAllConnections()
      })
    },
  }
}
