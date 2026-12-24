import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  CircleCheck,
  CircleX,
  Clock3,
  Languages,
  Mic,
  MicOff,
  MoonStar,
  Sparkles,
  Square,
  Volume2,
  Wallet,
} from 'lucide-react'
import type { Cart, Order } from '../../contracts/src/index.js'
import { mealTime } from '../../contracts/src/meal.js'
import { Receipt } from './Commerce'
import { type Trace, type Choice, money } from './api'

type Recognizer = {
  start(): void
  abort(): void
  lang: string
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onerror: (e: { error: string }) => void
  onend: () => void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognizer
  webkitSpeechRecognition?: new () => Recognizer
}
const speechWindow = window as SpeechWindow
const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition

export function Composer({ send, busy }: { send: (message: string) => void; busy: boolean }) {
  const [input, setInput] = useState('')
  const [listening, setListening] = useState(false)
  const [hint, setHint] = useState('')
  const recognition = useRef<Recognizer | null>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  useEffect(
    () => () => {
      recognition.current?.abort()
      window.speechSynthesis?.cancel()
    },
    [],
  )
  useEffect(() => {
    const box = textarea.current!
    box.style.height = 'auto'
    box.style.height = Math.min(128, box.scrollHeight) + 'px'
  }, [input])
  function record() {
    if (!Recognition) return
    if (listening) {
      const active = recognition.current
      recognition.current = null
      setListening(false)
      active?.abort()
      return
    }
    try {
      const mic = new Recognition()
      recognition.current = mic
      mic.lang = 'en-IN'
      mic.onend = () => {
        if (recognition.current === mic) {
          recognition.current = null
          setListening(false)
        }
      }
      mic.onerror = (e) => {
        if (recognition.current !== mic) return
        recognition.current = null
        if (e.error !== 'aborted') setHint('Voice unavailable. Check microphone permissions or type below.')
        setListening(false)
      }
      mic.onresult = (event) => {
        if (recognition.current !== mic) return
        const transcript = event.results[0]?.[0]?.transcript ?? ''
        setInput((current) => (current + ' ' + transcript).trim().slice(0, 1000))
        setHint('Review your words, then press send.')
        textarea.current?.focus()
      }
      setHint('')
      setListening(true)
      mic.start()
    } catch {
      recognition.current = null
      setListening(false)
      setHint('Voice unavailable. Type your request instead.')
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!input.trim() || busy || listening) return
    send(input.trim())
    setInput('')
    setHint('')
    textarea.current?.focus()
  }
  return (
    <div className="composer">
      <form onSubmit={submit}>
        <textarea
          ref={textarea}
          rows={1}
          aria-label="Message Genie"
          placeholder={listening ? 'Listening…' : 'Ask Genie…'}
          maxLength={1000}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e)
          }}
        />
        {Recognition && (
          <button
            type="button"
            disabled={busy}
            className={'icon ' + (listening ? 'listening' : '')}
            title={listening ? 'Stop listening' : 'Dictate your order'}
            aria-label={listening ? 'Stop listening' : 'Dictate your order'}
            onClick={record}
          >
            {listening ? <MicOff /> : <Mic />}
          </button>
        )}
        <button className="send" disabled={!input.trim() || busy || listening} aria-label="Send">
          <ArrowUp />
        </button>
      </form>
      <small role="status">
        {listening
          ? 'Listening. Your browser may process speech online.'
          : hint || 'English or Hinglish · You confirm before checkout.'}
      </small>
    </div>
  )
}

export type Turn = {
  message: string
  text: string
  traces: Trace[]
  kind?: string
  cart?: Cart
  choices?: Choice[]
  elapsed?: number
}

function read(text: string, onDone: () => void) {
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = 'en-IN'
  utterance.onend = utterance.onerror = onDone
  window.speechSynthesis.speak(utterance)
}

