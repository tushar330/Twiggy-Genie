import 'dotenv/config'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const base = new URL(process.env.TWIGGY_URL || 'http://127.0.0.1:3000')
if (base.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
  throw Error('Use HTTPS for remote MCP calls.')
const response = await fetch(new URL('/api/eval/token', base), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ diet: 'veg', city: 'Bengaluru', budget: 500, allergens: ['peanut'] }),
  redirect: 'error',
})
if (!response.ok) throw Error('Token request failed with HTTP ' + response.status)
const { token } = await response.json()
const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' })
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', base), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  )
  console.log(
    'Available tools:',
    (await client.listTools()).tools.map((t) => t.name),
  )
  const result = await client.callTool({
    name: 'search_restaurants',
    arguments: { veg: true, max_price: 300, min_spice: 4, max_eta: 30, limit: 1 },
  })
  if (result.isError || !result.structuredContent) throw Error('Search failed')
  console.log(result.structuredContent)
} finally {
  await client.close()
}
