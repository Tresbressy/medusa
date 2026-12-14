import { expect, it } from 'vitest'
import { connect } from 'node:net'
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
