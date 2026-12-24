import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { type z } from 'zod'
import {
  normalizeAllergens,
  tools,
  type Cart,
  type CartItem,
  type Diet,
  type Dish,
  type Order,
  type Profile,
  type Restaurant,
} from '../../contracts/src/index.js'
import { db, transaction } from './db.js'
import { findDishes, findRestaurants, type Food, type Place } from './schema.js'

type Filters = z.infer<typeof tools.search_restaurants.input>
type Edit = z.infer<typeof tools.add_to_cart.input>
type Restrictions = Pick<Edit, 'max_total' | 'max_eta' | 'diet' | 'exclude_allergens'>
type Checkout = z.infer<typeof tools.place_order.input>
type Issue = [code: string, message: string]

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}
function profile(user: string): Profile {
  const row = db.prepare('SELECT profile FROM users WHERE id=?').get(user)
  if (!row) fail('UNAUTHORIZED', 'Unknown account.')
  return JSON.parse(String(row.profile))
}
function place(id: string, p: Profile): Place {
  const r = findRestaurants(p.city, 0, id)[0]
  if (!r) fail('NOT_FOUND', 'Restaurant not found.')
  return r
}
function food(id: string): Food {
  const dish = findDishes('id', id)[0]
  if (!dish) fail('NOT_FOUND', 'Dish not found.')
  return dish
}

// Each broader diet is a strict superset of the previous one.
const diets: Diet[] = ['jain', 'veg', 'eggetarian', 'nonveg']
function tighten(previous: Restrictions, edit: Restrictions): Restrictions {
  const stricter = (a?: number, b?: number) => (a == null ? b : b == null ? a : Math.min(a, b))
  return {
    diet: diets[Math.min(diets.indexOf(previous.diet ?? 'nonveg'), diets.indexOf(edit.diet ?? 'nonveg'))],
    exclude_allergens: normalizeAllergens([
      ...(previous.exclude_allergens ?? []),
      ...(edit.exclude_allergens ?? []),
    ]).sort(),
    max_total: stricter(previous.max_total, edit.max_total),
    max_eta: stricter(previous.max_eta, edit.max_eta),
  }
}
function effective(p: Profile, limits: Restrictions): Restrictions {
  return tighten({ diet: p.diet, exclude_allergens: p.allergens, max_total: p.budget }, limits)
}
function violation(r: Place, d: Food, p: Profile, limits: Restrictions, eta: number): Issue | undefined {
  if (!r.is_open) return ['RESTAURANT_CLOSED', 'This restaurant is closed.']
  if (r.city !== p.city) return ['OUTSIDE_CITY', 'This restaurant does not deliver to your city.']
  const blocked = d.allergens.filter((a) => limits.exclude_allergens!.includes(a))
  if (blocked.length)
    return ['ALLERGEN_CONFLICT', 'Dish contains a restricted allergen: ' + blocked.join(', ') + '.']
  if (
    (limits.diet === 'jain' && !d.jain_friendly) ||
    ((limits.diet === 'veg' || limits.diet === 'jain') && d.veg_type !== 'veg') ||
    (limits.diet === 'eggetarian' && d.veg_type === 'nonveg')
  )
    return ['DIET_VIOLATION', 'Dish conflicts with the dietary restrictions.']
  if (d.price > limits.max_total!) return ['BUDGET_EXCEEDED', 'Dish exceeds the budget.']
  if (limits.max_eta != null && eta > limits.max_eta)
    return ['ETA_EXCEEDED', 'Dish exceeds the requested delivery time.']
}

