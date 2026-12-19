import { afterEach, expect, it, vi } from 'vitest'
import { Remote, deviceLife, type Device } from '../src/remote'
import { phoneLine } from '../src/remote-settings'

const TOKEN = 'm'.repeat(48)
const state = () => ({ root: '', profiles: [], probes: {}, settings: {}, runs: [], events: [], scores: {} }) as any
async function serve() {
  const saved: Device[][] = []
  const r = new Remote(state, async () => undefined, TOKEN)
  r.onDevices = (d) => saved.push(structuredClone(d))
  await r.start(0)
  const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
  const get = (token: string) => fetch(base + '/api/state', { headers: { authorization: 'Bearer ' + token } })
  const pairPhone = async () => {
    const { code } = r.issuePair()
    const res = await fetch(base + '/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
    return (await res.json()).token as string
  }
  return { r, base, get, pairPhone, saved }
}
afterEach(() => vi.useRealTimers())

it('each paired phone gets its own token, kept only as a hash, and both work beside the manual token', async () => {
  const { r, get, pairPhone, saved } = await serve()
  try {
    const a = await pairPhone()
    const b = await pairPhone()
    expect(a).not.toBe(b)
    expect(r.devices).toHaveLength(2)
    expect(JSON.stringify(saved)).not.toContain(a) // the saved list can't be used to sign in
    for (const t of [a, b, TOKEN]) expect((await get(t)).status).toBe(200)
    expect((await get('x'.repeat(48))).status).toBe(401)
    expect(r.devices.every((d) => d.used)).toBe(true) // last use is recorded
  } finally {
    r.stop()
  }
})

it('signing out one phone stops its token and closes its open stream, and leaves the other phone paired', async () => {
  const { r, base, get, pairPhone } = await serve()
  try {
    const a = await pairPhone()
    const b = await pairPhone()
    const stream = await fetch(base + '/api/events?token=' + a)
    expect(stream.status).toBe(200)
    const reader = stream.body!.getReader()
    await reader.read() // the first snapshot
    const [gone] = r.devices
    expect(r.revoke(gone.id)).toBe(true)
    // A destroyed socket ends or errors the stream; either way it must stop within a second.
    const ended = (async () => {
      try {
        while (!(await reader.read()).done);
      } catch {}
      return 'closed'
    })()
    expect(await Promise.race([ended, new Promise((ok) => setTimeout(() => ok('still open'), 1000))])).toBe('closed')
    expect((await get(a)).status).toBe(401)
    expect((await get(b)).status).toBe(200)
    expect(r.revoke(gone.id)).toBe(false)
  } finally {
    r.stop()
  }
})

it('a paired phone stops working 30 days after pairing', async () => {
  const { r, get, pairPhone } = await serve()
  try {
    const a = await pairPhone()
    const d = r.devices[0]
    expect(d.expires - d.created).toBe(deviceLife)
    expect(deviceLife).toBe(30 * 24 * 3600 * 1000)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(d.expires - 1000)
    expect((await get(a)).status).toBe(200)
    vi.setSystemTime(d.expires)
    const res = await get(a)
    expect(res.status).toBe(401)
    expect((await res.json()).error).toMatch(/pair this phone again/i)
    expect((await get(TOKEN)).status).toBe(200) // the manual token is not on the 30-day clock
  } finally {
    r.stop()
  }
})

it('settings say when a phone paired, was last used and stops working', () => {
  const at = Date.UTC(2026, 11, 18, 12)
  const line = phoneLine({ id: '1', created: at, expires: at + deviceLife })
  expect(line).toMatch(/^Paired .+, not used yet\. Works until .+\.$/)
  expect(phoneLine({ id: '1', created: at, expires: at + deviceLife, used: at })).toContain('last used')
})
