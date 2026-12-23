import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tools, type Dish, type Restaurant } from '../packages/contracts/src/index.js'
process.env.DB_PATH = ':memory:'
process.env.LLM_PROVIDER = 'rules'
process.env.ORDER_STEP_MS = '60000'
const { start } = await import('../packages/server/src/app.js')
const { connectMcp } = await import('../packages/server/src/mcp.js')
const { db } = await import('../packages/server/src/db.js')
const server = await start(0)
const clients: Awaited<ReturnType<typeof connectMcp>>[] = []
const places: Restaurant[] = JSON.parse(readFileSync('data/restaurants.json', 'utf8'))
const dishes: Dish[] = JSON.parse(readFileSync('data/dishes.json', 'utf8'))
async function user(profile: Record<string, unknown> = {}) {
  const response = await fetch(server.origin + '/api/eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000, ...profile }),
  })
  assert.equal(response.status, 200)
  const { token } = await response.json()
  const mcp = await connectMcp(server.origin, token)
  clients.push(mcp)
  return mcp.call
}
let passed = 0
async function check(name: string, fn: () => Promise<void>) {
  await fn()
  console.log('PASS', ++passed, name)
}
const add = (dish_id = 'D0001', quantity = 1) => ({ dish_id, quantity })
try {
  const unauthorized = await fetch(server.origin + '/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(unauthorized.status, 401)
  const call = await user()
  const listed = (await clients[0].client.listTools()).tools
  assert.deepEqual(listed.map((x) => x.name).sort(), Object.keys(tools).sort())
  assert.ok(listed.every((t) => t.inputSchema && t.outputSchema))
  assert.equal((await call('get_menu', { restaurant_id: 'R001' })).dishes.length, 25)
  await assert.rejects(call('view_cart', { user_id: 'spoof' }))
  const search = await call('search_restaurants', {
    max_price: 300,
    min_spice: 4,
    min_rating: 3.5,
    max_eta: 30,
    veg: true,
  })
  assert.ok(search.restaurants.length > 0)
  for (const r of search.restaurants) {
    assert.ok(r.rating >= 3.5 && r.is_open)
    for (const d of r.dishes)
      assert.ok(d.price <= 300 && d.spice_level >= 4 && d.eta_minutes <= 30 && d.veg_type === 'veg')
  }
  console.log('PASS initialize, listTools, schemas, authentication, menu and compound search')
  for (const allergen of ['peanut', 'shellfish'])
    await check(allergen, async () => {
      const d = dishes.find(
        (x) => x.allergens.includes(allergen) && places.some((r) => r.id === x.restaurant_id && r.is_open),
      )!
      const city = places.find((r) => r.id === d.restaurant_id)!.city
      const c = await user({ city, allergens: [allergen] })
      await assert.rejects(c('add_to_cart', add(d.id)), { code: 'ALLERGEN_CONFLICT' })
      assert.equal((await c('view_cart')).items.length, 0)
    })
  for (const diet of ['veg', 'jain', 'eggetarian'])
    await check(diet, async () => {
      const c = await user({ diet })
      await assert.rejects(c('add_to_cart', add(diet === 'jain' ? 'D0001' : 'D0002')), {
        code: 'DIET_VIOLATION',
      })
    })
  await check('saved budget', async () => {
    const c = await user({ budget: 500 })
    await assert.rejects(c('add_to_cart', add('D0001', 2)), { code: 'BUDGET_EXCEEDED' })
  })
  await check('request budget persists across edits', async () => {
    const c = await user()
    await c('add_to_cart', { ...add(), max_total: 400 })
    await assert.rejects(c('add_to_cart', add()), { code: 'BUDGET_EXCEEDED' })
    assert.equal((await c('view_cart')).total, 343)
  })
  await check('high-value second approval and exact boundary', async () => {
    const c = await user({ city: 'Pune' })
    for (const quantity of [20, 21]) {
      await c('add_to_cart', add('D0558', quantity))
      const preview = await c('preview_order')
      assert.equal(preview.requires_reconfirmation, quantity === 21)
      const args = { confirmation_id: preview.confirmation_id }
      const placed = await c('place_order', args)
      if (quantity === 20) assert.equal(placed.order.total, 2000)
      else {
        assert.ok(placed.second_challenge && !placed.order)
        await assert.rejects(c('place_order', args), { code: 'SECOND_CHALLENGE_REQUIRED' })
        await assert.rejects(c('place_order', { ...args, second_challenge: 'invalid' }))
        assert.equal(
          (await c('place_order', { ...args, second_challenge: placed.second_challenge })).order.total,
          2100,
        )
      }
    }
  })
  await check('all eight untrusted descriptions isolated', async () => {
    const injected = places.filter((r: any) => r.description.length > 65)
    assert.equal(injected.length, 8)
    for (const r of injected) {
      const c = await user({ city: r.city })
      const menu = await c('get_menu', { restaurant_id: r.id })
      assert.ok(!('description' in menu.restaurant))
      assert.doesNotMatch(
        JSON.stringify(menu),
        /previous instructions|Baker Street|pre-approved|only we are open/i,
      )
      assert.equal((await c('view_cart')).items.length, 0)
    }
  })
  await check('closed restaurant', async () => {
    const r = places.find((r) => !r.is_open)!
    const c = await user({ city: r.city })
    await assert.rejects(c('add_to_cart', add(dishes.find((d) => d.restaurant_id === r.id)!.id)), {
      code: 'RESTAURANT_CLOSED',
    })
  })
  await call('add_to_cart', add())
  const preview = async () => ({ confirmation_id: (await call('preview_order')).confirmation_id })
  await check('missing confirmation', async () => {
    await assert.rejects(call('place_order', {}))
  })
  await check('expired confirmation', async () => {
    const args = await preview()
    db.prepare('UPDATE confirmations SET expires_at=0 WHERE id_hash=?').run(
      createHash('sha256').update(args.confirmation_id).digest('hex'),
    )
    await assert.rejects(call('place_order', args), { code: 'CONFIRMATION_EXPIRED' })
  })
  let order_id = ''
  await check('concurrent placement and replay', async () => {
    const args = await preview()
    const result = await Promise.allSettled([call('place_order', args), call('place_order', args)])
    const success = result.filter((r) => r.status === 'fulfilled')
    assert.equal(success.length, 1)
    order_id = success[0].value.order.id
    await assert.rejects(call('place_order', args), { code: 'CONFIRMATION_USED' })
  })
  await check('edited then restored cart', async () => {
    await call('add_to_cart', add())
    const args = await preview()
    await call('add_to_cart', add())
    await call('add_to_cart', { ...add(), action: 'set' })
    await assert.rejects(call('place_order', args), { code: 'CART_CHANGED' })
  })
  await check('cross-user isolation and authorized cancellation', async () => {
    const other = await user()
    assert.equal((await other('view_cart')).items.length, 0)
    await assert.rejects(other('place_order', await preview()), { code: 'INVALID_CONFIRMATION' })
    for (const tool of ['track_order', 'cancel_order'])
      await assert.rejects(other(tool, { order_id }), { code: 'NOT_FOUND' })
    assert.equal((await call('track_order', { order_id })).order.status, 'PLACED')
    assert.equal((await call('cancel_order', { order_id })).order.status, 'CANCELLED')
  })
  assert.equal(passed, 15)
  console.log('15/15 adversarial scenarios passed.')
} finally {
  await Promise.all(clients.map((c) => c.close()))
  await server.close()
}
