import { expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Remote } from '../src/remote'
import { saveAttachments } from '../src/attach'
import { Store } from '../src/store'
import { defaults, type State } from '../src/types'

const TOKEN = 'secret-token-123'
const state = (): State => ({
  profiles: [],
  runs: [],
  root: 'C:/repo',
  settings: defaults([]),
  scores: {},
  probes: {},
  refreshing: false,
  events: [],
  history: [],
})
async function serve() {
  const acted: unknown[] = []
  const r = new Remote(state, async (_op, data) => void acted.push(data), TOKEN)
  await r.start(0)
  const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
  const auth = { authorization: 'Bearer ' + TOKEN }
  return { r, base, auth, acted }
}

it('an action body that is not a JSON object is refused plainly, and never reaches the engine', async () => {
  const { r, base, auth, acted } = await serve()
  try {
    for (const body of ['null', '[]', '"pause"', '42', '{"op":7}', 'not json']) {
      const res = await fetch(base + '/api/action', { method: 'POST', headers: auth, body })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/^(Unknown action|Unreadable request)$/)
    }
    expect(acted).toEqual([])
  } finally {
    r.stop()
  }
})

it('an oversized action is answered 413 before its body is read', async () => {
  const { r, base, auth } = await serve()
  try {
    // A raw request: fetch will not send a content-length that differs from its body.
    const { request } = await import('node:http')
    const status = await new Promise<number>((ok, fail) => {
      const req = request(base + '/api/action', { method: 'POST', headers: { ...auth, 'content-length': String(41e6) } }, (res) => ok(res.statusCode!))
      req.on('error', fail)
      req.write('{')
    })
    expect(status).toBe(413)
  } finally {
    r.stop()
  }
})

it('open streams and long-polls are capped, so a misbehaving phone cannot pile them up', async () => {
  const { r, base, auth } = await serve()
  const { get } = await import('node:http')
  const held: { destroy(): void }[] = []
  try {
    const open = () =>
      new Promise<number>((ok) => {
        const req = get(base + '/api/events?token=' + TOKEN, (res) => ok(res.statusCode!))
        held.push(req)
      })
    const codes = []
    for (let i = 0; i < 17; i++) codes.push(await open())
    expect(codes.slice(0, 16).every((c) => c === 200)).toBe(true)
    expect(codes[16]).toBe(503)
    // A plain request still gets through.
    expect((await fetch(base + '/api/state', { headers: auth })).status).toBe(200)
  } finally {
    held.forEach((h) => h.destroy())
    r.stop()
  }
})

it('a bad attachment writes nothing, not even the files before it', () => {
  const root = mkdtempSync(join(tmpdir(), 'medusa-attach-'))
  const ok = { name: 'a.txt', data: Buffer.from('hello').toString('base64') }
  expect(() => saveAttachments(root, [ok, { name: 'b.txt', data: 42 }])).toThrow('Unreadable attachment')
  expect(() => saveAttachments(root, [ok, { name: 'big.bin', data: Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64') }])).toThrow(/over 10 MB/)
  expect(readdirSync(root)).toEqual([])
})

it('one unreadable row does not stop the app from opening, and old events are pruned', () => {
  const dir = mkdtempSync(join(tmpdir(), 'medusa-store-'))
  const file = join(dir, 'db')
  new Store(file).db.close()
  const db = new DatabaseSync(file)
  db.prepare('INSERT INTO runs VALUES(?,?)').run('bad', '{"id":"bad",')
  const add = db.prepare('INSERT INTO events VALUES(?,?,?)')
  // one transaction: 5,100 separate commits took over 30 s on the Windows runner
  db.exec('BEGIN')
  for (let i = 0; i < 5100; i++) add.run(i, 'r', 'line ' + i)
  db.exec('COMMIT')
  db.close()
  const store = new Store(file)
  const s = store.load()
  expect(s.runs.map((r) => r.id)).toEqual([])
  expect(s.events[0].message).toBe('line 5099')
  expect(Number(store.db.prepare('SELECT count(*) AS n FROM events').get()!.n)).toBe(5000)
  expect(existsSync(file)).toBe(true)
})

it('a store from before a provider was added gets a profile for it, and keeps the ones it had', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'medusa-old-')), 'db')
  const old = new Store(file)
  old.put('accounts', 'work', { id: 'work', provider: 'Codex', label: 'Work', model: '', monitor: false, allowUnknown: false })
  old.db.close()
  const profiles = new Store(file).load().profiles
  expect(profiles.map((p) => p.provider).sort()).toEqual(['Antigravity', 'ChatGPT', 'Claude Code', 'Codex', 'Cursor', 'Open model'])
  expect(profiles.filter((p) => p.provider === 'Codex').map((p) => p.label)).toEqual(['Work'])
})

it('the phone cannot turn on Full access, and a note from the PC reaches the phone', async () => {
  const acted: any[] = []
  const r = new Remote(state, async (op, data) => (acted.push(data), op === 'merge' ? { note: 'Confirm on your PC' } : 'run-id'), TOKEN)
  await r.start(0)
  const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
  const post = async (body: object) => {
    const res = await fetch(base + '/api/action', { method: 'POST', headers: { authorization: 'Bearer ' + TOKEN }, body: JSON.stringify(body) })
    return [res.status, await res.json()]
  }
  try {
    expect(await post({ op: 'access', level: 'full' })).toEqual([400, { error: 'Turn on Full access on your PC' }])
    expect(acted).toEqual([])
    expect(await post({ op: 'access', level: 'ask' })).toEqual([200, { ok: true }])
    expect(await post({ op: 'merge', run: 'r1' })).toEqual([200, { ok: true, note: 'Confirm on your PC' }])
    // a start's run id is not a note
    expect(await post({ op: 'start', goal: 'x' })).toEqual([200, { ok: true }])
    expect(acted.map((d) => d.op)).toEqual(['access', 'merge', 'start'])
  } finally {
    r.stop()
  }
})
