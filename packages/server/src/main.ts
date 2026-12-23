import 'dotenv/config'
import { start } from './app.js'
const server = await start(undefined, process.env.HOST || '127.0.0.1')
console.log('Twiggy Genie listening at ' + server.origin + ' (MCP at /mcp)')
for (const sig of ['SIGINT', 'SIGTERM'])
  process.once(sig, async () => {
    await server.close()
    process.exit(0)
  })
