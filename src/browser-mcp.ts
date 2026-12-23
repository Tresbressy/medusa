// The shared browser as an MCP server on this PC only (127.0.0.1), so Claude Code and Codex use it as tools. Each
// agent gets its own address with a secret in it (BrowserHub.key); a request without a known secret is refused.
// Streamable HTTP without the event stream: every request is answered with one JSON body.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { BrowserHub } from './browser-hub'

export const SERVER = 'medusa-browser'
const str = { type: 'string' } as const
export const tools = [
  {
    name: 'browser_open',
    description:
      'Open a web page in the browser this run shares. Every agent sees the same page, so open it once and read it here instead of fetching it yourself. Returns the page text and its numbered links.',
    inputSchema: { type: 'object', properties: { url: { ...str, description: 'http or https address' } }, required: ['url'] },
  },
  {
    name: 'browser_read',
    description:
      'Read the page that is open in the shared browser, whoever opened it. If you already read it and it has not changed, you get a one-line answer instead of the page again.',
    inputSchema: { type: 'object', properties: { part: { type: 'number', description: 'Part of a long page, from 1' } } },
  },
  {
    name: 'browser_find',
    description: 'Look for text on the shared page and get only the lines and links that contain it. Cheaper than reading the page.',
    inputSchema: { type: 'object', properties: { text: str }, required: ['text'] },
  },
  {
    name: 'browser_click',
    description: 'Open one of the numbered links of the shared page. The other agents see the new page too.',
    inputSchema: { type: 'object', properties: { link: { type: 'number' } }, required: ['link'] },
  },
  {
    name: 'browser_back',
    description: 'Go back one page in the shared browser.',
    inputSchema: { type: 'object', properties: {} },
  },
]

type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any }
const result = (id: Rpc['id'], value: unknown) => ({ jsonrpc: '2.0', id, result: value })
const failure = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

export async function answer(hub: BrowserHub, agent: string, m: Rpc): Promise<object | undefined> {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return failure(m?.id, -32600, 'Invalid request')
  if (m.id === undefined) return // a notification: nothing to answer
  switch (m.method) {
    case 'initialize':
      return result(m.id, {
        protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: SERVER, version: '1' },
        instructions: 'One browser page shared by every agent of this Medusa run.',
      })
    case 'ping':
      return result(m.id, {})
    case 'tools/list':
      return result(m.id, { tools })
    case 'tools/call': {
      const a = m.params?.arguments ?? {}
      try {
        const text = await (() => {
          switch (m.params?.name) {
            case 'browser_open':
              return hub.open(agent, String(a.url ?? ''))
            case 'browser_read':
              return hub.read(agent, Number(a.part) || 1)
            case 'browser_find':
              return hub.find(agent, String(a.text ?? ''))
            case 'browser_click':
              return hub.click(agent, Number(a.link))
            case 'browser_back':
              return hub.back(agent)
          }
          throw Error('Unknown tool')
        })()
        return result(m.id, { content: [{ type: 'text', text }] })
      } catch (e) {
        return result(m.id, { content: [{ type: 'text', text: (e as Error).message || String(e) }], isError: true })
      }
    }
    default:
      return failure(m.id, -32601, 'Method not found')
  }
}

function body(req: IncomingMessage, limit = 65536) {
  return new Promise<string>((ok, no) => {
    let s = ''
    req.setEncoding('utf8')
    req.on('data', (c: string) => {
      s += c
      if (s.length > limit) {
        no(Error('Too large'))
        req.destroy()
      }
    })
    req.on('end', () => ok(s))
    req.on('error', no)
  })
}

// The browser's own server: the secret, not the name, is who reads, since each agent call has its own (BrowserHub.key).
export const serve = (hub: BrowserHub) => serveRpc((key) => !!hub.agent(key), (key, m) => answer(hub, key, m))

// MCP over HTTP on this PC: `known` says whether a secret is good, `reply` answers one message sent with it. Used by
// the shared browser and by the apps that connect to Medusa (connect.ts).
export async function serveRpc(known: (key: string) => boolean, reply: (key: string, m: Rpc) => Promise<object | undefined>) {
  let port = 0
  const send = (res: ServerResponse, status: number, data?: unknown) => {
    res.writeHead(status, data === undefined ? {} : { 'content-type': 'application/json' })
    res.end(data === undefined ? undefined : JSON.stringify(data))
  }
  const server = createServer(async (req, res) => {
    // Only local clients, addressed by number: a web page can't reach it through a DNS name or from its own origin.
    const key = /^\/mcp\/([\w-]{20,})$/.exec(req.url ?? '')?.[1]
    if (req.headers.host !== '127.0.0.1:' + port || req.headers.origin || !key || !known(key)) return send(res, 403)
    if (req.method === 'DELETE') return send(res, 200)
    if (req.method !== 'POST') return send(res, 405)
    let input: unknown
    try {
      input = JSON.parse(await body(req))
    } catch {
      return send(res, 400, failure(null, -32700, 'Parse error'))
    }
    const list = Array.isArray(input) ? input : [input]
    const out = (await Promise.all(list.map((m) => reply(key, m as Rpc)))).filter(Boolean)
    if (!out.length) return send(res, 202)
    send(res, 200, Array.isArray(input) ? out : out[0])
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  port = (server.address() as AddressInfo).port
  return {
    port,
    url: (key: string) => `http://127.0.0.1:${port}/mcp/${key}`,
    close: () =>
      new Promise<void>((ok) => {
        server.close(() => ok())
        server.closeAllConnections()
      }),
  }
}
