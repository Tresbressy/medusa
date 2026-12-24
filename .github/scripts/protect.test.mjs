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
    const body = input ? JSON.parse(readFileSync(0, 'utf8')) : null
    appendFileSync(${JSON.stringify(join(dir, 'log'))}, JSON.stringify({ method, path, body }) + '\\n')
    const a = ${JSON.stringify(answers)}[method + ' ' + path]
    if (a?.error && (!a.when || a.when in body)) { console.error(a.error); process.exit(1) }
    else if (a && !a.error) console.log(JSON.stringify(a))
  `)
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'fake.mjs')}" "$@"\n`)
  chmodSync(join(dir, 'gh'), 0o755)
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, PATH: dir + delimiter + process.env.PATH } })
  const log = existsSync(join(dir, 'log')) ? readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
  return { ...r, log }
}
const skip = process.platform === 'win32'
const verify = (conclusion) => ({ 'GET repos/o/r/actions/workflows/verify.yml/runs?branch=main&status=completed&per_page=1': { workflow_runs: [{ conclusion }] } })

test('turns every protection on and makes the approver a required reviewer', { skip }, (t) => {
  const { status, stdout, log } = run(t, ['o/r', '--approver', 'sam'], { ...verify('success'), 'GET repos/o/r/rulesets': [], 'GET users/sam': { id: 7 } })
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

// GitHub's answers for a private repository on the free plan.
const free = {
  'GET repos/o/r': { private: true, permissions: { admin: true } },
  'PUT repos/o/r/private-vulnerability-reporting': { error: 'gh: Not Found (HTTP 404)' },
  'PATCH repos/o/r': { error: 'gh: Secret scanning is not available for this repository. (HTTP 422)', when: 'security_and_analysis' },
  'GET repos/o/r/rulesets': { error: 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)' },
  'POST repos/o/r/rulesets': { error: 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)' },
  'GET users/sam': { id: 7 },
  'PUT repos/o/r/environments/release': { error: 'gh: Validation Failed (HTTP 422)\nPlease ensure the billing plan supports the required reviewers protection rule.' },
}

test('on a private repository, leaves the public-only settings for later without failing', { skip }, (t) => {
  const { status, stdout } = run(t, ['o/r', '--approver', 'sam'], free)
  assert.equal(status, 0, stdout)
  assert.deepEqual(stdout.match(/^later .*/gm), [
    'later  Private vulnerability reporting: needs the repository to be public',
    'later  Secret scanning and push protection: needs the repository to be public',
    'later  Rules for main: pull requests, green checks, no force pushes: needs the repository to be public',
    'later  Releases wait for sam: needs the repository to be public',
  ])
  assert.equal(stdout.match(/^on /gm).length, 4)
  assert.doesNotMatch(stdout, /FAILED/)
})

test('on a public repository, the same refusals are failures', { skip }, (t) => {
  const { status, stdout } = run(t, ['o/r', '--approver', 'sam'], { ...free, ...verify('success'), 'GET repos/o/r': { private: false, permissions: { admin: true } } })
  assert.equal(status, 1)
  assert.equal(stdout.match(/^FAILED /gm).length, 4)
  assert.doesNotMatch(stdout, /^later/m)
})

test('on a private repository, real failures still fail', { skip }, (t) => {
  const { status, stdout } = run(t, ['o/r', '--approver', 'sam'], {
    ...free,
    'PUT repos/o/r/vulnerability-alerts': { error: 'gh: Server Error (HTTP 500)' }, // not a public-only setting
    'PUT repos/o/r/private-vulnerability-reporting': { error: 'gh: Bad credentials (HTTP 401)' }, // not a refusal
    'POST repos/o/r/rulesets': { error: 'gh: API rate limit exceeded (HTTP 403)' },
    'GET users/sam': { error: 'gh: Not Found (HTTP 404)' }, // a mistyped approver
  })
  assert.equal(status, 1)
  for (const what of ['Dependabot alerts', 'Private vulnerability reporting', 'Rules for main', 'Releases wait for sam']) assert.match(stdout, new RegExp(`^FAILED ${what}`, 'm'))
  assert.equal(stdout.match(/^later /gm).length, 1)
})

test('without admin rights nothing is put off until later', { skip }, (t) => {
  const { status, stdout } = run(t, ['o/r'], { ...free, ...verify('success'), 'GET repos/o/r': { private: true, permissions: { admin: false } } })
  assert.equal(status, 1)
  assert.doesNotMatch(stdout, /^later/m)
})

test('a dry run calls nothing', { skip }, (t) => {
  const { status, log } = run(t, ['o/r', '--approver', 'sam', '--dry-run'])
  assert.equal(status, 0)
  assert.deepEqual(log, [])
})

test('checks that GitHub is not running are not required, so merging still works', { skip }, (t) => {
  for (const answers of [verify('failure'), {}]) {
    const { status, stdout, log } = run(t, ['o/r'], { ...answers, 'GET repos/o/r/rulesets': [] })
    assert.equal(status, 0, stdout)
    const { rules } = log.find((l) => l.method === 'POST' && l.path === 'repos/o/r/rulesets').body
    assert.deepEqual(rules.map((r) => r.type), ['deletion', 'non_fast_forward', 'pull_request'])
    assert.match(stdout, /^later  Green checks/m)
  }
})
