import '@fontsource-variable/dm-sans'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/fraunces/wght-italic.css'
import './style.css'
import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, History, MapPin, ShoppingBag, Store, Truck, X } from 'lucide-react'
import type { Cart, CartItem, Dish, Order } from '../../contracts/src/index.js'
import { api, chat, money, problem, tool, type Account } from './api'
import { Auth, ProfileEditor } from './Account'
import { Brand } from './Art'
import { Composer, Exchange, Welcome, type Turn } from './Chat'
import { Browse, CartPanel, MenuView, Orders, Receipt, status, type Preview } from './Commerce'

const titles = {
  profile: 'Your profile',
  browse: 'Browse restaurants',
  menu: 'Menu',
  checkout: 'Review order',
  orders: 'Your orders',
  cart: 'Your cart',
  switch: 'Switch restaurant?',
}
type Sheet = keyof typeof titles

function Dashboard({ user, onAccount }: { user: Account; onAccount: (account: Account | null) => void }) {
  const { profile } = user
  const [sheet, setSheet] = useState<Sheet>()
  const [cart, setCart] = useState<Cart>()
  const [orders, setOrders] = useState<Order[]>([])
  const [live, setLive] = useState(false)
  const [menuId, setMenuId] = useState('')
  const [replacement, setReplacement] = useState<Dish>()
  const [preview, setPreview] = useState<Preview>()
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const pending = useRef<AbortController | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const lock = useRef(false)
  const active = orders.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status))

  function toast(text: string) {
    setNotice(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotice(''), 2800)
  }
  function open(value?: Sheet) {
    setError('')
    setSheet(value)
    if (value !== 'checkout') setPreview(undefined)
  }
  function menu(id: string) {
    setMenuId(id)
    open('menu')
  }
  function update(order: Order) {
    setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)])
  }
  async function refresh() {
    const fresh = await tool('view_cart', {})
    setCart((prev) => (!prev || prev.version <= fresh.version ? fresh : prev))
  }
  useEffect(() => {
    refresh().catch((err) => setError(problem(err)))
    const sync = () => {
      if (!lock.current) refresh().catch((err) => setError(problem(err)))
    }
    window.addEventListener('focus', sync)
    const stream = new EventSource('/api/events')
    stream.addEventListener('orders', (e) => {
      setLive(true)
      setOrders(JSON.parse(e.data).orders)
    })
    stream.onerror = () => setLive(false)
    return () => {
      stream.close()
      window.removeEventListener('focus', sync)
      pending.current?.abort()
      window.clearTimeout(timer.current)
    }
  }, [])
  useEffect(() => {
    if (live) return
    let current = true
    const poll = () =>
      api<{ orders: Order[] }>('orders')
        .then((data) => {
          if (current) setOrders(data.orders)
        })
        .catch(() => {})
    poll()
    const id = window.setInterval(poll, 10000)
    return () => {
      current = false
      window.clearInterval(id)
    }
  }, [live])
  useEffect(() => {
    if (sheet) {
      if (!dialog.current?.open) dialog.current?.showModal()
      dialog.current?.scrollTo(0, 0)
    } else {
      dialog.current?.close()
    }
  }, [sheet])
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [turns])

  async function mutate(fn: () => Promise<void>) {
    if (lock.current) return
    setError('')
    setBusy(true)
    lock.current = true
    try {
      await fn()
    } catch (err) {
      setError(problem(err))
      await refresh().catch(() => {})
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  function add(dish: Dish) {
    if (cart?.restaurant_id && cart.restaurant_id !== dish.restaurant_id) {
      setReplacement(dish)
      open('switch')
      return
    }
    mutate(async () => {
      setCart(await tool('add_to_cart', { dish_id: dish.id }))
      toast(dish.name + ' added to cart')
    })
  }
  function change(item: CartItem, quantity: number) {
    mutate(async () =>
      setCart(
        await tool('add_to_cart', { dish_id: item.dish_id, quantity, action: quantity ? 'set' : 'remove' }),
      ),
    )
  }
  function checkout() {
    mutate(async () => {
      const result = await tool('preview_order', {})
      // Manual preview supersedes any outstanding chat approval.
      setTurns((prev) =>
        prev.map((t) => (['preview', 'reconfirm'].includes(t.kind ?? '') ? { ...t, kind: 'reviewed' } : t)),
      )
      setPreview(result)
      setCart(result.cart)
      open('checkout')
    })
  }
  function place() {
    if (!preview) return
    mutate(async () => {
      const result = await tool('place_order', {
        confirmation_id: preview.confirmation_id,
        second_challenge: preview.second_challenge,
      })
      if (result.second_challenge) {
        setPreview({ ...preview, second_challenge: result.second_challenge })
      } else if (result.order) {
        update(result.order)
        open('orders')
        await refresh()
      }
    })
  }
  function send(message: string) {
    if (lock.current) return
    mutate(async () => {
      const controller = new AbortController()
      pending.current = controller
      const start = performance.now()
      setTurns((prev) => [...prev, { message, text: '', traces: [] }])
      const edit = (change: (last: Turn) => Turn) =>
        setTurns((prev) => [...prev.slice(0, -1), change(prev.at(-1)!)])
      try {
        const done = await chat(
          message,
          (chunk) => edit((t) => ({ ...t, text: t.text + chunk })),
          (event) => edit((t) => ({ ...t, traces: [...t.traces, event] })),
          controller.signal,
        )
        edit((t) => ({
          ...t,
          kind: done.kind,
          choices: done.choices,
          text: done.reply || t.text,
          cart: done.cart,
          elapsed: performance.now() - start,
        }))
        if (done.cart) setCart(done.cart)
        else await refresh()
      } catch (err) {
        edit((t) => ({ ...t, text: problem(err), kind: 'error' }))
        await refresh().catch(() => {})
      } finally {
        pending.current = null
      }
    })
  }

  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0
  const cartContents = cart && (
    <CartPanel
      cart={cart}
      profile={profile}
      busy={busy}
      change={change}
      checkout={checkout}
      browse={() => open('browse')}
      edit={() => open('profile')}
    />
  )
  const feedback = (
    <>
      {error && (
        <div role="alert">
          {error}
          <button className="icon" aria-label="Dismiss error" onClick={() => setError('')}>
            <X />
          </button>
        </div>
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </>
  )
  return (
    <div className="app">
      <header>
        <div className="bar">
          <Brand />
          <button disabled={busy} className="location" onClick={() => open('profile')}>
            <MapPin size={17} />
            {profile.city}
            <ChevronDown size={15} />
          </button>
          <div className="grow" />
          <button className="nav" aria-label="Browse" onClick={() => open('browse')}>
            <Store size={19} />
            <span>Browse</span>
          </button>
          <button className="nav" aria-label="Orders" onClick={() => open('orders')}>
            <History size={19} />
            <span>Orders</span>
          </button>
          <button
            className="avatar"
            disabled={busy}
            aria-label="Your profile"
            onClick={() => open('profile')}
          >
            {user.email.slice(0, 1).toUpperCase()}
          </button>
        </div>
      </header>
      <div className="workspace">
        <main className="conversation">
          {active && (
            <button className="tracking" onClick={() => open('orders')}>
              <Truck size={19} />
              <span>
                {active.restaurant_name} · {status(active)}
              </span>
              <small>{live ? 'Live' : 'Updating'}</small>
            </button>
          )}
          <div className="thread">
            {turns.length === 0 && (
              <Welcome orders={orders} send={send} busy={busy} budget={profile.budget} />
            )}
            {turns.map((turn, i) => (
              <Exchange
                key={i}
                turn={turn}
                send={send}
                busy={busy}
                menu={menu}
                current={i === turns.length - 1}
                canConfirm={
                  i === turns.length - 1 &&
                  ['preview', 'reconfirm'].includes(turn.kind ?? '') &&
                  !!turn.cart &&
                  cart?.version === turn.cart.version
                }
                address={profile.address}
              />
            ))}
            <div ref={bottom} />
          </div>
          {!sheet && feedback}
          <Composer send={send} busy={busy} />
          <button className="mobile-cart" onClick={() => open('cart')}>
            <ShoppingBag size={17} /> Your cart ({count})<strong>{money(cart?.total ?? 0)}</strong>
          </button>
        </main>
        <aside>{cartContents ?? <p>Loading cart…</p>}</aside>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="sheet-heading"
        onCancel={(e) => {
          e.preventDefault()
          open()
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) open()
        }}
      >
        {sheet && (
          <div className="sheet">
            <div className="sheet-heading">
              <h2 id="sheet-heading">{titles[sheet]}</h2>
              <button aria-label="Close" className="icon" onClick={() => open()}>
                <X />
              </button>
            </div>
            {feedback}
            {sheet === 'profile' && (
              <ProfileEditor
                user={user}
                hasCart={!!count}
                signOut={async () => {
                  await api('auth/logout', {})
                  onAccount(null)
                }}
                onSave={onAccount}
              />
            )}
            {sheet === 'cart' && cartContents}
            {sheet === 'browse' && <Browse onMenu={menu} />}
            {sheet === 'menu' && <MenuView id={menuId} add={add} busy={busy} onBack={() => open('browse')} />}
            {sheet === 'switch' && replacement && (
              <>
                <p>
                  Adding {replacement.name} requires clearing the cart from {cart?.restaurant_name}.
                </p>
                <div className="actions">
                  <button className="outline" onClick={() => open('menu')}>
                    Keep cart
                  </button>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      mutate(async () => {
                        setCart(
                          await tool('add_to_cart', {
                            action: 'switch',
                            expected_version: cart?.version,
                            quantity: 1,
                            dish_id: replacement.id,
                          }),
                        )
                        open('cart')
                      })
                    }
                  >
                    Clear and switch
                  </button>
                </div>
              </>
            )}
            {sheet === 'checkout' && preview && (
              <>
                <Receipt cart={preview.cart} address={preview.address} />
                {preview.requires_reconfirmation && (
                  <p className="notice">
                    {preview.second_challenge
                      ? 'Confirm again to place this high-value order.'
                      : 'Orders over ₹2,000 need two separate confirmations.'}
                  </p>
                )}
                <div className="actions" key={preview.second_challenge ? 'second' : 'first'}>
                  <button className="outline" disabled={busy} onClick={() => open()}>
                    Go back
                  </button>
                  <button className="primary" disabled={busy} onClick={place}>
                    {preview.second_challenge
                      ? 'Confirm again'
                      : preview.requires_reconfirmation
                        ? 'Continue'
                        : 'Place order'}{' '}
                    · {money(preview.cart.total)}
                  </button>
                </div>
              </>
            )}
            {sheet === 'orders' && <Orders orders={orders} busy={busy} mutate={mutate} update={update} />}
          </div>
        )}
      </dialog>
    </div>
  )
}

function App() {
  const [user, setUser] = useState<Account | null>()
  const [version, setVersion] = useState(0)
  useEffect(() => {
    api<Account>('me')
      .then(setUser)
      .catch(() => setUser(null))
    const expired = () => setUser(null)
    window.addEventListener('twiggy:expired', expired)
    return () => window.removeEventListener('twiggy:expired', expired)
  }, [])
  if (user === undefined)
    return (
      <main className="loading">
        <Brand />
      </main>
    )
  return user ? (
    <Dashboard
      user={user}
      key={version}
      onAccount={(account) => {
        setUser(account)
        setVersion((v) => v + 1)
      }}
    />
  ) : (
    <Auth onLogin={setUser} />
  )
}
createRoot(document.getElementById('root')!).render(<App />)
