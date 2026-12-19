import { afterEach, expect, it, vi } from 'vitest'
import { timingSafeEqual } from 'node:crypto'
import { get } from 'node:http'
import { Remote, codeShape, pairLife, snapshot, windows } from '../src/remote'
import { quota } from '../src/providers'
import { pairEvent } from '../src/remote-settings'

vi.mock('node:crypto', async (load) => {
  const real = await load<typeof import('node:crypto')>()
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) }
})
afterEach(() => vi.useRealTimers())
import { defaults, type State } from '../src/types'

const state = (): State => ({
  root: 'C:/repo',
  profiles: [{ id: 'Codex', provider: 'Codex', label: 'Native', model: '', monitor: false, allowUnknown: true }],
  probes: { Codex: { installed: true, limits: [{ name: '5h', left: 40 }], models: [], status: 'Ready', updated: Date.now() } },
  settings: { ...defaults([]), enabled: ['Codex'] },
  runs: [
    { id: 'r', root: 'C:/repo', goal: 'here', tasks: [], profiles: [] } as any,
    { id: 'x', root: 'C:/other', goal: 'elsewhere', tasks: [], profiles: [] } as any,
  ],
  events: [
    { at: 3, message: 'other repo', run: 'x' },
    { at: 2, message: 'new', run: 'r' },
    { at: 1, message: 'old', run: 'r' },
  ],
  scores: {},
  history: [],
  refreshing: false,
})

it('snapshot shows only the selected repository, events oldest first', () => {
  const s = snapshot(state())
  expect(s.agents).toMatchObject([{ provider: 'Codex', left: 40 }])
  expect(s.runs.map((r) => r.goal)).toEqual(['here'])
  expect(s.events.map((e) => e.message)).toEqual(['old', 'new'])
})

it('usage windows: Codex and Claude names become 5h and week, tightest first, at most four', () => {
  // Codex app-server limits, parsed the way the desktop parses them.
  const codex = quota({
    codex: {
      primary: { usedPercent: 22, windowDurationMins: 300, resetsAt: 1797250000 },
      secondary: { usedPercent: 61, windowDurationMins: 10080, resetsAt: 1797600000 },
    },
  })
  expect(codex.map((l) => l.name)).toEqual(['codex 5h', 'codex 7d'])
  expect(windows(codex)).toEqual([
    { window: '5h', label: '5-hour', left: 78, reset: 1797250000000 },
    { window: 'week', label: 'Weekly', left: 39, reset: 1797600000000 },
  ])
  // Claude's rate_limit_info, weekly first and a model-specific weekly; also a second 5h reading that is tighter.
  expect(
    windows([
      { name: 'seven_day', left: 90, reset: 2000 },
      { name: 'five_hour', left: 55, reset: 1000 },
      { name: 'seven_day_opus', left: 70 },
      { name: 'Claude 5h', left: 40, reset: 1500 },
    ]),
  ).toEqual([
    { window: '5h', label: '5-hour', left: 40, reset: 1500 },
    { window: 'week', label: 'Weekly', left: 90, reset: 2000 },
    { window: 'opus weekly', label: 'Opus weekly', left: 70, reset: null },
  ])
  // weekly / 10080 minutes / 300 minutes spellings, unknown values, junk and the cap.
  expect(
    windows([
      { name: 'weekly', left: null },
      { name: 'x 300m', left: 101.6, reset: NaN },
      { name: 'credits', left: null, detail: '5 left' },
      { name: 'a', left: 1 },
      { name: 'b', left: 2 },
      null as any,
      { left: 3 } as any,
    ]),
  ).toEqual([
    { window: '5h', label: '5-hour', left: 100, reset: null },
    { window: 'week', label: 'Weekly', left: null, reset: null },
    { window: 'credits', label: 'Credits', left: null, reset: null },
    { window: 'a', label: 'A', left: 1, reset: null },
  ])
  // A known reading beats an unknown one for the same window.
  expect(windows([{ name: '7d', left: null }, { name: 'gpt 7d', left: 12, reset: 9 }])).toEqual([
    { window: 'week', label: 'Weekly', left: 12, reset: 9 },
  ])
  expect(windows([])).toEqual([])
})