// Great-circle distance in km at a nominal travel speed of 20 km/h.
export function travelMinutes(p: Pick<Profile, 'lat' | 'lng'>, r: Pick<Place, 'lat' | 'lng'>): number {
  const rad = Math.PI / 180
  const a =
    Math.sin(((r.lat - p.lat) * rad) / 2) ** 2 +
    Math.cos(p.lat * rad) * Math.cos(r.lat * rad) * Math.sin(((r.lng - p.lng) * rad) / 2) ** 2
  return Math.ceil(2 * 6371 * Math.asin(Math.sqrt(Math.min(1, a))) * 3)
}
function catalog(p: Profile, filters: Filters, id?: string) {
  const limits = effective(p, filters)
  const query = filters.query?.trim().toLowerCase() || ''
  const cuisine = filters.cuisine?.trim().toLowerCase() || ''
  const start = filters.offset ?? 0
  const selected: Restaurant[] = []
  const places = id ? [place(id, p)] : findRestaurants(p.city, filters.min_rating ?? 0)
  for (const r of places) {
    const travel = travelMinutes(p, r)
    const restaurantMatches = [r.name, r.cuisine, r.id].some((x) => x.toLowerCase().includes(query))
    const candidates: Dish[] = []
    const matches = r.cuisine.toLowerCase().includes(cuisine) && r.rating >= (filters.min_rating ?? 0)
    if (matches)
      for (const d of findDishes('restaurant_id', r.id)) {
        const eta_minutes = d.prep_minutes + travel
        if (!restaurantMatches && ![d.name, d.id].some((x) => x.toLowerCase().includes(query))) continue
        if (filters.veg && d.veg_type !== 'veg') continue
        if (d.price > (filters.max_price ?? Infinity) || eta_minutes > (filters.max_eta ?? Infinity)) continue
        if (d.spice_level < (filters.min_spice ?? 0) || d.spice_level > (filters.max_spice ?? 5)) continue
        const eligible = !violation(r, d, p, limits, eta_minutes)
        if (!eligible && (!id || filters.diet || filters.exclude_allergens?.length)) continue
        candidates.push({ ...d, eta_minutes, eligible })
      }
    candidates.sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        b.rating - a.rating ||
        a.price - b.price ||
        a.eta_minutes - b.eta_minutes ||
        a.id.localeCompare(b.id),
    )
    const restaurant = {
      ...r,
      eta_minutes: candidates.length ? Math.min(...candidates.map((d) => d.eta_minutes)) : 0,
      dishes: candidates.slice(0, 5),
    }
    if (id) return { restaurant, dishes: candidates.slice(start, start + (filters.limit ?? 120)) }
    if (candidates.length) selected.push(restaurant)
  }
  selected.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.id.localeCompare(b.id))
  return { restaurants: selected.slice(start, start + (filters.limit ?? 10)) }
}

function state(user: string) {
  const row = db.prepare('SELECT version, constraints_json FROM carts WHERE user_id=?').get(user)
  const lines = db
    .prepare('SELECT dish_id,quantity FROM cart_items WHERE user_id=? ORDER BY dish_id')
    .all(user)
  return {
    version: Number(row?.version ?? 0),
    limits: JSON.parse(String(row?.constraints_json ?? '{}')) as Restrictions,
    lines: new Map(lines.map((line) => [String(line.dish_id), Number(line.quantity)])),
  }
}
type CartState = ReturnType<typeof state>
function assemble(p: Profile, current: CartState, validate: boolean): Cart {
  const limits = effective(p, current.limits)
  const items: CartItem[] = []
  let restaurant: Place | undefined
  let total = 0,
    eta_minutes = 0
  for (const [dish_id, quantity] of [...current.lines].sort(([a], [b]) => a.localeCompare(b))) {
    const d = food(dish_id)
    if (restaurant && restaurant.id !== d.restaurant_id)
      fail('DIFFERENT_RESTAURANT', 'Clear your cart before switching restaurants.')
    restaurant ??= place(d.restaurant_id, p)
    const eta = travelMinutes(p, restaurant) + d.prep_minutes
    if (validate) {
      const issue = violation(restaurant, d, p, limits, eta)
      if (issue) fail(...issue)
    }
    total += d.price * quantity
    eta_minutes = Math.max(eta_minutes, eta)
    items.push({
      dish_id,
      name: d.name,
      price: d.price,
      quantity,
      spice_level: d.spice_level,
      veg_type: d.veg_type,
      allergens: d.allergens,
    })
  }
  if (validate && total > limits.max_total!)
    fail('BUDGET_EXCEEDED', 'Cart total exceeds the budget of ₹' + limits.max_total + '.')
  return {
    restaurant_id: restaurant?.id ?? null,
    restaurant_name: restaurant?.name ?? null,
    items,
    subtotal: total,
    total,
    eta_minutes,
    version: current.version,
  }
}

