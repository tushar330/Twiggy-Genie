import { useEffect, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CookingPot,
  Check,
  ChevronRight,
  Clock3,
  Croissant,
  Flame,
  Fish,
  IceCreamBowl,
  Leaf,
  MapPin,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Soup,
  Star,
  Trash2,
  Utensils,
} from 'lucide-react'
import type { Cart, CartItem, Dish, Order, Profile, Restaurant } from '../../contracts/src/index.js'
import { Bag } from './Art'
import { allergenName, dietName, money, problem, tool, type ToolResult } from './api'

type Mutate = (fn: () => Promise<void>) => void
type Add = (dish: Dish) => void
type Menu = (id: string) => void
export type Preview = ToolResult<'preview_order'> & { second_challenge?: string }

const cuisines = {
  'South Indian': Croissant,
  Biryani: Soup,
  Desserts: IceCreamBowl,
  Seafood: Fish,
  Healthy: Leaf,
  'Street Food': Flame,
  Chinese: CookingPot,
  'North Indian': Utensils,
}

export function RestaurantTile({ value: r, onMenu }: { value: Restaurant; onMenu: Menu }) {
  const Icon = cuisines[r.cuisine as keyof typeof cuisines] || Soup
  return (
    <button type="button" className="restaurant" onClick={() => onMenu(r.id)}>
      <div className={'cuisine c' + (Number(r.id.slice(1)) % 4)}>
        <Icon size={25} />
      </div>
      <span className="grow">
        <strong>{r.name}</strong>
        <small>
          {r.cuisine} · {r.eta_minutes} min
        </small>
      </span>
      <small className="rating">
        <Star size={12} fill="currentColor" />
        {r.rating.toFixed(1)}
      </small>
      <ChevronRight size={18} />
    </button>
  )
}

export function DietDot({ type }: { type: CartItem['veg_type'] }) {
  return <span className={'dot ' + type} role="img" aria-label={type} title={type} />
}

export function DishRow({ dish, add, busy }: { dish: Dish; add: Add; busy: boolean }) {
  return (
    <div className="dish">
      <div className="grow">
        <strong>
          <DietDot type={dish.veg_type} />
          {dish.name}
        </strong>
        <small>
          {money(dish.price)} · {dish.eta_minutes} min · Spice {dish.spice_level}/5
          {dish.jain_friendly ? ' · Jain' : ''}
        </small>
        {dish.allergens.length > 0 && <small>Contains {dish.allergens.map(allergenName).join(', ')}</small>}
      </div>
      {dish.eligible ? (
        <button className="outline" disabled={busy} onClick={() => add(dish)} aria-label={'Add ' + dish.name}>
          Add <Plus size={14} />
        </button>
      ) : (
        <small>Unavailable</small>
      )}
    </div>
  )
}

export function MenuView({
  id,
  add,
  busy,
  onBack,
}: {
  id: string
  add: Add
  busy: boolean
  onBack: () => void
}) {
  const [menu, setMenu] = useState<ToolResult<'get_menu'>>()
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    let active = true
    tool('get_menu', { restaurant_id: id, limit: 100 })
      .then((data) => {
        if (active) setMenu(data)
      })
      .catch((err) => {
        if (active) setError(problem(err))
      })
    return () => {
      active = false
    }
  }, [id])
  const dishes = menu?.dishes.filter((d) => d.name.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <button className="subtle back" onClick={onBack}>
        <ArrowLeft size={16} />
        All restaurants
      </button>
      {error ? (
        <p role="alert">{error}</p>
      ) : !menu ? (
        <p>Loading menu…</p>
      ) : (
        <>
          <h3>{menu.restaurant.name}</h3>
          <p className="muted">
            {menu.restaurant.cuisine} · ★ {menu.restaurant.rating} · {menu.restaurant.eta_minutes} min
          </p>
          <input
            type="search"
            placeholder="Find a dish"
            aria-label="Find a dish"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {dishes?.map((d) => (
            <DishRow key={d.id} dish={d} add={add} busy={busy || !menu.restaurant.is_open} />
          ))}
          {!dishes?.length && <p>No matching dishes. Try another search.</p>}
        </>
      )}
    </>
  )
}

export function Browse({ onMenu }: { onMenu: Menu }) {
  const [results, setResults] = useState<Restaurant[]>()
  const [error, setError] = useState('')
  const [filters, setFilters] = useState({})
  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const args = Object.fromEntries(
      [...form.entries()]
        .filter(([, v]) => v !== '')
        .map(([k, v]) => [k, ['query', 'cuisine'].includes(k) ? v : Number(v)]),
    )
    setFilters(args)
  }
  useEffect(() => {
    let active = true
    setResults(undefined)
    setError('')
    tool('search_restaurants', { ...filters, limit: 100 })
      .then((data) => {
        if (active) setResults(data.restaurants)
      })
      .catch((err) => {
        if (active) setError(problem(err))
      })
    return () => {
      active = false
    }
  }, [filters])
  return (
    <>
      <form className="filters" onSubmit={search}>
        <div className="pair">
          <input
            aria-label="Search restaurants"
            type="search"
            name="query"
            placeholder="Dish or place"
            maxLength={120}
          />
          <select name="cuisine" aria-label="Cuisine">
            <option value="">All cuisines</option>
            {Object.keys(cuisines).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="pair">
          <input name="max_price" type="number" aria-label="Maximum price" placeholder="Max ₹" min={1} />
          <input name="max_eta" type="number" aria-label="Maximum ETA" placeholder="Max min" min={1} />
          <select name="min_rating" aria-label="Minimum rating">
            <option value="">Rating</option>
            {[3, 3.5, 4, 4.5].map((v) => (
              <option key={v} value={v}>
                {v} ★ +
              </option>
            ))}
          </select>
        </div>
        <button className="primary">
          <Search size={16} />
          Search
        </button>
      </form>
      {error ? (
        <p role="alert">{error}</p>
      ) : results ? (
        <>
          <small className="meta">
            {results.length ? results.length + ' nearby' : 'No matches. Try changing the filters.'}
          </small>
          {results.map((r) => (
            <RestaurantTile key={r.id} value={r} onMenu={onMenu} />
          ))}
        </>
      ) : (
        <p>Finding restaurants…</p>
      )}
    </>
  )
}

