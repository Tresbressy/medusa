// The phone's own network code against the desktop's own server, over the encrypted link: pairing by QR code and by
// typed code, live updates, actions, and what happens when something else answers at the PC's address.
// Run: node mobile/link.mjs (part of `npm run verify`; needs `npm ci`).
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createServer as secure } from 'node:https'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const out = mkdtempSync(join(tmpdir(), 'medusa-link-'))
const load = async (name) => {
  const outfile = join(out, name + '.mjs')
  await build({ entryPoints: [join(import.meta.dirname, '..', 'src', name + '.ts')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error' })
  return import(pathToFileURL(outfile))
}
const { Remote } = await load('remote')
const { newIdentity } = await load('phone-tls')

const task = { id: 't1', title: 'Step', status: 'running', attempts: 1, diff: '+'.repeat(70_000), checks: [] }
const state = {
  root: 'C:/repo', profiles: [], probes: {}, refreshing: false, events: [],
  settings: { enabled: [], reserve: 0, saved: [], schedules: [] },
  runs: [{ id: 'r1', root: 'C:/repo', goal: 'Ship it', status: 'active', note: '', created: 1, branch: 'b', tasks: [task], profiles: [] }],
}
const leaked = []
const pc = async (act, hear) => {
  const r = new Remote(() => state, act, 'manual-token-1', undefined, hear)
  r.identity = newIdentity()
  await r.start(0)
  return r
}
const real = await pc(
  async (op) => {
    if (op === 'pause') state.runs[0].status = 'paused'
    real.push()
  },
  async (pcm) => pcm.length + ' samples',
)
const other = await pc(async () => {})
const id = newIdentity()
// Says yes to any code, with a token of its own and no proof.
const liar = secure({ key: id.key, cert: id.cert }, (req, res) => res.end(JSON.stringify({ token: 'b'.repeat(48), proof: 'c'.repeat(64) })))
await new Promise((ok) => liar.listen(0, '127.0.0.1', ok))
for (const s of [other.server, liar]) s.on('request', (req) => req.headers.authorization && leaked.push(req.url))

const answers = {
  ports: () => [real.server, other.server, liar].map((s) => s.address().port).join(' '),
  pin: () => real.identity.pin,
  code: () => (other.issuePair(), real.issuePair().code),
  leaked: () => leaked.join(' '),
  revoke: () => real.devices.map((d) => real.revoke(d.id)).join(' '),
}
const control = createServer((req, res) => res.end(answers[req.url.slice(1)]()))
await new Promise((ok) => control.listen(0, '127.0.0.1', ok))
const child = spawn('cargo', ['test', '--locked', '--lib', '--manifest-path', join(import.meta.dirname, 'Cargo.toml'), '--', '--ignored', '--exact', 'api::tests::the_phone_and_a_real_desktop'], {
  env: { ...process.env, MEDUSA_LINK: String(control.address().port) },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let said = ''
child.stdout.on('data', (d) => ((said += d), process.stdout.write(d)))
const code = await new Promise((ok) => child.on('exit', ok))
rmSync(out, { recursive: true, force: true })
// A renamed test would run nothing and still exit 0.
process.exit(code === 0 && said.includes('1 passed') ? 0 : 1)
