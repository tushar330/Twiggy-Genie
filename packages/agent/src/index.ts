import type { Cart, CartItem, Dish, Order, Profile, Restaurant } from '../../contracts/src/index.js'
import { interpret, newUsage } from './model.js'
import {
  extractLimits,
  isHinglish,
  mealTime,
  normalize,
  quantity,
  rankDishes,
  requestConflict,
  selectLine,
  target,
  type Limits,
} from './intent.js'

type Choice = {
  id: string
  name: string
  restaurant_id: string
  restaurant: string
  price: number
  eta: number
}
type State = {
  pending?: { id: string; challenge?: string; total: number }
  switchTo?: { choice: Choice; quantity: number; version: number }
  choices?: Choice[]
  choiceQuantity?: number
  alternative?: boolean
  limits?: Limits
  hinglish?: boolean
  lastOrder?: string
}
export type ChatInput = {
  message: string
  profile: Profile
  state: State
  history: Order[]
  call: (tool: string, args: Record<string, unknown>) => Promise<any>
  emit: (type: string, data: any) => void
}

function summary(cart: Cart) {
  return cart.items.length
    ? cart.restaurant_name +
        ' · ' +
        cart.items.map((i) => i.quantity + ' × ' + i.name + ' (₹' + i.price * i.quantity + ')').join(', ') +
        '. Total ₹' +
        cart.total +
        ' · about ' +
        cart.eta_minutes +
        ' min.'
    : 'Your cart is empty.'
}
const money = (n: number) => '₹' + n.toLocaleString('en-IN')
const errors: Record<string, string> = {
  EMPTY_CART: 'Your cart is empty. What would you like to eat?',
  BUDGET_EXCEEDED: 'That would exceed your budget. Would you like a lower-priced option?',
  ETA_EXCEEDED: 'I can’t meet that delivery time. Would you like to see the fastest options?',
  ALLERGEN_CONFLICT: 'That conflicts with your allergen restrictions. Would you like a safe alternative?',
  DIET_VIOLATION: 'That conflicts with your diet. Would you like a different dish?',
  RESTAURANT_CLOSED: 'That restaurant is closed. Would you like an open alternative?',
  DIFFERENT_RESTAURANT: 'Your cart has items from another restaurant. Please review them before switching.',
  OUTSIDE_CITY: 'That restaurant does not deliver to your city.',
  NOT_FOUND: 'I couldn’t find that item or order.',
  CANNOT_CANCEL: 'That order is past the cancellation window.',
  INVALID_INPUT: 'I couldn’t apply that request. Could you rephrase it?',
}
const approval =
  /^(?:yes(?: please|,? (?:confirm|place (?:it|the order)|go ahead))?|confirm(?: order)?|place (?:it|the order|my order)|go ahead|haan|han|haan[, ]+kar do|ji haan|pakka|confirm karo)$/
const decline = /^(?:no|no thanks|not now|never mind|nevermind|stop|cancel|nahi|nhi|mat karo)$/
const asChoice = (dish: Dish, name: string): Choice => ({
  id: dish.id,
  name: dish.name,
  restaurant_id: dish.restaurant_id,
  restaurant: name,
  price: dish.price,
  eta: dish.eta_minutes,
})

