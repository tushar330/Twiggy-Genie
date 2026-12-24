import { z } from 'zod'

export const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const
export const diets = ['veg', 'jain', 'eggetarian', 'nonveg'] as const
export const allergens = ['dairy', 'gluten', 'soy', 'peanut', 'tree_nut', 'egg', 'shellfish'] as const
const aliases = new Map(
  Object.entries({
    peanuts: 'peanut',
    groundnut: 'peanut',
    groundnuts: 'peanut',
    milk: 'dairy',
    lactose: 'dairy',
    eggs: 'egg',
    tree_nuts: 'tree_nut',
    almond: 'tree_nut',
    cashew: 'tree_nut',
    walnut: 'tree_nut',
    wheat: 'gluten',
    soya: 'soy',
    soybean: 'soy',
    shrimp: 'shellfish',
    prawn: 'shellfish',
    prawns: 'shellfish',
  }),
)
export function normalizeAllergens(names: string[]) {
  return [
    ...new Set(
      names.flatMap((raw) => {
        const name = raw.trim().toLowerCase().replace(/[ -]+/g, '_')
        return ['nut', 'nuts'].includes(name) ? ['peanut', 'tree_nut'] : [aliases.get(name) ?? name]
      }),
    ),
  ].map((name) => z.enum(allergens).parse(name))
}
export const profileSchema = z.strictObject({
  city: z.enum(cities),
  address: z.string().trim().min(1).max(300),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  diet: z.enum(diets),
  allergens: z.array(z.string().max(50)).max(32),
  budget: z.number().int().min(1).max(1000000),
})
export type Profile = z.infer<typeof profileSchema>
export type Diet = Profile['diet']
const id = z.string().min(1).max(128)
const amount = z.number().nonnegative()
const names = z.array(z.string().trim().min(1).max(50)).max(32)
const constraints = {
  exclude_allergens: names.optional(),
  diet: z.enum(diets).optional(),
  max_eta: z.number().int().positive().optional(),
}
const filters = {
  query: z.string().trim().max(120).optional(),
  cuisine: z.string().trim().max(80).optional(),
  veg: z.boolean().optional(),
  max_price: amount.optional(),
  min_rating: z.number().min(0).max(5).optional(),
  min_spice: z.number().int().min(0).max(5).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  ...constraints,
  limit: z.number().int().min(1).max(120).optional(),
  offset: z.number().int().min(0).optional(),
}
const veg = z.enum(['veg', 'egg', 'nonveg'])
const dish = z.object({
  id,
  restaurant_id: id,
  name: z.string(),
  veg_type: veg,
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: amount,
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
  eligible: z.boolean(),
})
const restaurant = z.object({
  id,
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  eta_minutes: z.number(),
  dishes: z.array(dish),
})
const item = z.object({
  dish_id: id,
  name: z.string(),
  price: amount,
  quantity: z.number().int().positive(),
  spice_level: z.number(),
  veg_type: veg,
  allergens: z.array(z.string()),
})
const cart = z.object({
  restaurant_id: id.nullable(),
  restaurant_name: z.string().nullable(),
  items: z.array(item),
  subtotal: amount,
  total: amount,
  eta_minutes: z.number(),
  version: z.number().int(),
})
const order = z.object({
  id,
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  restaurant_id: id,
  restaurant_name: z.string(),
  items: z.array(item),
  total: amount,
  eta_minutes: z.number(),
  address: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
})
export type Dish = z.infer<typeof dish>
export type Restaurant = z.infer<typeof restaurant>
export type CartItem = z.infer<typeof item>
export type Cart = z.infer<typeof cart>
export type Order = z.infer<typeof order>
const empty = z.strictObject({})
const reference = z.strictObject({ order_id: id })
const receipt = z.object({ order })
export const tools = {
  search_restaurants: {
    description:
      'Find open restaurants in your city with eligible dishes. Filter by query, cuisine, INR price per dish, rating, spice (0–5) and ETA in minutes.',
    input: z.strictObject(filters),
    output: z.object({ restaurants: z.array(restaurant) }),
  },
  get_menu: {
    description: 'Inspect dishes by restaurant_id. Check eligible before adding.',
    input: z.strictObject({ restaurant_id: id, ...filters }),
    output: z.object({ restaurant, dishes: z.array(dish) }),
  },
  add_to_cart: {
    description:
      'Add dish_id and quantity (default 1). Use set for absolute quantity, remove or clear, or replace with replace_dish_id naming the old line. Switch clears the old cart atomically after user approval and requires expected_version from view_cart. Supply max_total in INR, max_eta, diet and exclude_allergens from the request.',
    input: z.strictObject({
      dish_id: id.optional(),
      quantity: z.number().int().min(0).max(100).optional(),
      action: z.enum(['add', 'set', 'remove', 'replace', 'clear', 'switch']).optional(),
      expected_version: z.number().int().nonnegative().optional(),
      replace_dish_id: id.optional(),
      max_total: amount.optional(),
      ...constraints,
    }),
    output: cart,
  },
  view_cart: { description: 'Show your cart, quantities, total INR and ETA.', input: empty, output: cart },
  preview_order: {
    description:
      'Validate the current cart. Show the full preview to the user and ask for explicit confirmation before placing.',
    input: empty,
    output: z.object({
      cart,
      confirmation_id: id,
      expires_at: z.number(),
      requires_reconfirmation: z.boolean(),
      address: z.string(),
    }),
  },
  place_order: {
    description:
      'Only after explicit user approval of the preview. If second_challenge is returned ask again and send confirmation_id and second_challenge (alias: challenge) after a separate approval.',
    input: z.strictObject({ confirmation_id: id, second_challenge: id.optional(), challenge: id.optional() }),
    output: z.object({
      order: order.optional(),
      second_challenge: id.optional(),
      requires_reconfirmation: z.literal(true).optional(),
      total: amount.optional(),
    }),
  },
  track_order: { description: 'Check your order status by order_id.', input: reference, output: receipt },
  cancel_order: {
    description: 'Cancel your placed or accepted order by order_id.',
    input: reference,
    output: receipt,
  },
} as const
export type ToolName = keyof typeof tools
