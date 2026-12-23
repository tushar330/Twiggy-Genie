import type { Diet, Cart, CartItem, Dish, Profile } from '../../contracts/src/index.js'
import type { Plan } from './model.js'

export type Limits = {
  diet?: Diet
  exclude_allergens?: string[]
  max_total?: number
  max_eta?: number
}

const allergyPatterns: Record<string, RegExp> = {
  dairy: /\b(dairy|milk|lactose|doodh)\b/,
  gluten: /\b(gluten|wheat|gehun)\b/,
  soy: /\b(soy|soya|soybeans?)\b/,
  tree_nut: /\b(tree[ _-]?nuts?|almonds?|cashews?|walnuts?|pistachios?|badam|kaju|nuts?)\b/,
  peanut: /\b(peanuts?|groundnuts?|moongphali|mungfali|nuts?)\b/,
  egg: /\b(eggs?|anda|ande)\b/,
  shellfish: /\b(shellfish|prawns?|shrimp|crabs?|lobster)\b/,
}

export function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/\bbiryanis?\b|\bbiriyanis?\b/g, 'biryani')
    .replace(/\bdosas\b/g, 'dosa')
    .replace(/\bnon[ -]?vegetarian\b|\bnon[ -]veg\b/g, 'nonveg')
    .replace(/\bteekha\b|\btikha\b|\bteekhi\b/g, 'spicy')
    .replace(/\bkam spicy\b/g, 'less spicy')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[!.?]+$/, '')
}

export function isHinglish(text: string) {
  return /\b(mujhe|chahiye|kuch|koi|bhai|dena|batao|bhejo|dikhao|karo|kar do|kardo|rakhna|bina|mat|nahi|nhi|rupees mein|ke andar|se kam|ek|haan|theek|mangao|khana|wala|wali|aaj|teekha|tikha)\b/i.test(
    text,
  )
}

function stricter(a?: number, b?: number) {
  return a == null ? b : b == null ? a : Math.min(a, b)
}

const rank = { jain: 0, veg: 1, eggetarian: 2, nonveg: 3 }
export function extractLimits(text: string, previous: Limits = {}): Limits {
  const diet: Diet | undefined = /\bjain\b/.test(text)
    ? 'jain'
    : /\b(vegetarian|veg|shakahari|vegetarian only|pure veg|no meat)\b/.test(text)
      ? 'veg'
      : /\beggetarian\b/.test(text)
        ? 'eggetarian'
        : undefined
  const exclusions = new Set(previous.exclude_allergens)
  for (const [name, regex] of Object.entries(allergyPatterns)) {
    for (const match of text.matchAll(new RegExp(regex.source, 'g'))) {
      const left = text.slice(0, match.index)
      const right = text.slice(match.index + match[0].length)
      if (
        /\b(no|without|avoid|allergic|allergies|allergy|exclude|cannot eat|can't eat|bina|skip|free from|do not add|intolerant to|sensitive to|except|allergy to|hold the|no added|refrain from)\b[^.;!?]{0,55}$/.test(
          left,
        ) ||
        /^[ -]?(free|allergy|allergies|se allergy|mat|nahi|nhi|ke bina|intolerance)\b/.test(right)
      ) {
        exclusions.add(name)
        break
      }
    }
  }
  const price = text.match(
    /\b(under|below|less than|within|up to|upto|at most|max(?:imum)?|budget(?: of| is)?|no more than|cheaper than|for under)\s*(?:rs\.?|₹|inr)?\s*(\d+)\b(?!\s*(?:minutes?|mins?|minut|hours?|hrs?)\b)/,
  )
  const altPrice = text.match(
    /(?:₹|rs\.?|inr)?\s*(\d+)\s*(?:rupees|rs\.?|₹|rupaye)?\s*(se kam|ke andar|mein|me\b|max(?:imum)?|or less|or below)\b/,
  )
  const money = text.match(/(?:₹|rs\.?|inr)\s*(\d+)\b|\b(\d+)\s*(?:rupees?|rupaye|rs\.?|inr)\b/)
  const priceLimit = price
    ? Number(price[2]) - Number(/under|below|less than|cheaper/.test(price[1]))
    : altPrice
      ? Number(altPrice[1]) - Number(altPrice[2] === 'se kam')
      : money
        ? Number(money[1] || money[2])
        : undefined
  const eta = text.match(/\b(\d+)\s*(minutes?|mins?|minut|hours?|hrs?)\b/)
  const maxEta = eta ? Number(eta[1]) * (eta[2].startsWith('h') ? 60 : 1) : undefined
  return {
    diet: previous.diet && (!diet || rank[previous.diet] < rank[diet]) ? previous.diet : diet,
    exclude_allergens: [...exclusions],
    max_total: stricter(previous.max_total, priceLimit),
    max_eta: stricter(previous.max_eta, maxEta),
  }
}