it('snapshot sends each agent its usage windows next to left, and each run its note', () => {
  const st = state()
  st.probes.Codex!.limits = [
    { name: 'codex 7d', left: 61, reset: 2000 },
    { name: 'codex 5h', left: 40, reset: 1000 },
  ]
  st.runs[0].status = 'blocked'
  st.runs[0].note = 'No eligible lead. Check account links, usage and run settings.'
  const s = snapshot(st)
  expect(s.agents[0]).toMatchObject({
    left: 40,
    limits: [
      { window: '5h', label: '5-hour', left: 40, reset: 1000 },
      { window: 'week', label: 'Weekly', left: 61, reset: 2000 },
    ],
  })
  expect(s.runs[0]).toMatchObject({ status: 'blocked', note: 'No eligible lead. Check account links, usage and run settings.' })
  // An agent whose provider was never probed still has the field, empty.
  st.profiles.push({ id: 'Cursor', provider: 'Cursor', label: 'Cursor', model: '', monitor: false, allowUnknown: false })
  st.settings.enabled.push('Cursor')
  expect(snapshot(st).agents[1]).toMatchObject({ left: null, limits: [] })
  // Survives the JSON trip unchanged: the phone parses exactly this.
  expect(JSON.parse(JSON.stringify(snapshot(st))).agents[0].limits).toEqual(s.agents[0].limits)
})

it('serves state only with the token and rejects unknown actions', async () => {
  const acted: string[] = []
  const r = new Remote(state, async (op) => void acted.push(op), 'secret-token-123')
  await r.start(0)
  try {
    const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
    expect((await fetch(base + '/api/state')).status).toBe(401)
    const ok = await fetch(base + '/api/state', { headers: { authorization: 'Bearer secret-token-123' } })
    expect((await ok.json()).root).toBe('C:/repo')
    const post = (op: string) =>
      fetch(base + '/api/action', {
        method: 'POST',
        headers: { authorization: 'Bearer secret-token-123' },
        body: JSON.stringify({ op }),
      })
    expect((await post('pause')).status).toBe(200)
    expect((await post('rm -rf')).status).toBe(400)
    expect(acted).toEqual(['pause'])
  } finally {
    r.stop()
  }
})

const TOKEN = 'secret-token-123'
it('guards team actions against stale snapshots, project switches and revoked permissions', async () => {
  const pool = {
    revision: 4, remaining: 8, volunteers: 2, compute: 1, sharing: true, canApprove: false,
    jobs: [{ id: 'a', goal: 'Build search', stage: 'Submitted', canAccept: true, canApprove: true, canRelease: false, canAnswer: false }],
  }
  const acted: string[] = []
  const r = new Remote(state, async (op) => void acted.push(op), TOKEN, undefined, undefined, () => pool)
  await r.start(0)
  try {
    const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
    const headers = { authorization: 'Bearer ' + TOKEN }
    expect((await (await fetch(base + '/api/state', { headers })).json()).pool).toEqual(pool)
    const post = async (op: string, extra = {}) => (await fetch(base + '/api/action', {
      method: 'POST', headers, body: JSON.stringify({ op, id: 'a', root: 'C:/repo', revision: 4, ...extra }),
    })).status
    expect(await post('poolApprove')).toBe(400)
    expect(await post('poolPause', { root: 'C:/other' })).toBe(400)
    expect(await post('poolAccept', { revision: 3 })).toBe(400)
    expect(await post('poolAccept', { id: 'b' })).toBe(400)
    expect(await post('poolAccept')).toBe(200)
    expect(await post('poolPause')).toBe(200)
    pool.canApprove = true
    expect(await post('poolApprove')).toBe(200)
    expect(await post('poolRelease')).toBe(400)
    expect(await post('poolAnswer', { answer: 'done' })).toBe(400)
    pool.jobs[0].canRelease = pool.jobs[0].canAnswer = true
    expect(await post('poolAnswer', { answer: '  ' })).toBe(400)
    expect(await post('poolAnswer', { answer: 'done', revision: 2 })).toBe(400)
    expect(await post('poolAnswer', { answer: 'done' })).toBe(200)
    expect(await post('poolRelease')).toBe(200)
    expect(acted).toEqual(['poolAccept', 'poolPause', 'poolApprove', 'poolAnswer', 'poolRelease'])
  } finally {
    r.stop()
  }
})