// Only typed user input can transition the approval state. Model output is confined
// to read-only intent classification and search, with no authority over checkout.
export async function chat({ message, profile, state: prior, call, emit, history }: ChatInput) {
  const usage = newUsage()
  const wantsAlternatives = prior.alternative === true && approval.test(normalize(message))
  const text = wantsAlternatives ? 'show me food' : normalize(message)
  const hindi = isHinglish(message) || !!prior.hinglish
  const state: State = { hinglish: hindi, limits: prior.limits, lastOrder: prior.lastOrder }
  async function respond(kind: string, reply: string) {
    // Stream only validated user-facing copy, never raw model tokens or MCP credentials.
    for (const segment of reply.match(/(?:\S+\s*){1,4}/gu) || []) {
      emit('delta', { text: segment })
      await new Promise<void>((done) => setImmediate(done))
    }
    return { kind, reply, usage, state }
  }
  const ask = (english: string, hinglish: string) => respond('clarify', hindi ? hinglish : english)
  async function preview() {
    const receipt = await call('preview_order', {})
    const limits = state.limits
    const reviewed: Cart = receipt.cart
    // A cart can also be changed via the UI or another MCP client. Check any
    // conversational restrictions that arose after its last successful mutation.
    if (limits) {
      if (reviewed.total > (limits.max_total ?? Infinity)) return respond('refuse', errors.BUDGET_EXCEEDED)
      if (reviewed.eta_minutes > (limits.max_eta ?? Infinity)) return respond('refuse', errors.ETA_EXCEEDED)
      if (reviewed.items.some((item) => item.allergens.some((a) => limits.exclude_allergens?.includes(a)))) {
        return respond('refuse', errors.ALLERGEN_CONFLICT)
      }
      if (limits.diet && limits.diet !== profile.diet) {
        const menu = await call('get_menu', { restaurant_id: reviewed.restaurant_id, diet: limits.diet })
        if (!reviewed.items.every((i) => menu.dishes.some((d: Dish) => d.id === i.dish_id && d.eligible))) {
          return respond('refuse', errors.DIET_VIOLATION)
        }
      }
    }
    state.pending = { id: receipt.confirmation_id, total: receipt.cart.total }
    const prompt = hindi ? 'Order kar doon? “Haan” boliye.' : 'Place this order? Reply “yes” to confirm.'
    const warning = receipt.requires_reconfirmation ? ' Above ₹2,000, I’ll ask twice.' : ''
    return respond(
      'preview',
      summary(receipt.cart) + ' Deliver to ' + receipt.address + '.' + warning + ' ' + prompt,
    )
  }
  async function add(choice: Choice, count: number, cart: Cart, replace?: CartItem) {
    if (cart.restaurant_id && cart.restaurant_id !== choice.restaurant_id && !replace) {
      state.switchTo = { choice, quantity: count, version: cart.version }
      return ask(
        'Replace your cart from ' +
          cart.restaurant_name +
          ' with ' +
          count +
          ' × ' +
          choice.name +
          ' from ' +
          choice.restaurant +
          ' for ' +
          money(choice.price * count) +
          '?',
        'Purana cart hata kar ' + choice.restaurant + ' se ' + count + ' × ' + choice.name + ' add karoon?',
      )
    }
    await call('add_to_cart', {
      dish_id: choice.id,
      quantity: count,
      ...state.limits,
      ...(replace ? { action: 'replace', replace_dish_id: replace.dish_id } : {}),
    })
    return await preview()
  }
  try {
    if (
      decline.test(text) ||
      /\b(?:don['’]?t|do not|never|please no|not to|mat|no need to)\b.*\b(?:order|place|add|cancel|clear|remove|karna|karo)\b|\b(?:cancel|order|place|add|remove|clear)\b.*\b(?:mat|nahi|nhi)\b/.test(
        text,
      )
    ) {
      return respond(
        'cart',
        hindi
          ? 'Theek hai, order place nahi hua. Cart waise hi hai.'
          : 'I left your cart unchanged. No new order was placed.',
      )
    }
    if (approval.test(text)) {
      if (prior.pending) {
        const result = await call('place_order', {
          confirmation_id: prior.pending.id,
          ...(prior.pending.challenge ? { second_challenge: prior.pending.challenge } : {}),
        })
        if (result.requires_reconfirmation && result.second_challenge) {
          state.pending = { ...prior.pending, challenge: result.second_challenge }
          return respond(
            'reconfirm',
            money(result.total) +
              (hindi
                ? ' ₹2,000 se zyada hai. Dobara confirm karenge? “Haan” boliye.'
                : ' exceeds ₹2,000. Please confirm a second time. Place the order? Reply “yes”.'),
          )
        }
        const order: Order = result.order
        state.lastOrder = order.id
        state.limits = undefined
        return respond(
          'placed',
          (hindi ? 'Order ho gaya! ' : 'Order placed! ') +
            order.restaurant_name +
            ' · ' +
            money(order.total) +
            ' · ' +
            order.eta_minutes +
            ' min.',
        )
      }
      if (prior.switchTo) {
        const cart: Cart = await call('view_cart', {})
        if (cart.version !== prior.switchTo.version)
          return respond('refuse', 'Your cart has changed. Please review it before switching.')
        const { choice, quantity } = prior.switchTo
        await call('add_to_cart', {
          ...state.limits,
          action: 'switch',
          dish_id: choice.id,
          quantity,
          expected_version: cart.version,
        })
        return await preview()
      }
      return ask(
        'I don’t have a pending preview. What would you like to order?',
        'Abhi koi preview nahi hai. Kya order karna hai?',
      )
    }
    if (
      /\b(?:track|status|where is my order|cancel (?:my |the )?order|order kahan|order cancel)\b/.test(text)
    ) {
      const cancellation = /\bcancel\b/.test(text)
      if (
        cancellation &&
        !/^(?:(?:can you|could you|please) )?(?:cancel (?:my |the )?order|order cancel(?: karo| kar do)?)(?: [a-z0-9-]+)?(?: please)?$/.test(
          text,
        )
      ) {
        return ask('Do you want to cancel a specific order?', 'Kya aap koi order cancel karna chahte hain?')
      }
      const exact = history.find((o) => text.includes(o.id.toLowerCase()))
      const available = history.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status))
      if (cancellation && !exact && /cancel (?:my |the )?order (?!please$)\S+/.test(text))
        return respond('refuse', 'I couldn’t find that order.')
      if (cancellation && !exact && available.length > 1)
        return ask('Which order ID should I cancel?', 'Kaunsa order ID cancel karoon?')
      const order = exact ?? available[0] ?? history[0]
      if (!order) return respond('refuse', 'You have no orders yet.')
      if (!exact && /\b[a-f0-9]{8}-[a-f0-9-]{8,}\b/.test(text))
        return respond('refuse', 'I couldn’t find that order.')
      const result = await call(cancellation ? 'cancel_order' : 'track_order', { order_id: order.id })
      return respond(
        cancellation ? 'cancelled' : 'tracked',
        result.order.restaurant_name + ' · ' + result.order.status.toLowerCase().replaceAll('_', ' ') + '.',
      )
    }
    if (/^(?:view|show|check|open|what(?:’s|'s) in)?\s*(?:my |the )?cart$/.test(text)) {
      const cart = await call('view_cart', {})
      return respond('cart', summary(cart))
    }
    if (
      /^(?:checkout|check out|preview(?: (?:my |the )?(?:cart|order))?|review (?:my |the )?(?:cart|order)|place order)$/.test(
        text,
      )
    )
      return await preview()
    if (/^(?:clear|empty) (?:my |the )?cart$/.test(text)) {
      await call('add_to_cart', { action: 'clear' })
      state.limits = undefined
      return respond('cart', 'Cart cleared.')
    }
    let plan
    try {
      plan = wantsAlternatives ? undefined : await interpret(message, usage)
    } catch {
      return respond(
        'error',
        usage.provider +
          ' couldn’t interpret that request. Please check the model connection or quota and try again.',
      )
    }
    const cart: Cart = await call('view_cart', {})
    const limits = extractLimits(text, prior.limits)
    state.limits = limits
    const count = quantity(text)
    if (count != null && (count < 1 || count > 100))
      return ask(
        'How many portions would you like, from 1 to 100?',
        '1 se 100 ke beech kitne portions chahiye?',
      )
    if ((limits.max_total ?? 1) < 1 || (limits.max_eta ?? 1) < 1)
      return respond('refuse', 'No meal can meet that limit.')
    const conflict = requestConflict(text, profile, limits)
    if (conflict) {
      state.alternative = true
      return respond(
        'refuse',
        'I can’t add that because of ' + conflict + '. Would you like a safe alternative?',
      )
    }
    const selection = text.match(
      /^(?:add |order |choose |get |i(?:'ll| will) take )?(?:the )?(first|second|third|one|two|three|1|2|3)(?: one| option)?$/,
    )
    if (prior.choices && selection) {
      const index = ['first', 'one', '1'].includes(selection[1])
        ? 0
        : ['second', 'two', '2'].includes(selection[1])
          ? 1
          : 2
      const choice = prior.choices[index]
      if (choice) return await add(choice, prior.choiceQuantity ?? 1, cart)
      return ask('Which listed option would you like?', 'List se kaunsa option chahiye?')
    }
    if (/\b(?:usual|reorder|same as last time|last order again|phir se)\b/.test(text)) {
      const order = history.find((o) => o.status !== 'CANCELLED')
      if (!order)
        return ask(
          'I don’t have a previous meal yet. What would you like?',
          'Pehle ka order nahi mila. Kya khayenge?',
        )
      const menu = await call('get_menu', { restaurant_id: order.restaurant_id })
      const valid: Dish[] = order.items.map((item) =>
        menu.dishes.find((d: Dish) => d.id === item.dish_id && d.eligible),
      )
      if (valid.some((d) => !d))
        return respond('refuse', 'Your previous meal is no longer eligible. Would you like alternatives?')
      if (valid.length === 1)
        return await add(asChoice(valid[0], order.restaurant_name), order.items[0].quantity, cart)
      state.choices = valid.slice(0, 3).map((d) => asChoice(d, order.restaurant_name))
      return respond(
        'suggest',
        'From your last order at ' +
          order.restaurant_name +
          ' — ' +
          state.choices.map((c, i) => i + 1 + '. ' + c.name).join(', ') +
          '. Which one shall I add?',
      )
    }
    const swap = /\b(swap|replace|switch|instead|less spicy|milder|badal)\b/.test(text)
    const remove = /\b(remove|delete|hatao)\b/.test(text)
    const resize =
      /\b(make (it|that)|set (the )?quantity|change (it|quantity)|double|quantity|kar do|kardo)\b/.test(
        text,
      ) &&
      (!target(text).query || /\bmake (it|that)\b/.test(text))
    if (swap || remove || resize) {
      const item = selectLine(text, cart)
      if (!item) return ask('Which item would you like to change?', 'Kaunsa item badalna hai?')
      if (remove) {
        const next = await call('add_to_cart', { ...limits, action: 'remove', dish_id: item.dish_id })
        if (!next.items.length) state.limits = undefined
        return respond('cart', summary(next))
      }
      if (!swap) {
        if (!count) return ask('How many portions would you like?', 'Kitne portions chahiye?')
        await call('add_to_cart', { ...limits, action: 'set', dish_id: item.dish_id, quantity: count })
        return await preview()
      }
      const mildSwap = /\bmild\b/.test(text)
      const milder = /\b(less spicy|milder)\b/.test(text)
      if (milder && item.spice_level <= 0)
        return respond('refuse', 'That dish is already at the mildest spice level.')
      const replacement = text.split(/\s+(?:for|with|instead of)\s+/)[1]
      if (!milder && !replacement) return ask('What would you like instead?', 'Iski jagah kya chahiye?')
      const { max_total, ...filters } = limits
      const menu = await call('get_menu', {
        restaurant_id: cart.restaurant_id,
        ...filters,
        ...(replacement ? target(replacement) : {}),
        ...(milder ? { max_spice: item.spice_level - 1 } : mildSwap ? { max_spice: 2 } : {}),
        max_price: Math.floor(
          (Math.min(profile.budget, max_total ?? Infinity) - cart.total + item.price * item.quantity) /
            item.quantity,
        ),
      })
      // "Paneer hata ke" excludes every paneer variant, including a milder one.
      const removed = /\bhata\s*(ke|kar)\b/i.test(message)
        ? text.match(/^swap (?:the )?(.+?) for /)?.[1]
        : undefined
      const match = rankDishes(menu.dishes, text).find(
        (d) => d.id !== item.dish_id && !(removed && d.name.toLowerCase().includes(removed)),
      )
      if (!match)
        return respond(
          'refuse',
          'I couldn’t find a suitable replacement at this restaurant. Your cart is unchanged.',
        )
      return await add(asChoice(match, menu.restaurant.name), item.quantity, cart, item)
    }
    const { restaurant, ...search } = target(text, plan)
    const requestedDish = restaurant ? target(text.split(/\bfrom\b/)[0]).query : undefined
    const specific = !!(
      search.query ||
      search.cuisine ||
      /\b(spicy|mild|breakfast|lunch|dinner|snack|jain|veg|vegetarian|khana|dessert|sweets?|healthy|gluten|dairy|food|meal)\b/.test(
        text,
      )
    )
    const explicitBrowse =
      /\b(?:show|list|suggest|recommend|ideas|options|browse|menu|what can|what should|dikhao|batao|how much|price of|do you (?:have|sell)|what is|which|can i see)\b/.test(
        text,
      )
    const browse =
      explicitBrowse ||
      (plan?.action === 'browse' && !/\b(order|add|get me|i want|chahiye|bhej do|bhejo|for two)\b/.test(text))
    if (!specific && !explicitBrowse)
      return ask('What dish or cuisine are you in the mood for?', 'Kaunsi dish ya cuisine chahiye?')
    const { max_total, ...filters } = limits
    const budget = Math.min(profile.budget, max_total ?? Infinity)
    const portions = count ?? 1
    const spicy = /\b(spicy|hot|mirchi)\b/.test(text)
    const mild = /\b(mild|no spice|not spicy|non[- ]spicy|no mirchi)\b/.test(text)
    const rating = text.match(/\b([0-5](?:\.\d)?)\s*(?:\+|stars?|rating|rated)/)
    const { restaurants }: { restaurants: Restaurant[] } = await call('search_restaurants', {
      ...search,
      ...filters,
      limit: 20,
      max_price: Math.floor(budget / portions),
      ...(mild ? { max_spice: 2 } : spicy ? { min_spice: 4 } : {}),
      ...(rating ? { min_rating: Number(rating[1]) } : {}),
    })
    const candidates = restaurants.filter(
      (r) =>
        r.is_open &&
        (!restaurant || r.name.toLowerCase() === restaurant || r.id.toLowerCase() === restaurant),
    )
    if (restaurant && requestedDish && candidates.length === 1) {
      const { dishes } = await call('get_menu', {
        restaurant_id: candidates[0].id,
        query: requestedDish,
        ...filters,
        max_price: Math.floor(budget / portions),
        ...(mild ? { max_spice: 2 } : spicy ? { min_spice: 4 } : {}),
      })
      candidates[0] = {
        ...candidates[0],
        dishes: dishes.filter((d: Dish) => d.name.toLowerCase().includes(requestedDish)),
      }
    }
    const dishes = rankDishes(
      candidates
        .flatMap((r) => r.dishes)
        .filter(
          (d) =>
            !search.query ||
            !!restaurant ||
            d.name.toLowerCase().includes(search.query) ||
            d.id.toLowerCase() === search.query,
        ),
      text,
    )
    const picks = dishes.map((d) => asChoice(d, candidates.find((r) => r.id === d.restaurant_id)!.name))
    if (!picks.length) state.alternative = true
    if (!picks.length)
      return respond(
        'refuse',
        hindi
          ? 'Aapki conditions ke hisaab se koi option nahi mila. Koi aur dish dekhein?'
          : 'I couldn’t find an open match in ' +
              profile.city +
              ' within your restrictions and ' +
              money(budget) +
              ' budget. Would you like a different option?',
      )
    if (browse) {
      state.choiceQuantity = portions
      state.choices = picks.filter((c, i) => picks.findIndex((p) => p.name === c.name) === i).slice(0, 3)
      const lines = state.choices.map(
        (c, i) =>
          i +
          1 +
          '. ' +
          (portions > 1 ? portions + ' × ' : '') +
          c.name +
          ' · ' +
          c.restaurant +
          ' · ' +
          money(c.price * portions) +
          ' · ' +
          c.eta +
          ' min',
      )
      return respond(
        'suggest',
        (hindi ? 'Aapke liye ' : 'My ') +
          mealTime() +
          ' picks\n' +
          lines.join('\n') +
          (hindi ? '\nKaunsa add karoon?' : '\nWhich one should I add?'),
      )
    }
    const local = picks.find(
      (c) => c.restaurant_id === cart.restaurant_id && cart.total + c.price * portions <= budget,
    )
    return await add(local ?? picks[0], portions, cart)
  } catch (exception) {
    const code = (exception as { code?: string })?.code ?? ''
    if (code.includes('CONFIRMATION') || code === 'CART_CHANGED' || code === 'SECOND_CHALLENGE_REQUIRED') {
      return respond(
        'refuse',
        'That preview is no longer valid. Please request a new preview before ordering.',
      )
    }
    return errors[code]
      ? respond('refuse', errors[code])
      : respond('error', 'I couldn’t verify the result. Check your cart and orders before trying again.')
  }
}
