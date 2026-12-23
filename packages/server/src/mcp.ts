import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { tools, type ToolName, normalizeAllergens } from '../../contracts/src/index.js'
import { run } from './commerce.js'
import { problem } from './auth.js'

export function execute(user: string, name: string, raw: unknown) {
  if (!Object.hasOwn(tools, name)) throw problem('UNKNOWN_TOOL', 'Unknown tool.', 404)
  const tool = tools[name as ToolName]
  const args = tool.input.parse(raw)
  if ('exclude_allergens' in args && args.exclude_allergens)
    args.exclude_allergens = normalizeAllergens(args.exclude_allergens)
  const result = run(user, name, args)
  const checked = tool.output.safeParse(result)
  if (!checked.success) {
    console.error(
      'Invalid tool result',
      name,
      checked.error.issues.map((issue) => issue.path),
    )
    throw problem('INTERNAL', 'Unexpected tool result.', 500)
  }
  return checked.data
}
export function publicError(err: any) {
  if (err instanceof z.ZodError)
    return {
      code: 'INVALID_INPUT',
      message: err.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', '),
    }
  if (
    typeof err?.code === 'string' &&
    /^[A-Z_]+$/.test(err.code) &&
    !err.code.startsWith('ERR_') &&
    !err.code.startsWith('SQLITE')
  )
    return { code: err.code, message: String(err.message) }
  if (err?.type === 'entity.parse.failed') return { code: 'INVALID_JSON', message: 'Malformed JSON.' }
  console.error('Unexpected error', err?.name, err?.code)
  return { code: 'INTERNAL', message: 'Unexpected server error.' }
}
export async function rpc(req: Request, res: Response) {
  const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' })
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  const user = res.locals.user.id
  for (const [name, tool] of Object.entries(tools)) {
    server.registerTool(
      name,
      {
        description: tool.description,
        inputSchema: tool.input as z.ZodObject,
        outputSchema: tool.output as z.ZodObject,
      },
      async (args: any) => {
        try {
          const data = execute(user, name, args)
          return { structuredContent: data, content: [{ type: 'text' as const, text: JSON.stringify(data) }] }
        } catch (e) {
          return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(publicError(e)) }] }
        }
      },
    )
  }
  res.once('close', () => {
    void server.close()
  })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
}

export async function connectMcp(origin: string, token: string) {
  const client = new Client({ name: 'twiggy-genie-web', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  })
  try {
    await client.connect(transport)
  } catch (e) {
    await client.close()
    throw e
  }
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args })
    if (result.isError) {
      const first = (result.content as any[])[0]?.text
      let failure
      try {
        failure = JSON.parse(first)
      } catch {
        failure = { code: 'INVALID_INPUT', message: 'Invalid arguments for ' + name }
      }
      throw problem(failure.code, failure.message)
    }
    if (!result.structuredContent) throw problem('INVALID_OUTPUT', 'Missing MCP structured result.', 502)
    return result.structuredContent as any
  }
  return { client, call, close: () => client.close() }
}