export function Receipt({ cart, address }: { cart: Cart; address: string }) {
  return (
    <div className="receipt">
      <strong>{cart.restaurant_name}</strong>
      {cart.items.map((line) => (
        <div key={line.dish_id}>
          <span>
            {line.quantity} × {line.name}
          </span>
          {money(line.price * line.quantity)}
        </div>
      ))}
      <div className="sum">
        <strong>Total</strong>
        <strong>{money(cart.total)}</strong>
      </div>
      <small>
        <MapPin />
        {address}
      </small>
      <small>
        <Clock3 />
        {cart.eta_minutes} min
      </small>
    </div>
  )
}

export function CartPanel({
  cart,
  profile,
  busy,
  change,
  browse,
  checkout,
  edit,
}: {
  cart: Cart
  profile: Profile
  busy: boolean
  change: (item: CartItem, quantity: number) => void
  browse: () => void
  checkout: () => void
  edit: () => void
}) {
  return (
    <div className="cart">
      <div className="cart-title">
        <ShoppingBag size={21} />
        <h2>Your cart</h2>
      </div>
      {!cart.items.length ? (
        <div className="empty">
          <Bag />
          <strong>Your cart is empty</strong>
          <p>Ask Genie for a suggestion or pick something from a menu.</p>
          <button className="outline" onClick={browse}>
            Browse restaurants <ArrowRight size={16} />
          </button>
        </div>
      ) : (
        <div className="cart-list">
          <div className="cart-shop">
            <strong>{cart.restaurant_name}</strong>
            <small>
              <Clock3 size={15} />
              {cart.eta_minutes} min
            </small>
          </div>
          {cart.items.map((item) => (
            <div className="line" key={item.dish_id}>
              <strong>
                <DietDot type={item.veg_type} />
                {item.name}
              </strong>
              <div className="line-detail">
                <div className="qty">
                  <button
                    aria-label={item.quantity === 1 ? 'Remove ' + item.name : 'Decrease ' + item.name}
                    disabled={busy}
                    onClick={() => change(item, item.quantity - 1)}
                  >
                    {item.quantity === 1 ? <Trash2 /> : <Minus />}
                  </button>
                  {item.quantity}
                  <button
                    aria-label={'Increase ' + item.name}
                    disabled={busy || item.quantity >= 100}
                    onClick={() => change(item, item.quantity + 1)}
                  >
                    <Plus />
                  </button>
                </div>
                <strong>{money(item.price * item.quantity)}</strong>
              </div>
            </div>
          ))}
          <div className="sum">
            <strong>Total</strong>
            <strong>{money(cart.total)}</strong>
          </div>
          <p className="muted">{money(profile.budget - cart.total)} left in your budget</p>
          <button className="primary" disabled={busy} onClick={checkout}>
            Review order <ArrowRight size={18} />
          </button>
        </div>
      )}
      <button className="prefs" disabled={busy} onClick={edit}>
        <span>
          <Check size={15} /> Your preferences
        </span>
        <p>
          {dietName[profile.diet]} · {money(profile.budget)} limit
        </p>
        {profile.allergens.length > 0 && <p>Avoid {profile.allergens.map(allergenName).join(', ')}</p>}
      </button>
    </div>
  )
}

export function status(order: Order) {
  return order.status.toLowerCase().replaceAll('_', ' ')
}

export function Orders({
  orders,
  busy,
  mutate,
  update,
}: {
  orders: Order[]
  busy: boolean
  mutate: Mutate
  update: (order: Order) => void
}) {
  const [cancel, setCancel] = useState('')
  const steps = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
  if (!orders.length)
    return (
      <div className="empty">
        <Bag />
        <strong>No orders yet</strong>
        <p>Your orders will appear here after checkout.</p>
      </div>
    )
  return (
    <>
      {orders.map((order) => (
        <article className="order" key={order.id}>
          <div className="order-title">
            <strong>{order.restaurant_name}</strong>
            <strong>{money(order.total)}</strong>
          </div>
          <small>
            {new Date(order.created_at).toLocaleString('en-IN')} · #{order.id.slice(-7)}
          </small>
          <p>{order.items.map((i) => i.quantity + ' × ' + i.name).join(', ')}</p>
          <span className="status">{status(order)}</span>
          {order.status !== 'CANCELLED' && (
            <div aria-label="Delivery progress" className="progress">
              {steps.map((s, i) => (
                <i key={s} className={i <= steps.indexOf(order.status) ? 'active' : ''} />
              ))}
            </div>
          )}
          <small>{order.address}</small>
          {['PLACED', 'ACCEPTED'].includes(order.status) &&
            (cancel !== order.id ? (
              <button className="text-link" onClick={() => setCancel(order.id)}>
                Cancel order
              </button>
            ) : (
              <div className="actions">
                <button className="outline" onClick={() => setCancel('')}>
                  Keep order
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    mutate(async () => update((await tool('cancel_order', { order_id: order.id })).order))
                  }
                >
                  Yes, cancel
                </button>
              </div>
            ))}
        </article>
      ))}
    </>
  )
}
