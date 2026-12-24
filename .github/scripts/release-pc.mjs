// Publishes a release from a Windows PC, for when GitHub isn't starting the `release` workflow. It does the same steps,
// apart from the build provenance attestation, which only GitHub's own machines can make.
//   npm run release:pc                 checks, tests and builds the installer. Changes and publishes nothing.
//   npm run release:pc -- 1.3.0        does the same, then sets the version, pushes the tag and publishes, after you
//                                      type the version again. If publishing fails, the same command carries on.
// Needs `gh`, signed in to an account that can write to both repositories. No token has to be made or saved.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'

const FEED = 'agnsha/medusa-releases'
const REPO = 'Tresbressy/medusa'
const win = process.platform === 'win32'
const version = process.argv[2]
const stop = (why) => {
  console.error(`\nStopped: ${why}`)
  process.exit(1)
}

// npm and npx are batch files on Windows, and Node starts those only through a shell. No argument here comes from outside.
const show = (cmd, args, env) => {
  console.log(`\n> ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env }, shell: win && /^np[mx]$/.test(cmd) })
  if (r.status) stop(`"${cmd} ${args.join(' ')}" failed.`)
  if (r.error) stop(`could not start ${cmd} (${r.error.message}).`)
}
const read = (cmd, ...args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  if (r.error) stop(`could not start ${cmd} (${r.error.message}).`)
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() }
}
const number = (v) => v.split('.').reduce((n, x) => n * 1e5 + Number(x), 0)

if (!win && !process.env.MEDUSA_RELEASE_TEST) stop('the installer has to be built on Windows.')
const now = JSON.parse(readFileSync('package.json', 'utf8')).version
const head = () => read('git', 'rev-parse', 'HEAD').out
if (version && !/^\d+\.\d+\.\d+$/.test(version)) stop(`"${version}" isn't a version like 1.3.0.`)
// An earlier try got as far as pushing the tag: only the publishing is left.
const resume = version === now && read('git', 'rev-parse', `v${version}^{commit}`).out === head()
if (version && !resume && number(version) <= number(now)) stop(`the version is ${now} now, and the updater only moves forward.`)
if (!read('cargo', '--version').ok) stop('Rust is missing. Install it from https://rustup.rs')

// Everything that can go wrong is checked before the long part, and nothing is changed until the tests pass.
if (read('git', 'status', '--porcelain').out) stop('there are uncommitted changes. Commit or stash them first.')
const same = () => read('git', 'fetch', 'origin', 'main').ok && head() === read('git', 'rev-parse', 'origin/main').out
if (read('git', 'rev-parse', '--abbrev-ref', 'HEAD').out !== 'main') stop('switch to main first: git switch main')
if (!same()) stop('your main differs from GitHub. Run: git pull')
const changelog = readFileSync('CHANGELOG.md', 'utf8')
if (version) {
  if (!resume && !/^## Unreleased\r?\n(?:\s*\r?\n)*(?!## )\S/m.test(changelog)) stop('CHANGELOG.md has nothing under "Unreleased".')
  if (!resume && read('git', 'ls-remote', '--tags', 'origin', `refs/tags/v${version}`).out) stop(`v${version} is already tagged. Never reuse a version.`)
  if (!read('gh', 'auth', 'status', '--hostname', 'github.com').ok) stop('sign in to GitHub first: gh auth login')
  const feed = read('gh', 'api', `repos/${FEED}`, '--jq', '"\\(.private) \\(.permissions.push) \\(.size > 0)"')
  if (!feed.ok) stop(`${FEED} doesn't exist, or your account can't see it. Installed copies look there for updates.`)
  const [hidden, push, filled] = feed.out.split(' ')
  if (push !== 'true') stop(`your account can't write to ${FEED}.`)
  if (hidden !== 'false') stop(`${FEED} is private, so no installed copy could update. Make it public in its settings first.`)
  if (filled !== 'true') stop(`${FEED} is empty. Add a README to it first.`)
  if (read('gh', 'api', `repos/${REPO}`, '--jq', '.permissions.push').out !== 'true') stop(`your account can't write to ${REPO}.`)
}

show('npm', ['ci'])
show('npm', ['ci', '--prefix', 'website'])
// npm ci leaves Electron's own files out, and packaging needs them in node_modules/electron/dist.
show('npx', ['install-electron'])
show('node', ['verify.mjs'])
if (!version) {
  show('npm', ['run', 'package'])
  console.log(`\nEverything passed, and the installer for ${now} is in the release folder. Nothing was published.`)
  process.exit(0)
}

console.log(`\nEverything passed. Next, Medusa ${version} goes out to everyone:
${resume ? `  - v${version} is tagged already, so this only publishes it` : `  - commits the version and changelog to main, and pushes it with the tag v${version}`}
  - builds the installer and publishes it to ${FEED} (public) and ${REPO}
Installed copies will offer the update. A published version can't be taken back.`)
const ask = createInterface({ input: process.stdin, output: process.stdout })
const typed = await ask.question(`Type ${version} to publish, or anything else to stop: `)
ask.close()
if (typed.trim() !== version) stop('nothing was changed or published.')

if (!same()) stop('someone changed main while the tests ran. Nothing was published. Run: git pull, then start again.')

const swap = (file, change) => {
  const before = readFileSync(file, 'utf8')
  const after = change(before)
  if (after === before) stop(`could not set the version in ${file}. Run: git restore .`)
  writeFileSync(file, after)
}
if (!resume) {
  const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  swap('CHANGELOG.md', (s) => s.replace(/^## Unreleased(\r?\n)/m, `## Unreleased$1$1## ${version} (${day})$1`))
  swap('.release-please-manifest.json', (s) => s.replace(`"${now}"`, `"${version}"`))
  show('npm', ['version', version, '--no-git-tag-version'])
  show('git', ['commit', '--all', '--signoff', '--message', `chore: release Medusa ${version}`])
  show('git', ['tag', `v${version}`])
  show('git', ['push', '--atomic', 'origin', 'main', `v${version}`])
}

const again = `The tag v${version} is pushed. Fix the cause and run the same command again, within two hours of the first upload.`
const token = read('gh', 'auth', 'token').out
if (!token) stop(`gh gave no token. ${again}`)
console.log('\n> npm run release')
const built = spawnSync('npm', ['run', 'release'], { stdio: 'inherit', env: { ...process.env, GH_TOKEN: token }, shell: win })
if (built.status) stop(`publishing failed. ${again}`)

const files = readdirSync('release').filter((f) => (f.includes(version) && /\.(exe|blockmap)$/.test(f)) || f === 'latest.yml')
const sums = files.map((f) => `${createHash('sha256').update(readFileSync(join('release', f))).digest('hex')}  ${f}`)
if (!files.some((f) => f.endsWith('.exe')) || !existsSync(join('release', 'latest.yml'))) stop('the release folder holds no installer.')
writeFileSync(join('release', 'SHA256SUMS'), sums.join('\n') + '\n')
show('gh', ['release', 'upload', `v${version}`, 'release/SHA256SUMS', '--repo', FEED, '--clobber'])
console.log(`\nMedusa ${version} is out: https://github.com/${FEED}/releases/tag/v${version}
Paste the changelog into the release notes there, then update a PC that has ${now} from inside the app.`)