export function Exchange({
  turn,
  canConfirm,
  send,
  address,
  menu,
  current,
  busy,
}: {
  turn: Turn
  canConfirm: boolean
  send: (message: string) => void
  address: string
  menu: (id: string) => void
  current: boolean
  busy: boolean
}) {
  const [playing, setPlaying] = useState(false)
  const { message, text, traces, kind, cart } = turn
  const choices = kind === 'suggest' ? turn.choices : undefined
  const lines = text.split('\n')
  // Replace the numbered list with the matching interactive selections.
  const content =
    choices?.length && lines.length === choices.length + 2 ? [lines[0], lines.at(-1)].join(' · ') : text
  return (
    <article className="exchange">
      <p className="me">{message}</p>
      <div className="who">
        <img src="/genie.svg" alt="" />
        Genie
      </div>
      {traces.length > 0 && (
        <details className="trace">
          <summary>
            {traces.length} tool {traces.length === 1 ? 'call' : 'calls'}
            {turn.elapsed !== undefined && ' · ' + (turn.elapsed / 1000).toFixed(1) + 's total'}{' '}
            <ChevronDown size={14} />
          </summary>
          {traces.map((event, i) => (
            <details key={i}>
              <summary>
                {event.error ? <CircleX size={14} /> : <CircleCheck size={14} />}
                {event.name}
                {typeof event.ms === 'number' && ' · ' + event.ms + ' ms'}
              </summary>
              <pre>
                {JSON.stringify(
                  event,
                  (key, val) =>
                    /token|challenge|confirmation_id|address|password/i.test(key) ? undefined : val,
                  2,
                )}
              </pre>
            </details>
          ))}
        </details>
      )}
      {text ? <p className="reply">{content}</p> : <span className="thinking">Finding the right bite…</span>}
      {choices?.map((choice, i) => (
        <div key={choice.id} className="dish pick">
          <div className="grow">
            <strong>
              {i + 1}. {(choice.quantity ?? 1) > 1 ? choice.quantity + ' × ' : ''}
              {choice.name}
            </strong>
            <small>
              <button onClick={() => menu(choice.restaurant_id)}>{choice.restaurant}</button> ·{' '}
              {money(choice.price * (choice.quantity ?? 1))} · {choice.eta} min
            </small>
          </div>
          {current && (
            <button
              className="outline"
              aria-label={'Add ' + choice.name}
              disabled={busy}
              onClick={() => send('Add the ' + ['first', 'second', 'third'][i] + ' option')}
            >
              Add +
            </button>
          )}
        </div>
      ))}
      {cart && ['preview', 'reconfirm'].includes(kind ?? '') && <Receipt cart={cart} address={address} />}
      {canConfirm && (
        <div className="actions">
          <button className="primary" disabled={busy} onClick={() => send('yes')}>
            {kind === 'reconfirm' ? 'Confirm again' : 'Yes, place order'}
          </button>
          <button className="outline" disabled={busy} onClick={() => send('no')}>
            No thanks
          </button>
        </div>
      )}
      {kind && text && 'speechSynthesis' in window && (
        <button
          className="speak"
          aria-label={playing ? 'Stop reading' : 'Read reply aloud'}
          onClick={() => {
            if (playing) {
              window.speechSynthesis.cancel()
              setPlaying(false)
            } else {
              setPlaying(true)
              read(text, () => setPlaying(false))
            }
          }}
        >
          {playing ? <Square size={15} /> : <Volume2 size={16} />} {playing ? 'Stop' : 'Listen'}
        </button>
      )}
    </article>
  )
}

export function Welcome({
  orders,
  busy,
  send,
  budget,
}: {
  orders: Order[]
  busy: boolean
  send: (message: string) => void
  budget: number
}) {
  const [windowName, setWindowName] = useState(mealTime)
  useEffect(() => {
    const timer = window.setInterval(() => setWindowName(mealTime()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const [meal, prompt] = {
    'late-night snack': ['Late-night bite', 'Suggest a light late-night snack'],
    breakfast: ['Breakfast ideas', 'Suggest a South Indian breakfast'],
    lunch: ['Lunch ideas', 'Suggest a light lunch'],
    snack: ['Tea time', 'Suggest a street food snack'],
    dinner: ['Dinner ideas', 'Suggest a filling dinner'],
  }[windowName]
  const usual = orders.find((o) => o.status !== 'CANCELLED')
  const suggestions = [
    { Icon: MoonStar, title: meal, prompt },
    {
      Icon: Languages,
      title: 'Try Hinglish',
      prompt: 'bhai kuch spicy veg bhej do 300 ke andar, no peanuts',
    },
    {
      Icon: Wallet,
      title: 'Under ' + money(Math.min(300, budget)),
      prompt: 'Suggest a meal under ' + money(Math.min(300, budget)),
    },
    usual
      ? { Icon: Sparkles, title: 'My usual', prompt: 'Order my usual' }
      : { Icon: Clock3, title: 'Quick delivery', prompt: 'Show me food that arrives in 30 minutes' },
  ]
  return (
    <div className="welcome">
      <div className="magic">
        <img src="/genie.svg" alt="" />
        <Sparkles />
      </div>
      <h1>
        What are you
        <br />
        <em>craving?</em>
      </h1>
      <p>Tell me what sounds good, or try one of these.</p>
      <div className="suggestions">
        {suggestions.map(({ Icon, title, prompt }) => (
          <button key={title} disabled={busy} onClick={() => send(prompt)}>
            <Icon size={19} />
            {title}
            <ArrowUpRight size={16} />
          </button>
        ))}
      </div>
    </div>
  )
}
