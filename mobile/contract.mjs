// Keeps mock_server.mjs honest against API.md, since the phone app is tested against the mock.
// Run: node mobile/contract.mjs (part of `npm run verify`).
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { join } from 'node:path'

const port = 40000 + Math.floor(Math.random() * 20000)
const base = `http://127.0.0.1:${port}`
const token = 'contract-token'
const mock = spawn(process.execPath, [join(import.meta.dirname, 'mock_server.mjs')], {
  env: { ...process.env, PORT: String(port), TOKEN: token, CODE: 'K7MW3P' },
  stdio: ['pipe', 'pipe', 'inherit'],
})
await new Promise((ok, fail) => {
  mock.stdout.on('data', (d) => String(d).includes('mock Medusa API') && ok())
  mock.on('exit', (c) => fail(Error('mock exited ' + c)))
})

const auth = { Authorization: `Bearer ${token}` }
const json = (body) => ({ method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const pair = (body, type = 'application/json') =>
  fetch(base + '/api/pair', { method: 'POST', headers: { 'Content-Type': type }, body })
const cases = []
const test = (name, fn) => cases.push({ name, fn })

test('every private route needs the token', async () => {
  for (const path of ['/api/state', '/api/events']) assert.equal((await fetch(base + path)).status, 401)
  assert.equal((await fetch(base + '/api/action', { method: 'POST', body: '{}' })).status, 401)
  assert.equal((await fetch(base + '/api/hear', { method: 'POST', body: 'xx' })).status, 401)
  assert.equal((await fetch(base + '/api/state', { headers: { Authorization: 'Bearer wrong' } })).status, 401)
})

test('only the events stream takes ?token=, like the desktop', async () => {
  assert.equal((await fetch(`${base}/api/state?token=${token}`)).status, 401)
  assert.equal((await fetch(`${base}/api/action?token=${token}`, { method: 'POST', body: '{"op":"refresh"}' })).status, 401)
})

test('voice typing: a recording in, what was said out', async () => {
  const hear = (body) => fetch(base + '/api/hear', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/octet-stream' }, body })
  const said = await (await hear(Buffer.from(new Int16Array([0, 900, -900, 0]).buffer))).json()
  assert.equal(typeof said.text, 'string')
  assert.ok(said.text.length > 0)
  assert.deepEqual(await (await hear(Buffer.alloc(8))).json(), { text: '' }, 'silence is no words, not an error')
})

test('the snapshot has the documented shape', async () => {
  const s = await (await fetch(base + '/api/state', { headers: auth })).json()
  assert.equal(s.app, 'Medusa')
  assert.equal(s.version, 1)
  const pct = (n) => n === null || (n >= 0 && n <= 100)
  for (const a of s.agents) {
    assert.ok(pct(a.left))
    assert.ok(Array.isArray(a.limits) && a.limits.length <= 4, 'limits is a list of at most four windows')
    for (const l of a.limits) {
      assert.equal(typeof l.window, 'string')
      assert.equal(typeof l.label, 'string')
      assert.ok(pct(l.left) && (l.reset === null || l.reset > 0), JSON.stringify(l))
    }
    // the 5-hour window first, then the weekly one
    const order = a.limits.map((l) => l.window).filter((w) => w === '5h' || w === 'week')
    assert.deepEqual(order, [...order].sort((x, y) => (x === '5h' ? -1 : y === '5h' ? 1 : 0)))
    const known = a.limits.filter((l) => l.left !== null).map((l) => l.left)
    if (known.length) assert.equal(a.left, Math.min(...known), 'left is the tightest window')
  }
  for (const c of s.connections) assert.deepEqual([typeof c.app, typeof c.live, typeof c.used], ['string', 'boolean', 'boolean'])
  assert.ok(s.runs.length <= 20 && s.events.length <= 40)
  const runStates = ['planning', 'active', 'paused', 'blocked', 'testing', 'ready', 'cancelled', 'merged']
  const taskStates = ['queued', 'running', 'reviewing', 'accepted', 'blocked']
  for (const r of s.runs) {
    assert.ok(runStates.includes(r.status), r.status)
    assert.equal(typeof r.note, 'string')
    for (const t of r.tasks) assert.ok(taskStates.includes(t.status), t.status)
  }
})

// Each task is a checklist step (API.md "Run checklist"): every field is present, null when it does not apply.
const stepShape = (t) => {
  const str = (v) => v === null || (typeof v === 'string' && v.length > 0)
  for (const k of ['agent', 'step', 'result', 'reason', 'finished']) assert.ok(k in t, `${t.id} has ${k}`)
  assert.ok(str(t.agent) && str(t.step) && str(t.result) && str(t.reason), JSON.stringify(t))
  assert.ok(t.finished === null || (Number.isInteger(t.finished) && t.finished > 0), `${t.id} finished`)
  const live = t.status === 'running' || t.status === 'reviewing'
  assert.equal(t.step !== null, live, `${t.id}: step only while running or reviewing`)
  assert.equal(t.result !== null, t.status === 'accepted', `${t.id}: result once accepted`)
  assert.equal(t.finished !== null, t.status === 'accepted', `${t.id}: finished once accepted`)
  if (t.result) {
    assert.ok(t.result.length <= 140, 'a result is at most 140 characters')
    assert.ok(!/\n|diff --git|@@ -\d/.test(t.result), 'a result is one plain line, never a diff')
  }
  if (t.status === 'blocked') assert.ok(t.reason, `${t.id}: a blocked step says why`)
  if (t.status === 'accepted' || live) assert.ok(t.agent, `${t.id}: says who has it`)
  if (t.status === 'queued') assert.equal(t.agent, null, `${t.id}: nobody has a step to do`)
  assert.ok(Number.isInteger(t.attempts) && t.attempts >= 0)
}

test('each run carries its checklist: progress and a step per task', async () => {
  const s = await (await fetch(base + '/api/state', { headers: auth })).json()
  assert.ok(Number.isInteger(s.rev) && s.rev > 0, 'rev')
  for (const r of s.runs) {
    assert.deepEqual(r.progress, { done: r.tasks.filter((t) => t.status === 'accepted').length, total: r.tasks.length })
    for (const t of r.tasks) stepShape(t)
  }
  // The mock serves one run with every kind of step, so the phone can show them all.
  const seen = new Set(s.runs.flatMap((r) => r.tasks.map((t) => t.status)))
  for (const status of ['queued', 'running', 'accepted', 'blocked']) assert.ok(seen.has(status), status)
})

test('a long-poll wakes on the next change, and the checklist advances over time', async () => {
  const first = await (await fetch(base + '/api/state', { headers: auth })).json()
  const live = (s) => s.runs.find((r) => r.status === 'active')
  const before = JSON.stringify(live(first)?.tasks.map((t) => [t.status, t.step]))
  // A stale or missing `since` answers at once.
  const t0 = Date.now()
  await (await fetch(`${base}/api/state?since=${first.rev - 1}`, { headers: auth })).json()
  assert.ok(Date.now() - t0 < 1000, 'stale since answers at once')
  // The current one is held until the mock's next tick (every 2 s).
  const next = await (await fetch(`${base}/api/state?since=${first.rev}`, { headers: auth, signal: AbortSignal.timeout(5000) })).json()
  assert.ok(next.rev > first.rev, 'woke with a newer rev')
  for (const r of next.runs) for (const t of r.tasks) stepShape(t)
  assert.notEqual(JSON.stringify(live(next)?.tasks.map((t) => [t.status, t.step])), before, 'a step moved')
})

test('finished work can be set in stone and released', async () => {
  const state = async () => (await fetch(base + '/api/state', { headers: auth })).json()
  const act = async (body) => fetch(base + '/api/action', json(body))
  const s = await state()
  assert.deepEqual(s.stones, [])
  for (const t of s.runs.flatMap((r) => r.tasks)) {
    assert.equal(t.stone, null)
    assert.equal(typeof t.settable, 'boolean')
    assert.ok(Array.isArray(t.stopped))
    if (t.status !== 'accepted') assert.equal(t.settable, false)
  }
  const run = s.runs.find((r) => r.tasks.some((t) => t.settable))
  const t = run.tasks.find((t) => t.settable)
  assert.equal((await act({ op: 'stone', run: run.id, task: t.id })).status, 200)
  const set = await state()
  assert.equal(set.stones.length, 1)
  const [stone] = set.stones
  assert.deepEqual(Object.keys(stone).sort(), ['at', 'detail', 'held', 'id', 'note', 'seed', 'title', 'worn'])
  assert.equal(stone.title, t.title)
  assert.equal(stone.seed, `${run.id}:${t.id}`)
  assert.equal(set.runs.find((r) => r.id === run.id).tasks.find((x) => x.id === t.id).stone, stone.id)
  const queued = s.runs.flatMap((r) => r.tasks.map((t) => [r, t])).find(([, t]) => t.status === 'queued')
  assert.equal((await act({ op: 'stone', run: queued[0].id, task: queued[1].id })).status, 400)
  assert.equal((await act({ op: 'unstone', id: stone.id })).status, 200)
  assert.deepEqual((await state()).stones, [])
  assert.equal((await act({ op: 'unstone', id: stone.id })).status, 400)
})

test('saved goals, schedules and a step\'s changes', async () => {
  const state = async () => (await fetch(base + '/api/state', { headers: auth })).json()
  const ok = async (body) => assert.deepEqual(await (await fetch(base + '/api/action', json(body))).json(), { ok: true })
  await ok({ op: 'save', goal: ' Ship it ' })
  assert.deepEqual((await state()).saved, ['Ship it'])
  await ok({ op: 'unsave', goal: 'Ship it' })
  assert.deepEqual((await state()).saved, [])
  await ok({ op: 'schedule', goal: 'Nightly', at: Date.now() + 3600000, daily: true })
  const [x] = (await state()).schedules
  assert.equal(x.goal, 'Nightly')
  assert.equal(x.daily, true)
  await ok({ op: 'unschedule', id: x.id })
  assert.deepEqual((await state()).schedules, [])
  const run = (await state()).runs.find((r) => r.tasks.length)
  const diff = await fetch(`${base}/api/diff?run=${run.id}&task=${run.tasks[0].id}`, { headers: auth })
  assert.equal(diff.status, 200)
  assert.equal(typeof (await diff.json()).diff, 'string')
  assert.equal((await fetch(`${base}/api/diff?run=${run.id}&task=nope`, { headers: auth })).status, 404)
  assert.equal((await fetch(`${base}/api/diff?run=${run.id}&task=${run.tasks[0].id}`)).status, 401)
})

test('a finished run has a recap: a PNG and the words to post with it', async () => {
  const { runs } = await (await fetch(base + '/api/state', { headers: auth })).json()
  const recap = (run, headers = auth) => fetch(`${base}/api/recap?run=${run}&goal=0&cost=1`, { headers })
  const ready = runs.find((r) => r.status === 'ready')
  const got = await recap(ready.id)
  assert.equal(got.status, 200)
  assert.equal(got.headers.get('cache-control'), 'no-store')
  const { png, text } = await got.json()
  assert.deepEqual([...Buffer.from(png, 'base64').subarray(1, 4)], [...Buffer.from('PNG')])
  assert.ok(text.length > 0 && !text.includes(ready.goal), 'the words never hold the goal')
  assert.equal((await recap(runs.find((r) => r.status === 'active').id)).status, 409)
  const none = await recap('nope')
  assert.deepEqual([none.status, await none.json()], [404, { error: 'Run not found' }])
  assert.equal((await recap(ready.id, {})).status, 401)
})

test('events stream a snapshot right away, also with ?token=', async () => {
  const ctl = new AbortController()
  const res = await fetch(`${base}/api/events?token=${token}`, { signal: ctl.signal })
  assert.equal(res.headers.get('content-type'), 'text/event-stream')
  const reader = res.body.getReader()
  const { value } = await reader.read()
  ctl.abort()
  assert.match(new TextDecoder().decode(value), /^data: \{"app":"Medusa"/)
})

test('actions answer ok or a 400 with an error message', async () => {
  let r = await fetch(base + '/api/action', json({ op: 'start', goal: '   ' }))
  assert.equal(r.status, 400)
  assert.equal(typeof (await r.json()).error, 'string')
  r = await fetch(base + '/api/action', json({ op: 'merge', run: 'nope' }))
  assert.equal(r.status, 400)
  r = await fetch(base + '/api/action', json({ op: 'start', goal: 'Contract run' }))
  assert.deepEqual(await r.json(), { ok: true })
  const s = await (await fetch(base + '/api/state', { headers: auth })).json()
  assert.equal(s.runs[0].goal, 'Contract run')
  r = await fetch(base + '/api/action', json({ op: 'merge', run: s.runs[0].id }))
  assert.equal(r.status, 400, 'only a ready run merges')
})

test('access sets the approval level the snapshot reports', async () => {
  assert.equal((await (await fetch(base + '/api/state', { headers: auth })).json()).access, 'auto')
  assert.equal((await fetch(base + '/api/action', json({ op: 'access', level: 'sudo' }))).status, 400)
  // Full access is only turned on at the PC
  const full = await fetch(base + '/api/action', json({ op: 'access', level: 'full' }))
  assert.deepEqual([full.status, await full.json()], [400, { error: 'Turn on Full access on your PC' }])
  assert.deepEqual(await (await fetch(base + '/api/action', json({ op: 'access', level: 'ask' }))).json(), { ok: true })
  assert.equal((await (await fetch(base + '/api/state', { headers: auth })).json()).access, 'ask')
  await fetch(base + '/api/action', json({ op: 'access', level: 'auto' }))
})

test('power sets the thinking power the snapshot reports', async () => {
  assert.equal((await (await fetch(base + '/api/state', { headers: auth })).json()).power, 'high')
  assert.equal((await fetch(base + '/api/action', json({ op: 'power', level: 'ultra' }))).status, 400)
  assert.deepEqual(await (await fetch(base + '/api/action', json({ op: 'power', level: 'max' }))).json(), { ok: true })
  assert.equal((await (await fetch(base + '/api/state', { headers: auth })).json()).power, 'max')
  await fetch(base + '/api/action', json({ op: 'power', level: 'high' }))
})

test('the pairing landing page is public, validated and never cached', async () => {
  assert.equal((await fetch(base + '/pair?code=bad')).status, 400)
  const r = await fetch(base + '/pair?code=K7MW3P')
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('cache-control'), 'no-store')
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
  assert.ok(r.headers.get('content-security-policy'))
  assert.match(await r.text(), /intent:\/\/pair\?host=127\.0\.0\.1:\d+&code=K7MW3P#Intent;scheme=medusa;package=dev\.medusa\.remote;end/)
})

test('the landing page takes exactly one code', async () => {
  assert.equal((await fetch(base + '/pair')).status, 400, 'missing')
  assert.equal((await fetch(base + '/pair?code=K7MW3P&code=K7MW3P')).status, 400, 'duplicate')
  assert.equal((await fetch(base + '/pair?code=K7MW3P&code=AAAAAA')).status, 400, 'two different codes')
})

test('pairing reads the media type like the desktop and counts the body in bytes', async () => {
  // checked before the real code is used, so none of these consume or guess the challenge
  assert.equal((await pair('{"code":"AAAAAA"', 'application/jsonp')).status, 415, 'only application/json')
  assert.equal((await pair('not json', 'Application/JSON; charset=utf-8')).status, 400, 'type is case-insensitive')
  const wide = JSON.stringify({ code: 'AAAAAA', pad: 'é'.repeat(600) }) // 615 characters, 1215 bytes
  assert.equal((await pair(wide)).status, 413, 'over 1 KiB in UTF-8')
})

test('pairing errors follow the table, then the code works once', async () => {
  assert.equal((await pair('{"code":"K7MW3P"}', 'text/plain')).status, 415)
  assert.equal((await pair(JSON.stringify({ code: 'x'.repeat(2000) }))).status, 413)
  assert.equal((await pair('not json')).status, 400)
  assert.equal((await pair('{"code":"k7mw3p"}')).status, 400, 'lowercase is malformed')
  const wrong = await pair('{"code":"AAAAAA"}')
  assert.equal(wrong.status, 401)
  assert.deepEqual(await wrong.json(), { error: 'invalid_code' })
  assert.equal(wrong.headers.get('cache-control'), 'no-store')
  const ok = await pair('{"code":"K7MW3P"}')
  assert.deepEqual(await ok.json(), { token })
  assert.equal((await pair('{"code":"K7MW3P"}')).status, 410, 'single use')
})

test('five wrong guesses cancel a code, and then even the right one is gone', async () => {
  mock.stdin.write('r\n') // a fresh random code we do not know
  await new Promise((ok) => setTimeout(ok, 200))
  for (let i = 1; i <= 4; i++) assert.equal((await pair('{"code":"AAAAAA"}')).status, 401, `guess ${i}`)
  const fifth = await pair('{"code":"AAAAAA"}')
  assert.equal(fifth.status, 429)
  assert.deepEqual(await fifth.json(), { error: 'too_many_attempts' })
  assert.equal((await pair('{"code":"AAAAAA"}')).status, 410, 'gone until regenerated')
})

let failed = 0
for (const c of cases) {
  try {
    await c.fn()
    console.log('✓', c.name)
  } catch (e) {
    failed++
    console.log('✗', c.name, '\n ', e.message)
  }
}
mock.kill()
console.log(`${cases.length - failed}/${cases.length} contract checks passed`)
process.exit(failed ? 1 : 0)
