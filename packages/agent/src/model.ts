import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

const actions = [
  'order',
  'browse',
  'clarify',
  'view_cart',
  'preview_order',
  'track_order',
  'usual',
  'edit',
] as const
const plan = z.object({ action: z.enum(actions), query: z.string().max(100) }).strict()
export type Plan = z.infer<typeof plan>
const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'query'],
  properties: { action: { type: 'string', enum: actions }, query: { type: 'string' } },
}
const instructions = `Interpret one Indian food delivery message, English or Hinglish. Select an action and short English dish or cuisine search query. Use order for a meal request or named dish, browse for suggestions or lists, edit for changes, usual for a reorder, clarify if unclear. Exclude quantities, budget, timings, dietary and spice preferences from query. Use "" for generic requests. No invented dishes. Return JSON only.`

export function newUsage() {
  const provider = process.env.LLM_PROVIDER || (process.env.GROQ_API_KEY?.trim() ? 'groq' : 'ollama')
  const model =
    provider === 'groq'
      ? process.env.GROQ_MODEL || 'openai/gpt-oss-120b'
      : provider === 'ollama'
        ? process.env.OLLAMA_MODEL || 'gemma4:e2b'
        : 'rules'
  return { provider, model, inputTokens: 0, outputTokens: 0, calls: 0, retries: 0 }
}

let nextSlot = 0
async function throttle() {
  // Pace across concurrent chat sessions in this single-instance deployment.
  const now = Date.now()
  const slot = Math.max(nextSlot, now)
  nextSlot = slot + 6100
  if (slot > now) await delay(slot - now)
}

export async function interpret(
  message: string,
  usage: ReturnType<typeof newUsage>,
): Promise<Plan | undefined> {
  if (usage.provider === 'rules') return
  const groq = usage.provider === 'groq'
  if (!groq && usage.provider !== 'ollama') throw new Error('Unknown model provider.')
  if (groq && !process.env.GROQ_API_KEY?.trim()) throw new Error('Missing Groq key.')
  const url = groq
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '') + '/api/chat'
  const messages = [
    { role: 'system', content: instructions },
    { role: 'user', content: message },
  ]
  const body = JSON.stringify({
    model: usage.model,
    messages,
    stream: false,
    ...(groq
      ? {
          temperature: 0,
          max_completion_tokens: 512,
          reasoning_effort: 'low',
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'food_request', strict: true, schema },
          },
        }
      : {
          format: schema,
          think: false,
          keep_alive: '15m',
          options: { num_ctx: 2048, num_predict: 80, temperature: 0 },
        }),
  })
  for (let attempt = 0; attempt < 2; attempt++) {
    if (groq) await throttle()
    usage.calls++
    const response = await fetch(url, {
      method: 'POST',
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(groq ? 30000 : 180000),
      headers: {
        'Content-Type': 'application/json',
        ...(groq ? { Authorization: 'Bearer ' + process.env.GROQ_API_KEY } : {}),
      },
    })
    if (!response.ok) {
      const wait = Number(response.headers.get('retry-after') || 1)
      if (attempt === 0 && (response.status === 429 || response.status >= 500) && wait >= 0 && wait <= 12) {
        usage.retries++
        await delay(wait * 1000)
        continue
      }
      throw new Error('Model request failed: ' + response.status)
    }
    const data = await response.json()
    usage.inputTokens += Number(groq ? (data.usage?.prompt_tokens ?? 0) : (data.prompt_eval_count ?? 0))
    usage.outputTokens += Number(groq ? (data.usage?.completion_tokens ?? 0) : (data.eval_count ?? 0))
    const content = groq ? data.choices?.[0]?.message?.content : data.message?.content
    return plan.parse(JSON.parse(content))
  }
  throw new Error('Model request failed.')
}
