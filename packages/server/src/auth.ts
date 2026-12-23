import type { Express, Request, Response, NextFunction } from 'express'
import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { rateLimit } from 'express-rate-limit'
import { normalizeAllergens, profileSchema, type Profile } from '../../contracts/src/index.js'
import { db, transaction } from './db.js'
import { invalidate } from './commerce.js'

const centers: Record<Profile['city'], [number, number]> = {
  Bengaluru: [12.96194, 77.595915],
  Mumbai: [19.0527, 72.871245],
  Delhi: [28.62273, 77.215905],
  Hyderabad: [17.381755, 78.45808],
  Pune: [18.51207, 73.86963],
  Chennai: [13.063035, 80.266845],
}
const input = profileSchema
  .partial({ lat: true, lng: true, address: true })
  .extend({
    allergens: profileSchema.shape.allergens.default([]),
    budget: profileSchema.shape.budget.default(500),
  })
const credentials = z.strictObject({
  email: z.string().trim().email().max(254).toLowerCase(),
  password: z.string().min(8).max(128),
})
export function problem(code: string, message: string, status = 400) {
  return Object.assign(new Error(message), { code, status })
}
function profile(data: unknown): Profile {
  const p = input.parse(data)
  const [lat, lng] = centers[p.city]
  if ((p.lat == null) !== (p.lng == null))
    throw problem('INVALID_COORDINATES', 'Provide both latitude and longitude.')
  return {
    ...p,
    address: p.address ?? p.city,
    lat: p.lat ?? lat,
    lng: p.lng ?? lng,
    allergens: normalizeAllergens(p.allergens),
  }
}
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 67108864 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const day = 86400000
function issue(id: string, lifetime: number) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('INSERT INTO sessions(hash,user_id,expires_at) VALUES (?,?,?)').run(
    hash(token),
    id,
    Date.now() + lifetime,
  )
  return token
}
function create(p: Profile, email: string | null = null, password: string | null = null) {
  return transaction(() => {
    const id = randomUUID()
    db.prepare('INSERT INTO users(id,email,password_hash,profile,created_at) VALUES(?,?,?,?,?)').run(
      id,
      email,
      password,
      JSON.stringify(p),
      Date.now(),
    )
    return issue(id, email ? 7 * day : day)
  })
}
export function validSession(token: string) {
  return !!db.prepare('SELECT 1 FROM sessions WHERE hash=? AND expires_at>?').get(hash(token), Date.now())
}
export function authorize(req: Request, res: Response, next: NextFunction) {
  const bearer = req.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1]
  const token =
    bearer ??
    (/^\/mcp\/?$/i.test(req.path) || req.get('authorization')
      ? undefined
      : req.get('cookie')?.match(/(?:^|;\s*)twiggy=([\w-]{43})(?:;|$)/)?.[1])
  const row =
    token &&
    db
      .prepare(
        'SELECT u.id,u.profile,u.email FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.hash=? AND s.expires_at>?',
      )
      .get(hash(token), Date.now())
  if (!row || !token) {
    res.set('WWW-Authenticate', 'Bearer realm="Twiggy"')
    return next(problem('UNAUTHORIZED', 'Sign in or supply a valid bearer token.', 401))
  }
  res.locals.user = { id: String(row.id), email: row.email, profile: JSON.parse(String(row.profile)), token }
  next()
}
const cookie = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.COOKIE_SECURE === 'true',
  path: '/',
}
export function authRoutes(app: Express) {
  const limit = rateLimit({ windowMs: 60000, limit: 20, standardHeaders: true, legacyHeaders: false })
  app.post('/api/eval/token', rateLimit({ windowMs: 60000, limit: 120 }), (req, res) => {
    const p = profile(req.body)
    res.status(200).json({ token: create(p) })
  })
  app.post('/api/auth/signup', limit, async (req, res) => {
    const { email, password, profile: raw } = credentials.extend({ profile: input }).parse(req.body)
    const p = profile(raw)
    const salt = randomBytes(16).toString('hex')
    const value = salt + ':' + (await derive(password, salt)).toString('hex')
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email))
      throw problem('ACCOUNT_EXISTS', 'An account already exists for this email.', 409)
    res
      .cookie('twiggy', create(p, email, value), { ...cookie, maxAge: 7 * day })
      .status(201)
      .json({ email, profile: p })
  })
  app.post('/api/auth/login', limit, async (req, res) => {
    const { email, password } = credentials.parse(req.body)
    const user = db.prepare('SELECT * FROM users WHERE email=?').get(email)
    const [salt, key] = String(user?.password_hash ?? 'invalid:').split(':')
    const submitted = await derive(password, salt)
    if (!user || !timingSafeEqual(submitted, Buffer.from(key, 'hex')))
      throw problem('INVALID_LOGIN', 'Incorrect email or password.', 401)
    res
      .cookie('twiggy', issue(String(user.id), 7 * day), { ...cookie, maxAge: 7 * day })
      .json({ email, profile: JSON.parse(String(user.profile)) })
  })
  app.post('/api/auth/logout', authorize, (_req, res) => {
    db.prepare('DELETE FROM sessions WHERE hash=?').run(hash(res.locals.user.token))
    res.clearCookie('twiggy', cookie).json({ ok: true })
  })
  app.get('/api/me', authorize, (_req, res) => {
    const { email, profile } = res.locals.user
    res.json({ email, profile })
  })
  app.put('/api/profile', authorize, (req, res) => {
    const { id, email } = res.locals.user
    if (!email) throw problem('EVAL_PROFILE_LOCKED', 'Evaluation profiles are fixed.', 403)
    const p = profile(req.body)
    transaction(() => {
      invalidate(id)
      db.prepare('UPDATE users SET profile=? WHERE id=?').run(JSON.stringify(p), id)
      db.prepare('DELETE FROM conversations WHERE user_id=?').run(id)
    })
    res.json({ email, profile: p })
  })
}
export function prune() {
  const now = Date.now()
  transaction(() => {
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now)
    db.prepare('DELETE FROM confirmations WHERE expires_at<?').run(now - day)
    db.prepare(
      'DELETE FROM users WHERE email IS NULL AND created_at<? AND NOT EXISTS(SELECT 1 FROM sessions WHERE user_id=users.id)',
    ).run(now - day)
  })
}
