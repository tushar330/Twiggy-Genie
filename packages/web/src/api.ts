import type { Cart, Profile, ToolName, tools } from '../../contracts/src/index.js'
import type { z } from 'zod'

export interface Account {
  email: string
  profile: Profile
}
export type ToolResult<T extends ToolName> = z.infer<(typeof tools)[T]['output']>
export type Trace = {
  name: ToolName
  args: Record<string, unknown>
  result?: Record<string, any>
  error?: unknown
  ms?: number
}
export type Choice = {
  quantity?: number
  id: string
  name: string
  restaurant_id: string
  restaurant: string
  price: number
  eta: number
}
export interface Completion {
  reply: string
  kind: string
  cart: Cart
  choices?: Choice[]
}

export function problem(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

async function request(url: string, body?: unknown, method = body ? 'POST' : 'GET', signal?: AbortSignal) {
  const res = await fetch('/api/' + url, {
    method,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  if (res.status === 401 && !url.startsWith('auth/') && url !== 'me') {
    window.dispatchEvent(new Event('twiggy:expired'))
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error?.message ?? 'Could not reach Twiggy. Please try again.')
  }
  return res
}

export async function api<T>(url: string, body?: unknown, method?: string): Promise<T> {
  const response = await request(url, body, method)
  return response.status === 204 ? (undefined as T) : response.json()
}

export function tool<T extends ToolName>(name: T, args: z.input<(typeof tools)[T]['input']>) {
  return api<ToolResult<T>>('tools/' + name, args)
}

// Fetch supports POST with an SSE response. Keep trailing partial UTF-8 frames.
export async function chat(
  message: string,
  append: (text: string) => void,
  trace: (event: Trace) => void,
  signal: AbortSignal,
): Promise<Completion> {
  const response = await request('chat', { message }, 'POST', signal)
  if (!response.body) throw new Error('No reply received.')
  const stream = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const part = await stream.read()
      buffer += part.value ?? ''
      const events = buffer.split(/\r?\n\r?\n/)
      buffer = events.pop()!
      for (const frame of events) {
        const kind = frame.match(/^event:\s*(\w+)/m)?.[1]
        const payload = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5))
          .join('\n')
        if (!payload) continue
        const data = JSON.parse(payload)
        if (kind === 'tool') trace(data)
        if (kind === 'delta') append(data.text)
        if (kind === 'error') throw new Error(data.message)
        if (kind === 'done') return data
      }
      if (part.done)
        throw new Error('The reply was interrupted. Check your cart and orders before trying again.')
    }
  } finally {
    await stream.cancel().catch(() => {})
  }
}

export const money = (value: number) => '₹' + value.toLocaleString('en-IN')
export const dietName = {
  veg: 'Vegetarian',
  nonveg: 'Non-vegetarian',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
}
export const allergenName = (value: string) => value.replaceAll('_', ' ')
