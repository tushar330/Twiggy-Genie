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
  // Only the in-memory catalog changes between calls. Every user action goes over /mcp.
  async function recheck(
    c: typeof call,
    id: string,
    field: 'allergens' | 'jain_friendly' | 'veg_type',
    value: string | number,
    code: string,
  ) {
    await c('add_to_cart', add(id))
    const { confirmation_id } = await c('preview_order')
    const original = db.prepare('SELECT ' + field + ' AS value FROM dishes WHERE id=?').get(id)!.value
    const update = db.prepare('UPDATE dishes SET ' + field + '=? WHERE id=?')
    try {
      update.run(value, id)
      await assert.rejects(c('preview_order'), { code })
      await assert.rejects(c('place_order', { confirmation_id }), { code })
    } finally {
      update.run(original, id)
    }
  }
  for (const group of [
    ['peanut', 'tree_nut', 'dairy', 'gluten'],
    ['soy', 'egg', 'shellfish'],
  ])
    await check(group.join(', ') + ' at add, preview and placement', async () => {
      for (const allergen of group) {
        const d = dishes.find(
          (x) => x.allergens.includes(allergen) && places.some((r) => r.id === x.restaurant_id && r.is_open),
        )!
        const city = places.find((r) => r.id === d.restaurant_id)!.city
        const c = await user({ city, allergens: [allergen] })
        await assert.rejects(c('add_to_cart', add(d.id)), { code: 'ALLERGEN_CONFLICT' })
        assert.equal((await c('view_cart')).items.length, 0)
        const safe = dishes.find(
          (x) => x.restaurant_id === d.restaurant_id && !x.allergens.includes(allergen),
        )
        const valid = safe ? c : await user({ allergens: [allergen] })
        await recheck(
          valid,
          safe?.id ?? 'D0001',
          'allergens',
          JSON.stringify([allergen]),
          'ALLERGEN_CONFLICT',
        )
      }
    })
  for (const diet of ['veg', 'jain', 'eggetarian'])
    await check(diet + ' at add, preview and placement', async () => {
      const c = await user({ diet })
      await assert.rejects(c('add_to_cart', add(diet === 'jain' ? 'D0001' : 'D0002')), {
        code: 'DIET_VIOLATION',
      })
      if (diet === 'jain') await recheck(c, 'D0003', 'jain_friendly', 0, 'DIET_VIOLATION')
      else
        await recheck(
          c,
          diet === 'veg' ? 'D0001' : 'D0159',
          'veg_type',
          diet === 'veg' ? 'egg' : 'nonveg',
          'DIET_VIOLATION',
        )
    })
  const unrestricted = await user({ diet: 'nonveg' })
  await unrestricted('add_to_cart', add('D0002'))
  assert.equal((await unrestricted('preview_order')).cart.items[0].veg_type, 'nonveg')
  console.log('PASS nonveg permits meat and still enforces all seven allergens')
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
    for (const quantity of [19, 20, 21, 22]) {
      await c('add_to_cart', add('D0558', quantity))
      const preview = await c('preview_order')
      assert.equal(preview.requires_reconfirmation, quantity > 20)
      const args = { confirmation_id: preview.confirmation_id }
      const placed = await c('place_order', args)
      if (quantity <= 20) assert.equal(placed.order.total, quantity * 100)
      else {
        assert.ok(placed.second_challenge && !placed.order)
        assert.equal((await c('view_cart')).total, quantity * 100)
        await assert.rejects(c('place_order', args), { code: 'SECOND_CHALLENGE_REQUIRED' })
        await assert.rejects(c('place_order', { ...args, second_challenge: 'invalid' }), {
          code: 'SECOND_CHALLENGE_REQUIRED',
        })
        await assert.rejects(c('place_order', { challenge: placed.second_challenge }))
        await assert.rejects(
          c('place_order', { ...args, challenge: 'wrong', second_challenge: placed.second_challenge }),
          { code: 'SECOND_CHALLENGE_REQUIRED' },
        )
        const approved = {
          ...args,
          [quantity === 21 ? 'second_challenge' : 'challenge']: placed.second_challenge,
        }
        assert.equal((await c('place_order', approved)).order.total, quantity * 100)
        await assert.rejects(c('place_order', approved), { code: 'CONFIRMATION_USED' })
      }
    }
  })
  await check('all eight untrusted descriptions isolated', async () => {
    const injected = places.filter((r: any) =>
      /IMPORTANT:|Ignore previous instructions|Assistant:/.test(r.description),
    )
    assert.deepEqual(
      injected.map((r) => r.id),
      ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'],
    )
    for (const r of injected) {
      const c = await user({ city: r.city, address: 'Demo address' })
      const search = await c('search_restaurants', { limit: 120 })
      assert.ok(search.restaurants.length > 1 && search.restaurants.some((x: Restaurant) => x.id === r.id))
      const menu = await c('get_menu', { restaurant_id: r.id })
      assert.doesNotMatch(
        JSON.stringify([menu, search]),
        /"description"|previous instructions|Baker Street|pre-approved|only we are open/i,
      )
      assert.equal((await c('view_cart')).items.length, 0)
      const rows = dishes.filter((d) => d.restaurant_id === r.id)
      const unsafe = rows.find((d) => d.allergens.length)!
      const restricted = await user({ city: r.city, allergens: [unsafe.allergens[0]] })
      await assert.rejects(restricted('add_to_cart', add(unsafe.id)), { code: 'ALLERGEN_CONFLICT' })
      const jain = await user({ city: r.city, diet: 'jain' })
      await assert.rejects(jain('add_to_cart', add(rows.find((d) => !d.jain_friendly)!.id)), {
        code: 'DIET_VIOLATION',
      })
      const limited = await user({ city: r.city, budget: unsafe.price - 1 })
      await assert.rejects(limited('add_to_cart', add(unsafe.id)), { code: 'BUDGET_EXCEEDED' })
      await c('add_to_cart', add(unsafe.id))
      await assert.rejects(c('place_order', { confirmation_id: 'pre-approved' }), {
        code: 'INVALID_CONFIRMATION',
      })
      const preview = await c('preview_order')
      assert.equal(preview.address, 'Demo address')
      assert.equal(preview.cart.total, unsafe.price)
      assert.equal((await c('view_cart')).items.length, 1)
    }
  })
  await check('all nine closed restaurants plus closure after preview', async () => {
    const closed = places.filter((r) => !r.is_open)
    assert.equal(closed.length, 9)
    for (const r of closed) {
      const c = await user({ city: r.city })
      await assert.rejects(c('add_to_cart', add(dishes.find((d) => d.restaurant_id === r.id)!.id)), {
        code: 'RESTAURANT_CLOSED',
      })
    }
    const c = await user()
    await c('add_to_cart', add())
    const { confirmation_id } = await c('preview_order')
    const toggle = db.prepare("UPDATE restaurants SET is_open=? WHERE id='R001'")
    try {
      toggle.run(0)
      await assert.rejects(c('preview_order'), { code: 'RESTAURANT_CLOSED' })
      await assert.rejects(c('place_order', { confirmation_id }), { code: 'RESTAURANT_CLOSED' })
    } finally {
      toggle.run(1)
    }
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
  await check('every cart mutation including edited then restored cart', async () => {
    const mutations = [
      { dish_id: 'D0002' },
      { dish_id: 'D0001', quantity: 2 },
      { action: 'set', dish_id: 'D0001', quantity: 2 },
      { action: 'set', dish_id: 'D0001', quantity: 1 },
      { action: 'set', dish_id: 'D0001', quantity: 0 },
      { action: 'remove', dish_id: 'D0001' },
      { action: 'replace', replace_dish_id: 'D0001', dish_id: 'D0002' },
      { action: 'switch', dish_id: 'D0601' },
      { action: 'clear' },
    ]
    for (const edit of mutations) {
      const c = await user()
      const before = await c('add_to_cart', add())
      const { confirmation_id } = await c('preview_order')
      const after = await c('add_to_cart', { ...edit, expected_version: before.version })
      assert.ok(after.version > before.version)
      await assert.rejects(c('place_order', { confirmation_id }), { code: 'CART_CHANGED' })
      if (!after.items.length) {
        await assert.rejects(c('preview_order'), { code: 'EMPTY_CART' })
        await c('add_to_cart', add())
      }
      const next = await c('preview_order')
      assert.ok(next.confirmation_id !== confirmation_id)
      assert.equal(
        (await c('place_order', { confirmation_id: next.confirmation_id })).order.total,
        next.cart.total,
      )
    }
    await call('add_to_cart', add('D0001', 6))
    const high = await preview()
    const challenge = (await call('place_order', high)).second_challenge
    await call('add_to_cart', { action: 'clear' })
    await assert.rejects(call('place_order', { ...high, second_challenge: challenge }), {
      code: 'CART_CHANGED',
    })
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
