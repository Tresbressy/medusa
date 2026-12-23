// Turns on the repository's protections in one go. Run it once, after the repository is public (on GitHub's free
// plan most of these don't exist for a private one), signed in to `gh` as an admin:
//   node .github/scripts/protect.mjs Tresbressy/medusa --approver <github username>
// Safe to run again. --approver is who must approve each release. --dry-run only prints the calls.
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
  if (r.status) throw Error((r.stderr || r.stdout).trim().split('\n').pop())
  return r.stdout.trim() ? JSON.parse(r.stdout) : null
}
const at = (path) => `repos/${repo}${path && '/' + path}`

let failed = 0
const set = (what, method, path, body) => {
  if (dry) return console.log(`would  ${what}: ${method} ${path}`)
  try {
    // A body that needs an earlier answer (an id) is passed as a function.
    gh(method, path, typeof body === 'function' ? body() : body)
    console.log(`on     ${what}`)
  } catch (e) {
    failed++
    console.log(`FAILED ${what}: ${e.message}`)
  }
}

set('Dependabot alerts', 'PUT', at('vulnerability-alerts'))
set('Dependabot security fixes', 'PUT', at('automated-security-fixes'))
set('Private vulnerability reporting', 'PUT', at('private-vulnerability-reporting'))
set('Secret scanning and push protection', 'PATCH', at(''), {
  security_and_analysis: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'enabled' } },
})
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
set('Rules for main: pull requests, green checks, no force pushes', existing ? 'PUT' : 'POST', at('rulesets') + (existing ? `/${existing}` : ''), ruleset)
if (approver)
  set(`Releases wait for ${approver}`, 'PUT', at('environments/release'), () => ({
    reviewers: [{ type: 'User', id: gh('GET', `users/${approver}`).id }],
  }))
else console.log('skip   Release approver: pass --approver <github username>')

if (failed) console.log(`\n${failed} setting(s) not turned on.`)
process.exit(failed ? 1 : 0)
