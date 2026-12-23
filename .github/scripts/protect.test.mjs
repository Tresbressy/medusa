import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./protect.mjs', import.meta.url))

// A stand-in `gh` that logs each call and answers from `answers`. It is a shell script, so not on Windows.
const run = (t, args, answers = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'medusa-protect-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'fake.mjs'), `
    import { appendFileSync, readFileSync } from 'node:fs'
    const [, , , , method, path, input] = process.argv
    appendFileSync(${JSON.stringify(join(dir, 'log'))}, JSON.stringify({ method, path, body: input ? JSON.parse(readFileSync(0, 'utf8')) : null }) + '\\n')
    const a = ${JSON.stringify(answers)}[method + ' ' + path]
    if (a?.error) { console.error(a.error); process.exit(1) }
    if (a) console.log(JSON.stringify(a))
  `)
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'fake.mjs')}" "$@"\n`)
  chmodSync(join(dir, 'gh'), 0o755)
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, PATH: dir + delimiter + process.env.PATH } })
  const log = existsSync(join(dir, 'log')) ? readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
  return { ...r, log }
}
const skip = process.platform === 'win32'

test('turns every protection on and makes the approver a required reviewer', { skip }, (t) => {
  const { status, stdout, log } = run(t, ['o/r', '--approver', 'sam'], { 'GET repos/o/r/rulesets': [], 'GET users/sam': { id: 7 } })
  assert.equal(status, 0, stdout)
  const call = (method, path) => log.find((l) => l.method === method && l.path === path)
  for (const path of ['vulnerability-alerts', 'automated-security-fixes', 'private-vulnerability-reporting']) assert.ok(call('PUT', `repos/o/r/${path}`), path)
  assert.deepEqual(call('PUT', 'repos/o/r/environments/release').body, { reviewers: [{ type: 'User', id: 7 }] })
  const rules = call('POST', 'repos/o/r/rulesets').body.rules
  // Every required check is a job that exists, or every pull request would wait for it for ever.
  const jobs = ['verify', 'dco', 'secrets'].map((f) => readFileSync(new URL(`../workflows/${f}.yml`, import.meta.url), 'utf8')).join('\n')
  for (const { context } of rules.find((r) => r.type === 'required_status_checks').parameters.required_status_checks)
    assert.match(jobs, new RegExp(`^  ${context.replace(/ \(.*/, '')}:$`, 'm'), context)
})

test('updates the ruleset it made before instead of adding a second one', { skip }, (t) => {
  const { log } = run(t, ['o/r'], { 'GET repos/o/r/rulesets': [{ id: 42, name: 'main' }] })
  assert.ok(log.some((l) => l.method === 'PUT' && l.path === 'repos/o/r/rulesets/42'))
  assert.ok(!log.some((l) => l.method === 'POST'))
})

test('says which settings failed, and carries on with the rest', { skip }, (t) => {
  const { status, stdout, log } = run(t, ['o/r'], { 'PUT repos/o/r/vulnerability-alerts': { error: 'gh: Upgrade to GitHub Pro (HTTP 403)' }, 'GET repos/o/r/rulesets': [] })
  assert.equal(status, 1)
  assert.match(stdout, /FAILED Dependabot alerts: gh: Upgrade to GitHub Pro/)
  assert.ok(log.some((l) => l.path === 'repos/o/r/rulesets' && l.method === 'POST'))
})

test('a dry run calls nothing', { skip }, (t) => {
  const { status, log } = run(t, ['o/r', '--approver', 'sam', '--dry-run'])
  assert.equal(status, 0)
  assert.deepEqual(log, [])
})
