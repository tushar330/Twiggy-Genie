import { eq, and, gte } from 'drizzle-orm'
import { sqliteTable, text, integer, real, QueryBuilder } from 'drizzle-orm/sqlite-core'
import { db } from './db.js'

export const restaurants = sqliteTable('restaurants', {
  id: text().primaryKey(),
  name: text().notNull(),
  city: text().notNull(),
  cuisine: text().notNull(),
  lat: real().notNull(),
  lng: real().notNull(),
  rating: real().notNull(),
  open_hours: text().notNull(),
  is_open: integer().notNull(),
  price_band: integer().notNull(),
})
export const dishes = sqliteTable('dishes', {
  id: text().primaryKey(),
  restaurant_id: text()
    .notNull()
    .references(() => restaurants.id),
  name: text().notNull(),
  veg_type: text({ enum: ['veg', 'egg', 'nonveg'] }).notNull(),
  jain_friendly: integer().notNull(),
  spice_level: integer().notNull(),
  allergens: text().notNull(),
  price: integer().notNull(),
  prep_minutes: integer().notNull(),
  rating: real().notNull(),
})

type RawDish = typeof dishes.$inferSelect
type RawRestaurant = typeof restaurants.$inferSelect
const query = new QueryBuilder()

// Drizzle compiles parameterized catalog queries. Execute synchronously on the same
// node:sqlite connection as the checkout transaction to avoid a stale catalog read.
export function findRestaurants(city: string, minRating: number, id?: string) {
  const q = query
    .select()
    .from(restaurants)
    .where(
      id
        ? eq(restaurants.id, id)
        : and(eq(restaurants.city, city), eq(restaurants.is_open, 1), gte(restaurants.rating, minRating)),
    )
    .toSQL()
  return (db.prepare(q.sql).all(...(q.params as (string | number)[])) as RawRestaurant[]).map((r) => ({
    ...r,
    is_open: !!r.is_open,
  }))
}

export function findDishes(by: 'id' | 'restaurant_id', value: string) {
  const q = query.select().from(dishes).where(eq(dishes[by], value)).toSQL()
  return (db.prepare(q.sql).all(...(q.params as (string | number)[])) as RawDish[]).map((d) => ({
    ...d,
    jain_friendly: !!d.jain_friendly,
    allergens: JSON.parse(d.allergens) as string[],
  }))
}

export type Place = ReturnType<typeof findRestaurants>[number]
export type Food = ReturnType<typeof findDishes>[number]
