// The command every connected app starts: MCP on stdin and stdout for the app, plain requests to Medusa on
// 127.0.0.1 behind it. It answers the questions that need no Medusa itself, so an app starts at once and keeps its
// tools while Medusa is closed. The one argument is the file that holds this app's port and key; it is read again for
// every call, so Medusa can restart, or be switched off, under a running app.
import { createInterface } from 'node:readline'
import { INSTRUCTIONS, NAME, readKey, tools } from './connect-tools'

const file = process.argv[2] ?? ''
// Started by an agent that Medusa itself runs: no tools, so a worker can't start runs of its own.
const inside = !!process.env.MEDUSA_WORKER
const write = (m: object) => process.stdout.write(JSON.stringify(m) + '\n')
async function send(m: object) {
  const at = readKey(file)
  if (!at) return
  const res = await fetch(`http://127.0.0.1:${at.port}/mcp/${at.key}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(m),
  }).catch(() => undefined)
  if (res?.ok) return (await res.json().catch(() => undefined)) as object | undefined
}
async function answer(m: any) {
  if (!m || typeof m !== 'object' || typeof m.method !== 'string' || m.id === undefined) return
  const ok = (result: object) => write({ jsonrpc: '2.0', id: m.id, result })
  switch (m.method) {
    case 'initialize':
      ok({
        protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: NAME, version: '1' },
        instructions: INSTRUCTIONS,
      })
      return void hello()
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: inside ? [] : tools })
    case 'tools/call': {
      const got = inside ? undefined : await send(m)
      if (got) return write(got)
      return ok({
        content: [{ type: 'text', text: 'Medusa is not reachable. Ask the person to open Medusa and turn on Desktop, Connections.' }],
        isError: true,
      })
    }
  }
  write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } })
}
// Tells Medusa that this app is open, for its list of connected apps.
const hello = () => (inside ? undefined : send({ jsonrpc: '2.0', id: 0, method: 'ping' }))
const beat = setInterval(hello, 20_000)
createInterface({ input: process.stdin })
  .on('line', (line) => {
    let m: any
    try {
      m = JSON.parse(line)
    } catch {
      return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    }
    for (const one of Array.isArray(m) ? m : [m]) void answer(one)
  })
  .on('close', () => {
    clearInterval(beat)
    process.exitCode = 0
  })
