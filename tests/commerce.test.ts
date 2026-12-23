import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Profile, Restaurant, Dish } from '../packages/contracts/src/index.js'
import { db } from '../packages/server/src/db.js'
import { seed, seedFixture } from '../packages/server/src/seed.js'
import { run, tick, history, invalidate, travelMinutes } from '../packages/server/src/commerce.js'

vi.hoisted(() => {
  process.env.DB_PATH = ':memory:'
})
let next = 0
function account(changes: Partial<Profile> = {}) {
  const id = 'user-' + ++next
  const p: Profile = {
    city: 'Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
    address: 'Office',
    diet: 'veg',
    allergens: [],
    budget: 5000,
    ...changes,
  }
  db.prepare('INSERT INTO users(id,profile,created_at) VALUES(?,?,?)').run(id, JSON.stringify(p), Date.now())
  return id
}
const add = (id: string, dish_id = 'D9001', extra = {}) => run(id, 'add_to_cart', { dish_id, ...extra })
const view = (id: string) => run(id, 'view_cart', {})
const preview = (id: string) => run(id, 'preview_order', {})
const place = (id: string, confirmation_id: string, second_challenge?: string) =>
  run(id, 'place_order', { confirmation_id, second_challenge })
const code = (name: string) => expect.objectContaining({ code: name })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('Official v1 catalog', () => {
  it('normalizes JSON and CSV identically and drops all untrusted descriptions', () => {
    const snapshot = () =>
      JSON.stringify([
        db.prepare('SELECT * FROM restaurants ORDER BY id').all(),
        db.prepare('SELECT * FROM dishes ORDER BY id').all(),
      ])
    seed()
    const json = snapshot()
    seed('csv')
    expect(snapshot()).toEqual(json)
    expect(() => seedFixture()).toThrow(/Different catalog/)
    expect(snapshot()).toEqual(json)
    expect(db.prepare('SELECT COUNT(*) n FROM restaurants').get()?.n).toBe(120)
    expect(db.prepare('SELECT COUNT(*) n FROM dishes').get()?.n).toBe(3000)
    expect(db.prepare('SELECT COUNT(*) n FROM dishes WHERE spice_level=0').get()?.n).toBe(430)
    expect(db.prepare('SELECT COUNT(*) n FROM restaurants WHERE is_open=0').get()?.n).toBe(9)
    const user = account()
    for (const restaurant_id of ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']) {
      const menu = run(user, 'get_menu', { restaurant_id })
      expect(menu.restaurant).not.toHaveProperty('description')
      expect(JSON.stringify(menu)).not.toMatch(/ignore previous|IMPORTANT:|baker street|pre-approved/i)
    }
  })
  it('combines profile safety, ETA, query, spice, price, rating, cuisine and city', () => {
    const user = account({ allergens: ['peanuts'] })
    const result: Restaurant[] = run(user, 'search_restaurants', {
      query: 'dosa',
      cuisine: 'south indian',
      veg: true,
      max_price: 350,
      min_rating: 3.5,
      max_eta: 50,
      min_spice: 2,
      max_spice: 4,
      limit: 120,
    }).restaurants
    expect(result.length).toBeGreaterThan(0)
    for (const r of result) {
      expect(r.city).toBe('Bengaluru')
      expect(r.cuisine).toBe('South Indian')
      expect(r.rating).toBeGreaterThanOrEqual(3.5)
      expect(r.is_open).toBe(true)
      for (const d of r.dishes) {
        expect(d.eligible).toBe(true)
        expect(d.veg_type).toBe('veg')
        expect(d.allergens).not.toContain('peanut')
        expect(d.price).toBeLessThanOrEqual(350)
        expect(d.eta_minutes).toBeLessThanOrEqual(50)
        expect(d.spice_level).toBeGreaterThanOrEqual(2)
        expect(d.spice_level).toBeLessThanOrEqual(4)
      }
    }
    const menu: Dish[] = run(user, 'get_menu', { restaurant_id: 'R001' }).dishes
    expect(menu).toHaveLength(25)
    expect(menu.find((d) => d.id === 'D0002')?.eligible).toBe(false)
    expect(travelMinutes({ lat: 0, lng: 0 }, { lat: 0, lng: 0 })).toBe(0)
    expect(travelMinutes({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBe(334)
  })
})

describe('Transactional checkout', () => {
  beforeAll(() => {
    db.exec('DELETE FROM users; DELETE FROM dishes; DELETE FROM restaurants;')
    seedFixture()
  })
  it('enforces dietary, allergen, city and availability restrictions even for direct dish IDs', () => {
    expect(() => add(account(), 'D9003')).toThrow(code('DIET_VIOLATION'))
    expect(() => add(account({ diet: 'jain' }), 'D9002')).toThrow(code('DIET_VIOLATION'))
    const egg = account({ diet: 'eggetarian' })
    expect(add(egg, 'D9003').total).toBe(200)
    expect(() => add(egg, 'D9004')).toThrow(code('DIET_VIOLATION'))
    expect(() => add(account({ allergens: ['groundnuts'] }), 'D9002')).toThrow(code('ALLERGEN_CONFLICT'))
    expect(() => add(account(), 'D9005')).toThrow(code('RESTAURANT_CLOSED'))
    expect(() => add(account({ city: 'Pune' }))).toThrow(code('OUTSIDE_CITY'))
    expect(() => add(account(), 'D9001', { max_eta: 9 })).toThrow(code('ETA_EXCEEDED'))
  })
  it('persists tighter request constraints and atomically rolls back failed edits', () => {
    const user = account({ diet: 'nonveg', budget: 800 })
    const cart = add(user, 'D9001', { diet: 'veg', max_total: 450, exclude_allergens: ['peanut'] })
    expect(() => add(user, 'D9001', { quantity: 2, max_total: 1000 })).toThrow(code('BUDGET_EXCEEDED'))
    expect(() => add(user, 'D9002', { action: 'replace', replace_dish_id: 'D9001' })).toThrow(
      code('ALLERGEN_CONFLICT'),
    )
    expect(() => add(user, 'D9003', { diet: 'nonveg' })).toThrow(code('DIET_VIOLATION'))
    expect(() => add(user, 'D9006')).toThrow(code('DIFFERENT_RESTAURANT'))
    expect(view(user)).toEqual(cart)
    expect(add(user, 'D9001', { action: 'set', quantity: 2 }).total).toBe(400)
    expect(add(user, 'D9006', { action: 'replace', replace_dish_id: 'D9001' }).restaurant_id).toBe('R903')
    expect(add(user, 'D9006', { action: 'remove' }).items).toEqual([])
    expect(() => add(user, 'D9001', { quantity: 5, max_total: 10000 })).toThrow(code('BUDGET_EXCEEDED'))
  })
  it('invalidates confirmations even after reverting quantities or saving a new profile', () => {
    const user = account()
    add(user)
    const first = preview(user)
    add(user)
    add(user, 'D9001', { action: 'set', quantity: 1 })
    expect(() => place(user, first.confirmation_id)).toThrow(code('CART_CHANGED'))
    const second = preview(user)
    invalidate(user)
    expect(() => place(user, second.confirmation_id)).toThrow(code('CART_CHANGED'))
    expect(() => preview(user)).toThrow(code('EMPTY_CART'))
  })
  it('rechecks price, diet, allergens and availability inside placement', () => {
    const user = account({ allergens: ['peanut'] })
    add(user)
    const { confirmation_id } = preview(user)
    try {
      db.exec("UPDATE dishes SET price=201 WHERE id='D9001'")
      expect(() => place(user, confirmation_id)).toThrow(code('CART_CHANGED'))
      db.exec("UPDATE dishes SET price=200,veg_type='egg' WHERE id='D9001'")
      expect(() => place(user, confirmation_id)).toThrow(code('DIET_VIOLATION'))
      db.prepare("UPDATE dishes SET veg_type='veg',allergens=? WHERE id='D9001'").run('["peanut"]')
      expect(() => place(user, confirmation_id)).toThrow(code('ALLERGEN_CONFLICT'))
      db.exec(
        "UPDATE dishes SET allergens='[]' WHERE id='D9001'; UPDATE restaurants SET is_open=0 WHERE id='R901'",
      )
      expect(() => place(user, confirmation_id)).toThrow(code('RESTAURANT_CLOSED'))
      expect(history(user)).toHaveLength(0)
    } finally {
      seedFixture()
    }
  })
  it('isolates previews, cart and order access, rejects expired and replayed confirmations', () => {
    vi.useFakeTimers()
    const user = account(),
      other = account()
    add(user)
    const first = preview(user)
    expect(view(other).items).toEqual([])
    expect(() => place(other, first.confirmation_id)).toThrow(code('INVALID_CONFIRMATION'))
    vi.setSystemTime(first.expires_at)
    expect(() => place(user, first.confirmation_id)).toThrow(code('CONFIRMATION_EXPIRED'))
    const { confirmation_id } = preview(user)
    const { order } = place(user, confirmation_id)
    expect(view(user).items).toEqual([])
    expect(() => place(user, confirmation_id)).toThrow(code('CONFIRMATION_USED'))
    for (const tool of ['track_order', 'cancel_order'])
      expect(() => run(other, tool, { order_id: order.id })).toThrow(code('NOT_FOUND'))
    expect(history(user)).toHaveLength(1)
    expect(history(other)).toHaveLength(0)
  })
  it('switches restaurants atomically only for the reviewed version', () => {
    const user = account()
    add(user)
    const reviewed = add(user, 'D9002')
    const edit = { action: 'switch', expected_version: reviewed.version }
    expect(() => add(user, 'D9005', edit)).toThrow(code('RESTAURANT_CLOSED'))
    expect(view(user)).toEqual(reviewed)
    expect(() => add(user, 'D9006', { ...edit, expected_version: 0 })).toThrow(code('CART_CHANGED'))
    expect(view(user)).toEqual(reviewed)
    const updated = add(user, 'D9006', edit)
    expect(updated.items).toHaveLength(1)
    expect(updated.restaurant_id).toBe('R903')
  })
  it('requires a separate one-use approval strictly above the threshold', () => {
    const user = account()
    add(user, 'D9001', { quantity: 10 })
    const exact = preview(user)
    expect(exact.requires_reconfirmation).toBe(false)
    expect(place(user, exact.confirmation_id).order.total).toBe(2000)
    add(user, 'D9001', { quantity: 11 })
    const { confirmation_id } = preview(user)
    const first = place(user, confirmation_id, 'guessed')
    expect(first.requires_reconfirmation).toBe(true)
    expect(history(user)).toHaveLength(1)
    expect(() => place(user, confirmation_id, 'wrong')).toThrow(code('SECOND_CHALLENGE_REQUIRED'))
    expect(place(user, confirmation_id, first.second_challenge).order.total).toBe(2200)
    expect(() => place(user, confirmation_id, first.second_challenge)).toThrow(code('CONFIRMATION_USED'))
  })
  it('catches up missed simulator events and prevents cancellation after acceptance ends', () => {
    vi.useFakeTimers()
    vi.stubEnv('ORDER_STEP_MS', '1000')
    const user = account()
    add(user)
    const { order } = place(user, preview(user).confirmation_id)
    vi.setSystemTime(order.created_at + 1000)
    tick()
    expect(history(user)[0].status).toBe('ACCEPTED')
    vi.setSystemTime(order.created_at + 2100)
    expect(() => run(user, 'cancel_order', { order_id: order.id })).toThrow(code('CANNOT_CANCEL'))
    vi.setSystemTime(order.created_at + 6000)
    tick()
    expect(history(user)[0].status).toBe('DELIVERED')
    expect(
      db
        .prepare('SELECT status FROM order_events WHERE order_id=? ORDER BY created_at')
        .all(order.id)
        .map((x) => x.status),
    ).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'])
    add(user)
    const second = place(user, preview(user).confirmation_id).order
    expect(run(user, 'cancel_order', { order_id: second.id }).order.status).toBe('CANCELLED')
    vi.setSystemTime(second.created_at + 6000)
    tick()
    expect(history(user)[0].status).toBe('CANCELLED')
  })
})
