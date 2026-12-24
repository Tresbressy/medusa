// Turns on the repository's protections in one go. Run it now, and again once the repository is public, signed in to
// `gh` as an admin:
//   node .github/scripts/protect.mjs Tresbressy/medusa --approver <github username>
// GitHub's free plan has some of these only for public repositories. While this one is private they print `later` and
// don't count as failures. Safe to run again. --approver is who must approve each release. --dry-run only prints the
// calls.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const repo = args[0]
if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) {
  console.error('usage: protect.mjs <owner/name> [--approver <github username>] [--dry-run]')
  process.exit(2)
}
const dry = args.includes('--dry-run')
const approver = args.includes('--approver') ? args[args.indexOf('--approver') + 1] : ''
const ruleset = JSON.parse(readFileSync(new URL('../rulesets/main.json', import.meta.url), 'utf8'))

const gh = (method, path, body) => {
  const r = spawnSync('gh', ['api', '-X', method, path, ...(body ? ['--input', '-'] : [])], { input: body && JSON.stringify(body), encoding: 'utf8' })
  if (r.error) throw Error(`could not start gh (${r.error.message}). Install it from https://cli.github.com`)
  if (r.status) {
    const out = (r.stderr || r.stdout).trim()
    throw Object.assign(Error(out.split('\n').pop()), { out, status: Number(out.match(/\(HTTP (\d+)\)/)?.[1]) })
  }
  return r.stdout.trim() ? JSON.parse(r.stdout) : null
}
const at = (path) => `repos/${repo}${path && '/' + path}`

// Only an admin's refusal can mean "not while private": GitHub answers anyone else with the same codes.
let isPrivate = false
if (!dry)
  try {
    const info = gh('GET', at(''))
    isPrivate = info.private && info.permissions?.admin
  } catch {} // the calls below fail too, and say why

let failed = 0
let later = 0
// `refusals` marks a setting that the free plan has only for public repositories: the HTTP codes GitHub refuses it with.
const set = (what, method, path, body, refusals = []) => {
  if (dry) return console.log(`would  ${what}: ${method} ${path}`)
  let sent = false
  try {
    // A body that needs an earlier answer (an id) is passed as a function.
    const data = typeof body === 'function' ? body() : body
    sent = true
    gh(method, path, data)
    console.log(`on     ${what}`)
  } catch (e) {
    if (isPrivate && sent && refusals.includes(e.status) && !/rate limit|not accessible/i.test(e.out)) {
      later++
      return console.log(`later  ${what}: needs the repository to be public`)
    }
    failed++
    console.log(`FAILED ${what}: ${e.message}`)
  }
}

set('Dependabot alerts', 'PUT', at('vulnerability-alerts'))
set('Dependabot security fixes', 'PUT', at('automated-security-fixes'))
set('Private vulnerability reporting', 'PUT', at('private-vulnerability-reporting'), undefined, [403, 404, 422])
set('Secret scanning and push protection', 'PATCH', at(''), {
  security_and_analysis: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'enabled' } },
}, [403, 422])
// release-please reads merged titles, and the commit messages keep their Signed-off-by lines.
set('Squash merges titled after the pull request', 'PATCH', at(''), {
  allow_squash_merge: true,
  squash_merge_commit_title: 'PR_TITLE',
  squash_merge_commit_message: 'COMMIT_MESSAGES',
})
set('Actions may open the release pull request', 'PUT', at('actions/permissions/workflow'), {
  default_workflow_permissions: 'read',
  can_approve_pull_request_reviews: true,
})
let existing
if (!dry)
  try {
    existing = gh('GET', at('rulesets')).find((r) => r.name === ruleset.name)?.id
  } catch {} // the call below fails too, and says why
// A required check that GitHub isn't starting, over a failed payment for example, would stop every merge.
if (!dry && !isPrivate) {
  let green = false
  try {
    green = gh('GET', at('actions/workflows/verify.yml/runs?branch=main&status=completed&per_page=1')).workflow_runs[0].conclusion === 'success'
  } catch {} // no answer is no proof that the checks run
  if (!green) {
    ruleset.rules = ruleset.rules.filter((r) => r.type !== 'required_status_checks')
    later++
    console.log('later  Green checks before every merge: the last "verify" run on main has to pass first')
  }
}
set('Rules for main: pull requests, green checks, no force pushes', existing ? 'PUT' : 'POST', at('rulesets') + (existing ? `/${existing}` : ''), ruleset, [403])
if (approver)
  set(`Releases wait for ${approver}`, 'PUT', at('environments/release'), () => ({
    reviewers: [{ type: 'User', id: gh('GET', `users/${approver}`).id }],
  }), [403, 422])
else console.log('skip   Release approver: pass --approver <github username>')

if (later) console.log(`\n${later} setting(s) can't be on yet. Run this again when what they wait for is done.`)
if (failed) console.log(`\n${failed} setting(s) not turned on.`)
process.exit(failed ? 1 : 0)
