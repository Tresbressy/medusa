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
  assert.equal((await fetch(base + '/api/state', { headers: { Authorization: 'Bearer wrong' } })).status, 401)
})

test('only the events stream takes ?token=, like the desktop', async () => {
  assert.equal((await fetch(`${base}/api/state?token=${token}`)).status, 401)
  assert.equal((await fetch(`${base}/api/action?token=${token}`, { method: 'POST', body: '{"op":"refresh"}' })).status, 401)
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
  assert.ok(s.runs.length <= 20 && s.events.length <= 40)
  const runStates = ['planning', 'active', 'paused', 'blocked', 'testing', 'ready', 'cancelled', 'merged']
  const taskStates = ['queued', 'running', 'reviewing', 'accepted', 'blocked']
  for (const r of s.runs) {
    assert.ok(runStates.includes(r.status), r.status)
    assert.equal(typeof r.note, 'string')
    for (const t of r.tasks) assert.ok(taskStates.includes(t.status), t.status)
  }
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
