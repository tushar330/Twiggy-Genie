import request from 'supertest'
import { beforeAll, describe, it, expect, vi } from 'vitest'
import { createApp } from '../packages/server/src/app.js'
import { db } from '../packages/server/src/db.js'
import { seed } from '../packages/server/src/seed.js'
const app = createApp()
beforeAll(() => seed())
const profile = {
  city: 'Bengaluru',
  address: 'Test Street',
  diet: 'veg',
  allergens: ['peanuts'],
  budget: 500,
}
describe('HTTP account and session security', () => {
  it('hashes credentials, revokes the session, and allows a new login', async () => {
    const browser = request.agent(app)
    const login = { email: 'alice@example.org', password: 'test-account-pass' }
    const signup = await browser
      .post('/api/auth/signup')
      .send({ ...login, profile })
      .expect(201)
    expect(signup.body.profile.allergens).toEqual(['peanut'])
    expect(signup.headers['set-cookie'][0]).toContain('HttpOnly')
    const row = db.prepare('SELECT password_hash FROM users WHERE email=?').get(login.email)!
    expect(row.password_hash).not.toContain(login.password)
    await browser.get('/api/me').expect(200)
    for (const path of ['/mcp', '/mcp/', '/MCP']) await browser.post(path).send({}).expect(401)
    await browser.post('/api/tools/add_to_cart').send({ dish_id: 'D0001' }).expect(200)
    const preview = await browser.post('/api/tools/preview_order').send({}).expect(200)
    await browser
      .put('/api/profile')
      .send({ ...profile, budget: 300 })
      .expect(200)
    await browser
      .post('/api/tools/place_order')
      .send({ confirmation_id: preview.body.confirmation_id })
      .expect(400)
    await browser.post('/api/auth/logout').send({}).expect(200)
    await browser.get('/api/me').set('Cookie', signup.headers['set-cookie'][0].split(';')[0]).expect(401)
    await browser
      .post('/api/auth/login')
      .send({ ...login, password: 'wrong-password' })
      .expect(401)
    await browser.post('/api/auth/login').send(login).expect(200)
    expect((await browser.get('/api/me')).body.profile.budget).toBe(300)
  })
  it('isolates eval identities and locks their constraints', async () => {
    const create = () => request(app).post('/api/eval/token').send(profile).expect(200)
    const [a, b] = await Promise.all([create(), create()])
    expect(Object.keys(a.body)).toEqual(['token'])
    expect(a.body.token).not.toEqual(b.body.token)
    const bearer = 'Bearer ' + a.body.token
    await request(app)
      .put('/api/profile')
      .set('Authorization', bearer)
      .send({ ...profile, diet: 'nonveg' })
      .expect(403)
    await request(app)
      .post('/api/tools/add_to_cart')
      .set('Authorization', bearer)
      .send({ dish_id: 'D0001' })
      .expect(200)
    const cart = await request(app)
      .post('/api/tools/view_cart')
      .set('Authorization', 'Bearer ' + b.body.token)
      .send({})
      .expect(200)
    expect(cart.body.items).toHaveLength(0)
    await request(app).post('/api/tools/constructor').set('Authorization', bearer).send({}).expect(404)
  })
  it('allows the managed HTTPS domain while rejecting other public origins', async () => {
    vi.stubEnv('RENDER', 'true')
    vi.stubEnv('RENDER_EXTERNAL_URL', 'https://twiggy-test.onrender.com')
    vi.stubEnv('PUBLIC_ORIGIN', '')
    try {
      const hosted = createApp()
      const target = request(hosted)
      await target.get('/healthz').set('Host', 'twiggy-test.onrender.com').expect(200)
      await target.get('/healthz').set('Host', 'wrong.example').expect(403)
      await target
        .post('/api/eval/token')
        .set('Host', 'twiggy-test.onrender.com')
        .set('Origin', 'https://twiggy-test.onrender.com')
        .send(profile)
        .expect(200)
      await target
        .post('/api/eval/token')
        .set('Host', 'twiggy-test.onrender.com')
        .set('Origin', 'https://wrong.example')
        .send(profile)
        .expect(403)
      await target.get('/healthz').set('Host', '127.0.0.1:10000').expect(200)
    } finally {
      vi.unstubAllEnvs()
    }
  })
  it('rejects unknown allergen labels, invalid coordinates and malicious origins', async () => {
    for (const patch of [
      { allergens: ['unknown-allergen'] },
      { lat: 10 },
      { budget: -1 },
      { diet: 'invalid' },
      { user_id: 'spoof' },
    ]) {
      await request(app)
        .post('/api/eval/token')
        .send({ ...profile, ...patch })
        .expect(400)
    }
    await request(app)
      .post('/api/eval/token')
      .set('Origin', 'https://example.invalid')
      .send(profile)
      .expect(403)
    await request(app).get('/api/me').set('Host', 'example.invalid').expect(403)
  })
})