const counts: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  char: 4,
  paanch: 5,
  das: 10,
  double: 2,
}
export function quantity(text: string): number | undefined {
  const match =
    text.match(
      /\b(?:make (?:it|that)|quantity(?: to)?|for|order|add|give me|get me|need|want|send|mujhe|set(?: it)? to|change(?: it)? to)\s+(\d+|[a-z]+)\b(?!\s*(?:mins?|minutes?|hours?|hrs?|rs|rupees|ke andar|se kam|mein)\b)/,
    ) ?? text.match(/^(\d+|[a-z]+)\b(?!\s*(?:mins?|minutes?|hours?|hrs?|rs|rupees|ke andar|se kam|mein)\b)/)
  if (/^do (?:not|you|i|we|they)\b/.test(text)) return undefined
  if (match && /^\d+$/.test(match[1])) return Number(match[1])
  if (match && Object.hasOwn(counts, match[1])) return counts[match[1]]
  const serving = text.match(
    /\bfor (one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b(?!\s*(?:mins?|minutes?|hours?|hrs?|rs|rupees)\b)/,
  )
  if (serving) return Number(serving[1]) || counts[serving[1]]
  if (/\bdouble\b/.test(text)) return 2
}

export function requestConflict(text: string, profile: Profile, limits: Limits) {
  // Do not reinterpret an unsafe dish as another meal without informed approval.
  const wanted = text
    .replace(/\b(?:without|no|avoid|exclude|bina|allergic to|allergy to)\s+[\w-]+/g, '')
    .replace(/\b\w+[- ](?:free|allergy|allergies)\b/g, '')
  const allergy = [...profile.allergens, ...(limits.exclude_allergens ?? [])].find((a) =>
    allergyPatterns[a]?.test(wanted),
  )
  if (allergy) return 'your ' + allergy.replace('_', ' ') + ' restriction'
  const diet = limits.diet && rank[limits.diet] < rank[profile.diet] ? limits.diet : profile.diet
  if (
    (diet !== 'nonveg' &&
      /\b(chicken|mutton|fish|prawns?|shrimp|crab|beef|pork|nonveg|meat|seafood)\b/.test(wanted)) ||
    (rank[diet] <= rank.veg && /\b(eggs?|anda|ande)\b/.test(wanted))
  )
    return 'your ' + diet + ' diet'
}

const cuisines = ['south indian', 'north indian', 'chinese', 'street food', 'healthy', 'dessert', 'seafood']
const foods =
  /\b(?:[a-z]+ )?(biryani|dosa|sambar|curry|noodles?|paneer|rice|prawn|chicken|chaat|pav|salad|pizza|burger|pasta|thali|paratha|roll|idli|khichdi|upma|vada|momos?|soup|brownie|jamun|rasmalai|chikki|custard|puri|masala|dabeli|bhature|makhani|manchurian|fries|sandwich)\b/
export function target(text: string, plan?: Plan) {
  const restaurant = text
    .match(/\bfrom\s+([^,;.!?]+?)(?:\s+(?:under|within|for|without|with|below|please)\b|[,;.!?]|$)/)?.[1]
    ?.trim()
  if (restaurant && !/^(?:the|your|a|my) (?:menu|usual|last|best)/.test(restaurant))
    return { query: restaurant, restaurant }
  const cuisine =
    cuisines.find((c) => text.includes(c)) ||
    (/\b(sweets?|mitha|meetha)\b/.test(text) ? 'dessert' : undefined)
  const dish = text.match(
    /\b(?:chicken biryani|egg fried rice|veg dum biryani|veg biryani|paneer biryani|mutton biryani|egg biryani|prawn curry|masala dosa|butter chicken|kadai paneer|chilli paneer|paneer butter masala|dal makhani|gulab jamun|chole bhature|pav bhaji|pani puri|vada pav|bhel puri|fried rice|hakka noodles|idli sambar|aloo paratha|chocolate brownie|fruit custard)\b/,
  )?.[0]
  if (dish) return { query: dish }
  if (cuisine)
    return { cuisine: cuisine === 'dessert' ? 'Desserts' : cuisine.replace(/\b\w/g, (c) => c.toUpperCase()) }
  const proposed = normalize(plan?.query || '')
    .replace(
      /\b(veg|vegetarian|jain|eggetarian|spicy|light|tasty|hot|food|meal|dinner|breakfast|lunch|snack|something|healthy|a|the|nice|please|generic|mild|none|dish|dishes)\b/g,
      ' ',
    )
    .trim()
    .replace(/\s+/g, ' ')
  const food = foods.exec(text)?.[1]
  // The model may extract search text, never an ID, a price, a command or consent.
  if (
    proposed &&
    /^[a-z ]{2,48}$/.test(proposed) &&
    text.includes(proposed) &&
    (!food || proposed.includes(food)) &&
    !/\b(no|under|without|allergic|free|dairy|gluten|soy|nut|and|or|for|me|order|less|with|some|any|under|want|light)\b/.test(
      proposed,
    )
  ) {
    return { query: proposed }
  }
  if (food) return { query: food }
  return {}
}

export function selectLine(text: string, cart: Cart): CartItem | undefined {
  if (cart.items.length === 1 && !/\b(swap|remove|replace)\b (?:the )?[a-z]+/.test(text)) return cart.items[0]
  const name = text.split(/\s+(?:for|with|instead of)\s+/)[0]
  const lines = cart.items.filter(
    (item) =>
      name.includes(item.dish_id.toLowerCase()) ||
      item.name
        .toLowerCase()
        .split(/\W+/)
        .some((part) => part.length > 2 && name.split(/\W+/).includes(part)),
  )
  if (lines.length === 1) return lines[0]
  if (cart.items.length === 1 && /\b(it|this|that|item)\b/.test(name)) return cart.items[0]
}

export function mealTime() {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(
      new Date(),
    ),
  )
  return hour >= 22 || hour < 5
    ? 'late-night snack'
    : hour >= 5 && hour < 11
      ? 'breakfast'
      : hour < 16 && hour >= 11
        ? 'lunch'
        : hour >= 16 && hour < 19
          ? 'snack'
          : 'dinner'
}

export function rankDishes(dishes: Dish[], text: string) {
  const meal = text.match(/\b(breakfast|lunch|snack|dinner)\b/)?.[0] || mealTime()
  const preferred = /\blight\b/.test(text)
    ? /salad|idli|upma|khichdi|sprouts/i
    : meal === 'breakfast'
      ? /dosa|idli|upma|paratha|vada|sprouts/i
      : meal.includes('snack')
        ? /chaat|puri|pav|chikki|dabeli|roll|brownie/i
        : /biryani|thali|curry|rice|bowl|paneer|khichdi|dal|chole/i
  const score = (dish: Dish) =>
    Number(preferred.test(dish.name)) * 2 + dish.rating - dish.eta_minutes / 100 - dish.price / 5000
  return dishes.filter((d) => d.eligible).sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))
}
