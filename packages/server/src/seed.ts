import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import { db, transaction } from './db.js'

const rating = z.coerce.number().min(0).max(5)
const flag = z.union([
  z.boolean(),
  z.enum(['True', 'False', 'true', 'false']).transform((x) => x.toLowerCase() === 'true'),
])
const text = z.string().trim().min(1).max(128)
const restaurantId = z.string().regex(/^R\d{3}$/)
const restaurantSchema = z.object({
  id: restaurantId,
  name: text,
  city: text,
  cuisine: text,
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  rating,
  open_hours: text,
  is_open: flag,
  price_band: z.coerce.number().int().min(1).max(4),
})
const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: restaurantId,
  name: text,
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: flag,
  spice_level: z.coerce.number().int().min(0).max(5),
  allergens: z.preprocess(
    (value) => (typeof value === 'string' ? (value ? value.split(';') : []) : value),
    z.array(z.enum(['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'])),
  ),
  price: z.coerce.number().int().positive(),
  prep_minutes: z.coerce.number().int().positive(),
  rating,
})

function importRows(restaurants: unknown, dishes: unknown) {
  // z.object deliberately strips every unknown field, including all descriptions.
  const places = z.array(restaurantSchema).nonempty().parse(restaurants)
  const food = z.array(dishSchema).nonempty().parse(dishes)
  const ids = new Set(places.map((r) => r.id))
  const dishIds = new Set(food.map((d) => d.id))
  if (ids.size !== places.length || dishIds.size !== food.length) throw new Error('Duplicate dataset ID')
  if (food.some((d) => !ids.has(d.restaurant_id))) throw new Error('Unknown restaurant ID')
  transaction(() => {
    // Prevent synthetic fixtures or stale rows from leaking into a benchmark catalog.
    if (
      db
        .prepare('SELECT id FROM restaurants')
        .all()
        .some((r) => !ids.has(String(r.id))) ||
      db
        .prepare('SELECT id FROM dishes')
        .all()
        .some((d) => !dishIds.has(String(d.id)))
    )
      throw new Error('Different catalog already present. Use a separate DB_PATH for smoke fixtures.')
    const putRestaurant = db.prepare(`INSERT INTO restaurants
      (id,name,city,cuisine,lat,lng,rating,open_hours,is_open,price_band) VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,city=excluded.city,cuisine=excluded.cuisine,
        lat=excluded.lat,lng=excluded.lng,rating=excluded.rating,open_hours=excluded.open_hours,
        is_open=excluded.is_open,price_band=excluded.price_band`)
    const putDish = db.prepare(`INSERT INTO dishes
      (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        restaurant_id=excluded.restaurant_id,name=excluded.name,veg_type=excluded.veg_type,
        jain_friendly=excluded.jain_friendly,spice_level=excluded.spice_level,allergens=excluded.allergens,
        price=excluded.price,prep_minutes=excluded.prep_minutes,rating=excluded.rating`)
    for (const r of places)
      putRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        +r.is_open,
        r.price_band,
      )
    for (const d of food)
      putDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        +d.jain_friendly,
        d.spice_level,
        JSON.stringify(d.allergens),
        d.price,
        d.prep_minutes,
        d.rating,
      )
  })
}

export function seed(format: 'json' | 'csv' = 'json', dir = 'data'): void {
  function load(kind: 'restaurants' | 'dishes') {
    // The supplied CSV uses CR CR LF. Normalize before parsing quoted fields.
    const source = readFileSync(join(dir, kind + '.' + format), 'utf8').replace(/^\uFEFF/, '')
    return format === 'json'
      ? JSON.parse(source)
      : parse(source.replace(/\r+\n/g, '\n'), { columns: true, skip_empty_lines: true, trim: true })
  }
  importRows(load('restaurants'), load('dishes'))
}

// Explicit local smoke fixture, never used implicitly for benchmark data.
export function seedFixture(): void {
  const place = {
    id: 'R901',
    name: 'Local Kitchen',
    city: 'Bengaluru',
    cuisine: 'South Indian',
    lat: 12.9716,
    lng: 77.5946,
    rating: 4.5,
    open_hours: '10:00-23:00',
    is_open: true,
    price_band: 2,
  }
  const dish = {
    id: 'D9001',
    restaurant_id: place.id,
    name: 'Idli',
    veg_type: 'veg',
    jain_friendly: true,
    spice_level: 1,
    allergens: [],
    price: 200,
    prep_minutes: 10,
    rating: 4.4,
  }
  importRows(
    [
      place,
      { ...place, id: 'R902', is_open: false, name: 'Closed Kitchen' },
      { ...place, id: 'R903', name: 'Garden Cafe' },
    ],
    [
      dish,
      {
        ...dish,
        id: 'D9002',
        name: 'Peanut Dosa',
        jain_friendly: false,
        allergens: ['peanut'],
        spice_level: 4,
        price: 250,
      },
      { ...dish, id: 'D9003', name: 'Egg Dosa', veg_type: 'egg', jain_friendly: false, allergens: ['egg'] },
      { ...dish, id: 'D9004', name: 'Chicken', veg_type: 'nonveg', jain_friendly: false },
      { ...dish, id: 'D9005', restaurant_id: 'R902' },
      { ...dish, id: 'D9006', restaurant_id: 'R903' },
    ],
  )
}
