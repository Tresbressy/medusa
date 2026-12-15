import { expect, it } from 'vitest'
import { connect } from 'node:net'
import { Agent, request } from 'node:http'
import { Remote } from '../src/remote'
import { defaults, type State } from '../src/types'

const TOKEN = 'secret-token-123'
const state = (): State => ({
  root: 'C:/repo',
  profiles: [],
  probes: {},
  settings: { ...defaults([]), enabled: [] },
  runs: [],
  events: [],
  scores: {},
  history: [],
  refreshing: false,
})
async function serve(act = async (_op: string, _data: any) => {}) {
  const r = new Remote(state, act, TOKEN)
  await r.start(0)
  return { r, port: (r.server!.address() as { port: number }).port }
}
// Sends raw bytes and resolves with the status line, or 'closed' if the server hung up without one.
const raw = (port: number, text: string) =>
  new Promise<string>((ok) => {
    const c = connect(port, '127.0.0.1', () => c.write(text))
    let got = ''
    c.on('data', (d) => (got += d))
    c.on('close', () => ok(got.split('\r\n')[0] || 'closed'))
    c.on('error', () => ok('closed'))
    setTimeout(() => c.destroy(), 1500)
  })

it('Q1: a request target that is not a valid URL gets 400 instead of throwing in the main process', async () => {
  const { r, port } = await serve()
  const crashes: unknown[] = []
  const onCrash = (e: unknown) => crashes.push(e)
  process.on('uncaughtException', onCrash)
  try {
    for (const target of ['http://[/', '//[/api/state'])
      expect(await raw(port, `GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)).toMatch(/^HTTP\/1\.1 400/)
    expect(crashes).toEqual([])
  } finally {
    process.off('uncaughtException', onCrash)
    r.stop()
  }
})

it('Q2: turning the remote off (or a new token) also cuts phones that hold a keep-alive connection', async () => {
  const acted: string[] = []
  const { r, port } = await serve(async (op) => {
    acted.push(op)
    await new Promise((ok) => setTimeout(ok, 200))
  })
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  const post = (op: string) =>
    new Promise<number>((ok) => {
      const req = request(
        { agent, port, host: '127.0.0.1', method: 'POST', path: '/api/action', headers: { authorization: 'Bearer ' + TOKEN } },
        (res) => {
          res.resume()
          res.on('end', () => ok(res.statusCode!))
        },
      )
      req.on('error', () => ok(0))
      req.end(JSON.stringify({ op }))
    })
  try {
    // The remote is switched off while the phone's request is in flight.
    const first = post('pause')
    await new Promise((ok) => setTimeout(ok, 50))
    r.stop()
    expect(await first).toBe(200)
    expect(await post('cancel')).not.toBe(200)
    expect(acted).toEqual(['pause'])
  } finally {
    agent.destroy()
    r.stop()
  }
})

it('Q3: the token is only accepted in the URL for the events stream, as API.md says', async () => {
  const { r, port } = await serve()
  const base = 'http://127.0.0.1:' + port
  try {
    expect((await fetch(base + '/api/state?token=' + TOKEN)).status).toBe(401)
    const action = await fetch(base + '/api/action?token=' + TOKEN, { method: 'POST', body: '{"op":"refresh"}' })
    expect(action.status).toBe(401)
    const events = await fetch(base + '/api/events?token=' + TOKEN)
    expect(events.status).toBe(200)
    await events.body?.cancel()
  } finally {
    r.stop()
  }
})