async function serve(onPair = vi.fn()) {
  const r = new Remote(state, async () => {}, TOKEN, onPair)
  await r.start(0)
  const base = 'http://127.0.0.1:' + (r.server!.address() as { port: number }).port
  const pair = (body: unknown, type = 'application/json') =>
    fetch(base + '/api/pair', {
      method: 'POST',
      headers: { 'content-type': type },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  return { r, base, pair, onPair }
}
const wrong = (code: string) => (code[0] === 'A' ? 'B' : 'A') + code.slice(1)

it('pairing codes are six characters from the unambiguous alphabet', () => {
  const r = new Remote(state, async () => {}, TOKEN)
  for (let i = 0; i < 50; i++) expect(r.issuePair().code).toMatch(codeShape)
  expect(codeShape.test('K7MW3O')).toBe(false) // O, 0, I, 1 are excluded
})

it('exchanges a valid code for the token exactly once; concurrent exchanges yield one success', async () => {
  const { r, pair, onPair } = await serve()
  try {
    const { code, id } = r.issuePair()
    const [a, b] = await Promise.all([pair({ code }), pair({ code })])
    expect([a.status, b.status].sort()).toEqual([200, 410])
    const ok = a.status === 200 ? a : b
    expect(ok.headers.get('cache-control')).toBe('no-store')
    const { token } = await ok.json()
    expect(token).toMatch(/^[0-9a-f]{48}$/)
    expect(token).not.toBe(TOKEN) // each phone gets its own token
    expect((await pair({ code })).status).toBe(410)
    expect(onPair).toHaveBeenCalledOnce()
    expect(onPair).toHaveBeenCalledWith({ id, status: 'paired' })
  } finally {
    r.stop()
  }
})

it('expires at exactly 300 seconds', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(0)
  const r = new Remote(state, async () => {}, TOKEN)
  const { code } = r.issuePair()
  vi.setSystemTime(pairLife - 1)
  expect(r.consumePair(code).status).toBe(200)
  vi.setSystemTime(0)
  const next = r.issuePair().code
  vi.setSystemTime(pairLife)
  expect(r.consumePair(next)).toEqual({ status: 410, body: { error: 'code_expired' } })
})

it('four wrong guesses still allow the right code; the fifth locks it until a new code', () => {
  const onPair = vi.fn()
  const r = new Remote(state, async () => {}, TOKEN, onPair)
  let { code } = r.issuePair()
  for (let i = 0; i < 4; i++) expect(r.consumePair(wrong(code)).status).toBe(401)
  expect(r.consumePair(code).status).toBe(200)
  const second = r.issuePair()
  for (let i = 0; i < 4; i++) r.consumePair(wrong(second.code))
  expect(r.consumePair(wrong(second.code))).toEqual({ status: 429, body: { error: 'too_many_attempts' } })
  expect(onPair).toHaveBeenLastCalledWith({ id: second.id, status: 'locked' })
  expect(r.consumePair(second.code).status).toBe(410)
  code = r.issuePair().code
  expect(r.consumePair(code).status).toBe(200)
})

it('a new code, stopping the server or a new token (new Remote) invalidates the old code', async () => {
  const r = new Remote(state, async () => {}, TOKEN)
  const old = r.issuePair().code
  const now = r.issuePair().code
  if (old !== now) expect(r.consumePair(old).status).toBe(401)
  expect(r.consumePair(now).status).toBe(200)
  const kept = r.issuePair().code
  r.stop() // main.ts rotates the token by stopping this Remote and starting a new one
  expect(r.consumePair(kept).status).toBe(410)
})

it('rejects malformed, oversized and non-JSON pairing requests', async () => {
  const { r, pair } = await serve()
  try {
    r.issuePair()
    expect((await pair('{bad')).status).toBe(400)
    expect((await pair({ code: 'k7mw3p' })).status).toBe(400)
    expect((await pair({ code: 'K7MW3PX' })).status).toBe(400)
    expect((await pair({ code: 123456 })).status).toBe(400)
    const big = await pair({ code: 'K7MW3P', pad: 'x'.repeat(2000) })
    expect([big.status, await big.json()]).toEqual([413, { error: 'body_too_large' }])
    const text = await pair('{"code":"K7MW3P"}', 'text/plain')
    expect([text.status, await text.json()]).toEqual([415, { error: 'unsupported_media_type' }])
    expect((await pair({ code: 'K7MW3P' }, 'application/json; charset=utf-8')).status).not.toBe(415)
  } finally {
    r.stop()
  }
})

it('compares codes with timingSafeEqual on equal-length buffers', () => {
  const spy = vi.mocked(timingSafeEqual)
  const r = new Remote(state, async () => {}, TOKEN)
  const { code } = r.issuePair()
  spy.mockClear()
  r.consumePair(wrong(code))
  r.consumePair(code)
  expect(spy).toHaveBeenCalledTimes(2)
  for (const [a, b] of spy.mock.calls) expect((a as Buffer).length).toBe((b as Buffer).length)
})

it('GET /pair is a no-store landing page that never leaks the token or checks the code', async () => {
  const { r, base } = await serve()
  try {
    const { code } = r.issuePair()
    const pages = await Promise.all([code, wrong(code)].map((c) => fetch(base + '/pair?code=' + c)))
    const [right, guess] = await Promise.all(pages.map((p) => p.text()))
    for (const p of pages) {
      expect(p.status).toBe(200)
      expect(p.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(p.headers.get('cache-control')).toBe('no-store')
      expect(p.headers.get('referrer-policy')).toBe('no-referrer')
      expect(p.headers.get('content-security-policy')).toContain("default-src 'none'")
    }
    expect(right).not.toContain(TOKEN)
    expect(right.replaceAll(code, '')).toBe(guess.replaceAll(wrong(code), ''))
    expect(right).toContain('intent://pair?host=127.0.0.1:' + new URL(base).port + '&amp;code=' + code)
    expect((await fetch(base + '/pair?code=bad')).status).toBe(400)
    expect((await fetch(base + '/pair?code=' + code + '&code=' + code)).status).toBe(400)
    expect((await fetch(base + '/pair')).status).toBe(400)
    const spoofed = await new Promise<string>((ok) =>
      get(base + '/pair?code=' + code, { headers: { host: 'evil.example:80' } }, (res) => {
        let text = ''
        res.on('data', (d) => (text += d)).on('end', () => ok(text))
      }),
    )
    expect(spoofed).not.toContain('evil')
    expect(spoofed).toContain('host=127.0.0.1:')
    // The page did not consume the code, and authenticated routes still need the token.
    expect(r.consumePair(code).status).toBe(200)
    expect((await fetch(base + '/api/state')).status).toBe(401)
    expect((await fetch(base + '/api/events')).status).toBe(401)
  } finally {
    r.stop()
  }
})

it('the QR panel ignores results for a code it no longer shows', () => {
  const shown = { id: 2, code: 'K7MW3P', expires: 1 }
  expect(pairEvent(shown, { id: 1, status: 'paired' })).toBe(shown)
  expect(pairEvent(shown, { id: 2, status: 'paired' })).toEqual({ ...shown, status: 'paired' })
  expect(pairEvent(undefined, { id: 2, status: 'paired' })).toBeUndefined()
})

it('releases event streams and accepts a new pairing server on the same port', async () => {
  const r = new Remote(state, async () => {}, TOKEN)
  await r.start(0)
  const port = (r.server!.address() as { port: number }).port
  const base = 'http://127.0.0.1:' + port
  const headers = { authorization: 'Bearer ' + TOKEN }
  try {
    const events = await fetch(base + '/api/events', { headers, signal: AbortSignal.timeout(5000) })
    expect(events.status).toBe(200)
    expect(r.clients.size).toBe(1)
    r.push()
    r.stop()
    expect(r.clients.size).toBe(0)
    await events.body?.cancel()
    await r.start(port)
    expect((await fetch(base + '/api/state', { headers })).status).toBe(200)
  } finally {
    r.stop()
  }
})