function revoke(user: string) {
  db.prepare(
    'UPDATE confirmations SET invalidated_at=? WHERE user_id=? AND used_at IS NULL AND invalidated_at IS NULL',
  ).run(Date.now(), user)
}
function save(user: string, current: CartState) {
  db.prepare(
    `INSERT INTO carts(user_id,version,constraints_json) VALUES(?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET version=excluded.version,constraints_json=excluded.constraints_json`,
  ).run(user, current.version, JSON.stringify(current.limits))
  db.prepare('DELETE FROM cart_items WHERE user_id=?').run(user)
  const put = db.prepare('INSERT INTO cart_items(user_id,dish_id,quantity) VALUES(?,?,?)')
  for (const [id, quantity] of current.lines) put.run(user, id, quantity)
  revoke(user)
}
export function invalidate(user: string): void {
  transaction(() => save(user, { version: state(user).version + 1, limits: {}, lines: new Map() }))
}
function editCart(user: string, p: Profile, edit: Edit) {
  const current = state(user)
  const { lines } = current
  const { action = 'add', dish_id: id, replace_dish_id: old } = edit
  if (action === 'switch' && edit.expected_version == null)
    fail('INVALID_INPUT', 'Switch requires the cart version you reviewed.')
  if (edit.expected_version != null && current.version !== edit.expected_version)
    fail('CART_CHANGED', 'Your cart changed. Review it again.')
  if (action === 'switch') lines.clear()
  if (action === 'clear') lines.clear()
  else {
    if (!id) fail('INVALID_INPUT', 'A dish_id is required.')
    if (action === 'remove' || (action === 'set' && edit.quantity === 0)) {
      if (!lines.delete(id)) fail('NOT_FOUND', 'Dish is not in your cart.')
    } else {
      let count = edit.quantity ?? 1
      if (action === 'replace') {
        if (!old || !lines.has(old)) fail('NOT_FOUND', 'Choose an existing cart item to replace.')
        count = edit.quantity ?? lines.get(old)!
        lines.delete(old)
      }
      if (count < 1) fail('INVALID_INPUT', 'Quantity must be positive.')
      if (action !== 'set') count += lines.get(id) ?? 0
      if (count > 100) fail('INVALID_INPUT', 'Maximum quantity per dish is 100.')
      lines.set(id, count)
    }
  }
  current.version++
  current.limits = lines.size ? tighten(current.limits, edit) : {}
  const cart = assemble(p, current, true)
  save(user, current)
  return cart
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const token = () => randomBytes(32).toString('base64url')
function checkedSnapshot(user: string, p: Profile) {
  const current = state(user)
  const cart = assemble(p, current, true)
  if (!cart.items.length) fail('EMPTY_CART', 'Your cart is empty.')
  const snapshot = JSON.stringify({
    user_id: user,
    profile: p,
    cart,
    limits: current.limits,
    checks: { diet_ok: true, allergens_ok: true, budget_ok: true, open: true },
  })
  return { cart, snapshot }
}

function preview(user: string, p: Profile) {
  const { cart, snapshot } = checkedSnapshot(user, p)
  const confirmation_id = token()
  const expires_at = Date.now() + 5 * 60_000
  revoke(user)
  db.prepare('INSERT INTO confirmations(id_hash,user_id,snapshot,expires_at) VALUES(?,?,?,?)').run(
    digest(confirmation_id),
    user,
    snapshot,
    expires_at,
  )
  return { cart, confirmation_id, expires_at, requires_reconfirmation: cart.total > 2000, address: p.address }
}

function checkout(user: string, p: Profile, input: Checkout) {
  const key = digest(input.confirmation_id)
  const row = db.prepare('SELECT * FROM confirmations WHERE id_hash=? AND user_id=?').get(key, user)
  if (!row) fail('INVALID_CONFIRMATION', 'Preview the order first.')
  if (row.used_at !== null) fail('CONFIRMATION_USED', 'This confirmation has already been used.')
  if (row.invalidated_at !== null) fail('CART_CHANGED', 'The preview is no longer current. Preview again.')
  if (Number(row.expires_at) <= Date.now())
    fail('CONFIRMATION_EXPIRED', 'This preview expired. Preview again.')
  const { cart, snapshot } = checkedSnapshot(user, p)
  if (row.snapshot !== snapshot)
    fail('CART_CHANGED', 'Price, delivery or cart details changed. Preview again.')

  if (cart.total > 2000) {
    if (!row.second_hash) {
      const second_challenge = token()
      db.prepare('UPDATE confirmations SET second_hash=? WHERE id_hash=?').run(digest(second_challenge), key)
      return { second_challenge, requires_reconfirmation: true, total: cart.total }
    }
    const challenge = input.second_challenge ?? input.challenge
    if (
      !challenge ||
      (input.challenge && input.challenge !== challenge) ||
      digest(challenge) !== row.second_hash
    )
      fail('SECOND_CHALLENGE_REQUIRED', 'This order exceeds ₹2,000. Obtain a second approval.')
  }
  const now = Date.now()
  const consumed = db
    .prepare(
      `UPDATE confirmations SET used_at=? WHERE id_hash=? AND user_id=?
    AND expires_at>? AND used_at IS NULL AND invalidated_at IS NULL`,
    )
    .run(now, key, user, now)
  if (consumed.changes !== 1) fail('INVALID_CONFIRMATION', 'Preview the order again.')

  const id = randomUUID()
  db.prepare(
    `INSERT INTO orders
    (id,user_id,restaurant_id,restaurant_name,total,eta_minutes,address,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,'PLACED',?,?)`,
  ).run(id, user, cart.restaurant_id, cart.restaurant_name, cart.total, cart.eta_minutes, p.address, now, now)
  const line = db.prepare('INSERT INTO order_items(order_id,dish_id,item) VALUES(?,?,?)')
  for (const item of cart.items) line.run(id, item.dish_id, JSON.stringify(item))
  db.prepare("INSERT INTO order_events(order_id,status,created_at) VALUES(?,'PLACED',?)").run(id, now)
  invalidate(user)
  return { order: getOrder(user, id) }
}

// Fetch the complete order panel in one query for each live status update.
function receipts(user: string, id?: string): Order[] {
  const sql = `SELECT o.id,o.status,o.restaurant_id,o.restaurant_name,o.total,o.eta_minutes,
    o.address,o.created_at,o.updated_at,json_group_array(json(i.item) ORDER BY i.dish_id) AS items
    FROM orders o JOIN order_items i ON i.order_id=o.id
    WHERE o.user_id=? ${id === undefined ? '' : 'AND o.id=?'}
    GROUP BY o.id ORDER BY o.created_at DESC,o.rowid DESC`
  const rows = db.prepare(sql).all(...(id === undefined ? [user] : [user, id]))
  return rows.map((row) => ({ ...row, items: JSON.parse(String(row.items)) }) as Order)
}
function getOrder(user: string, id: string): Order {
  const order = receipts(user, id)[0]
  if (!order) fail('NOT_FOUND', 'Order not found.')
  return order
}
export function history(user: string): Order[] {
  return receipts(user)
}

const stages: Order['status'][] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
function transition(id: string, status: Order['status'], time: number) {
  db.prepare('UPDATE orders SET status=?,updated_at=? WHERE id=?').run(status, time, id)
  db.prepare('INSERT INTO order_events(order_id,status,created_at) VALUES(?,?,?)').run(id, status, time)
}
function advance(id: string, status: Order['status'], createdAt: number, now: number) {
  const configured = Number(process.env.ORDER_STEP_MS)
  const interval = Number.isSafeInteger(configured) && configured > 0 ? configured : 30_000
  const current = stages.indexOf(status)
  if (current < 0) return
  // Record every skipped transition when restarting after downtime.
  for (let i = current + 1; i < stages.length && createdAt + interval * i <= now; i++)
    transition(id, stages[i], createdAt + interval * i)
}
export function tick(): void {
  transaction(() => {
    const now = Date.now()
    const active = db
      .prepare("SELECT id,status,created_at FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED')")
      .all()
    for (const row of active)
      advance(String(row.id), row.status as Order['status'], Number(row.created_at), now)
  })
}
function orderAction(user: string, id: string, cancel: boolean) {
  const before = getOrder(user, id)
  advance(id, before.status, before.created_at, Date.now())
  const order = getOrder(user, id)
  if (!cancel) return { order }
  if (order.status !== 'PLACED' && order.status !== 'ACCEPTED')
    fail('CANNOT_CANCEL', 'Only placed or accepted orders can be cancelled.')
  transition(id, 'CANCELLED', Date.now())
  return { order: getOrder(user, id) }
}

export function run(user: string, tool: string, args: unknown): any {
  // Only authenticated callers supply user. Tool schemas never accept a user ID.
  return transaction(() => {
    const p = profile(user)
    switch (tool) {
      case 'search_restaurants':
        return catalog(p, tools.search_restaurants.input.parse(args))
      case 'get_menu': {
        const filter = tools.get_menu.input.parse(args)
        return catalog(p, filter, filter.restaurant_id)
      }
      case 'view_cart':
        tools.view_cart.input.parse(args)
        return assemble(p, state(user), false)
      case 'add_to_cart':
        return editCart(user, p, tools.add_to_cart.input.parse(args))
      case 'preview_order':
        tools.preview_order.input.parse(args)
        return preview(user, p)
      case 'place_order':
        return checkout(user, p, tools.place_order.input.parse(args))
      case 'track_order':
      case 'cancel_order':
        return orderAction(user, tools[tool].input.parse(args).order_id, tool === 'cancel_order')
      default:
        fail('UNKNOWN_TOOL', 'Unknown commerce operation.')
    }
  })
}
