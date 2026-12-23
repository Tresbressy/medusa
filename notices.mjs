// Writes THIRD_PARTY_NOTICES.md: the licence of every third-party package that ships inside Medusa.
// `node notices.mjs` regenerates it; `node notices.mjs --check` fails when the committed file is out of date.
// Desktop JavaScript comes from the esbuild metafile that build.mjs writes (dist/meta.json), so only code that
// is really in the bundle is listed. Rust comes from `cargo metadata`, following normal (not dev or build)
// dependencies for the target each binary ships on.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = import.meta.dirname
const out = join(root, 'THIRD_PARTY_NOTICES.md')
// Licences the desktop bundle may contain without a second look. Anything else fails `--check` until a
// maintainer reviews it and adds it to `reviewed` with the reason.
const allowed = new Set(['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BlueOak-1.0.0', '0BSD', 'Zlib'])
const reviewed = {
  // GSAP is free to use but is not open source: Webflow's "Standard no charge" licence forbids only tools that
  // compete with Webflow's visual animation builder, which Medusa is not. Replacing it with CSS or the Web
  // Animations API would make the whole app open source; see THIRD_PARTY_NOTICES.md.
  gsap: "Standard 'no charge' license: https://gsap.com/standard-license.",
}
const licenceFile = /^(licen[cs]e|copying|notice|unlicense)([-._].*)?$/i

const texts = new Map() // sha -> { text, users: Set }
const rows = [] // { app, name, version, licence, url }

function remember(app, name, version, licence, url, dir) {
  rows.push({ app, name, version, licence: licence || 'unknown', url: url || '' })
  if (!dir || !existsSync(dir)) return
  // Licence files at the top, plus font licences that crates such as epaint_default_fonts keep in fonts/.
  const files = readdirSync(dir).filter(f => licenceFile.test(f))
  if (existsSync(join(dir, 'fonts'))) files.push(...readdirSync(join(dir, 'fonts')).filter(f => /^(OFL|UFL)\.txt$|licen[cs]e/i.test(f)).map(f => join('fonts', f)))
  for (const f of files.sort()) {
    const text = readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim()
    const sha = createHash('sha256').update(text).digest('hex')
    if (!texts.has(sha)) texts.set(sha, { text, users: new Set() })
    texts.get(sha).users.add(`${name} ${version}`)
  }
}

// JavaScript bundled into the desktop app.
const meta = join(root, 'dist', 'meta.json')
if (!existsSync(meta)) {
  console.error('dist/meta.json is missing: run `node build.mjs` first.')
  process.exit(1)
}
const pkgs = new Set()
for (const input of JSON.parse(readFileSync(meta, 'utf8')).inputs) {
  const m = input.replace(/\\/g, '/').match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/g)
  if (m) pkgs.add(m.map(s => s.replace(/^\/?/, '')).join('/'))
}
for (const p of [...pkgs].sort()) {
  const dir = join(root, p)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const url = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  remember('Desktop app', pkg.name, pkg.version, pkg.license, url, dir)
}
// Electron is not bundled by esbuild but ships as the runtime. Its own Chromium notices travel inside it.
const electron = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8'))
remember('Desktop app', 'electron', electron.version, electron.license, 'https://github.com/electron/electron', join(root, 'node_modules', 'electron'))

// Rust binaries.
const crates = [
  ['Team service (medusa-team.exe)', 'team', 'x86_64-pc-windows-msvc'],
  ['Voice typing (medusa-hear.exe)', 'hear', 'x86_64-pc-windows-msvc'],
  ['Phone app', 'mobile', 'aarch64-linux-android'],
]
for (const [app, dir, target] of crates) {
  const r = spawnSync('cargo', ['metadata', '--locked', '--format-version', '1', '--manifest-path', join(root, dir, 'Cargo.toml'), '--filter-platform', target], { encoding: 'utf8', maxBuffer: 1 << 28 })
  if (r.status !== 0) {
    console.error(r.stderr)
    process.exit(1)
  }
  const m = JSON.parse(r.stdout)
  const byId = new Map(m.packages.map(p => [p.id, p]))
  const nodes = new Map(m.resolve.nodes.map(n => [n.id, n]))
  const seen = new Set()
  const walk = id => {
    for (const d of nodes.get(id).deps) {
      if (!d.dep_kinds.some(k => k.kind === null) || seen.has(d.pkg)) continue
      seen.add(d.pkg)
      walk(d.pkg)
    }
  }
  walk(m.resolve.root)
  for (const id of [...seen].sort()) {
    const p = byId.get(id)
    if (!p.source) continue // our own path crates
    remember(app, p.name, p.version, p.license || (p.license_file ? 'see licence file' : ''), p.repository, dirname(p.manifest_path))
  }
}

const unknown = rows.filter(r => r.licence === 'unknown')
const unreviewed = rows.filter(r => r.app === 'Desktop app' && !allowed.has(r.licence) && reviewed[r.name] !== r.licence)
const link = url => url.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^git@github\.com:/, 'https://github.com/').replace(/\.git$/, '')
const lines = [
  '# Third-party notices',
  '',
  'Medusa includes the open source packages below. Each one keeps its own licence. This file is generated by `node notices.mjs`; do not edit it by hand.',
  '',
  'One bundled package is free to use but not open source: GSAP, under Webflow\'s "Standard no charge" licence (https://gsap.com/standard-license). It allows Medusa\'s use; it does not allow building a visual animation tool that competes with Webflow.',
  '',
  'Medusa does not ship the Whisper speech model. The app downloads it on first use from Hugging Face (`lmz/candle-whisper`), under the MIT licence of OpenAI\'s Whisper.',
  '',
]
for (const app of [...new Set(rows.map(r => r.app))]) {
  const list = rows.filter(r => r.app === app)
  lines.push(`## ${app}`, '', `${list.length} packages.`, '', '| Package | Version | Licence |', '| --- | --- | --- |')
  for (const r of list) lines.push(`| ${r.url ? `[${r.name}](${link(r.url)})` : r.name} | ${r.version} | ${r.licence} |`)
  lines.push('')
}
lines.push('## Licence texts', '', 'Identical texts are printed once, with every package that uses them.', '')
for (const { text, users } of [...texts.values()].sort((a, b) => [...a.users][0].localeCompare([...b.users][0]))) {
  lines.push(`### ${[...users].sort().join(', ')}`, '', '```text', text.replace(/```/g, "'''"), '```', '')
}
const body = lines.join('\n')

if (unreviewed.length) {
  console.error('Desktop packages with a licence nobody has reviewed: ' + unreviewed.map(r => `${r.name} (${r.licence})`).join(', '))
  process.exit(1)
}
if (process.argv.includes('--check')) {
  const current = existsSync(out) ? readFileSync(out, 'utf8') : ''
  if (current !== body) {
    console.error('THIRD_PARTY_NOTICES.md is out of date: run `node notices.mjs` and commit the result.')
    process.exit(1)
  }
  console.log(`THIRD_PARTY_NOTICES.md is current (${rows.length} packages).`)
} else {
  writeFileSync(out, body)
  console.log(`Wrote THIRD_PARTY_NOTICES.md: ${rows.length} packages, ${texts.size} licence texts.`)
}
if (unknown.length) console.warn('No licence found for: ' + unknown.map(r => r.name).join(', '))
