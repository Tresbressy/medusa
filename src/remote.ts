import { createServer, type Server, type ServerResponse, type RequestListener } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { subnet, type SecureLink } from './phone-network'
import type { Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { execFile } from 'node:child_process'
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { reasonUnavailable, type Limit, type State } from './types'
import { progress, step } from './checklist'
import { fromInt16, hearLimit } from './hear'
import { lines } from './savings'

// Phone remote over the local network. Contract: mobile/API.md.
export const port = 47821
export const ops = ['start', 'pause', 'resume', 'cancel', 'merge', 'refresh', 'access', 'power', 'save', 'unsave', 'schedule', 'unschedule', 'again', 'poolPause', 'poolAccept', 'poolApprove', 'poolRelease', 'poolAnswer']
export const poolAnswerMaxBytes = 24576
export type PoolSnapshot = {
  revision: number
  remaining: number
  volunteers: number
  compute: number
  sharing: boolean
  canApprove: boolean
  status?: string
  paused?: boolean
  pending?: boolean
  desktopHandoff?: string
  jobs: {
    id: string
    goal: string
    stage: string
    status?: string
    desktopHandoff?: string
    canAccept: boolean
    canApprove: boolean
    canRelease?: boolean
    canAnswer?: boolean
  }[]
}

// Only the selected repository is visible to the phone.
export const projectRuns = (s: State) => s.runs.filter((r) => r.root === s.root)

// A usage window as the phone shows it. `window` is "5h", "week" or a short name for any other limit.
export type Window = { window: string; label: string; left: number | null; reset: number | null }
const named: { window: string; label: string; match: RegExp }[] = [
  // quota() names Codex windows "… 5h" / "… 7d" from windowDurationMins; Claude's rateLimitType is five_hour / seven_day.
  { window: '5h', label: '5-hour', match: /(?:^|[\s_-])(?:5h|5[\s_-]?hours?|five[\s_-]?hours?|300m)$/i },
  { window: 'week', label: 'Weekly', match: /(?:^|[\s_-])(?:7d|7[\s_-]?days?|seven[\s_-]?days?|weekly|week|10080m)$/i },
]
const human = (name: string) => {
  const s = name
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Claude's model-specific windows: seven_day_opus reads "Opus weekly".
    .replace(/^seven day (.+)$/i, '$1 weekly')
    .replace(/^five hour (.+)$/i, '$1 5-hour')
    .slice(0, 24)
  return s ? s[0].toUpperCase() + s.slice(1) : 'Usage'
}
// Provider limits as at most four windows: 5-hour, then weekly, then the others. Several limits for one window
// (e.g. per model group) count as the tightest one. The tightest window always stays in the list, in the last place
// if the cap would drop it, so the snapshot's `left` is always the smallest `left` listed.
export function windows(limits: Limit[], most = 4): Window[] {
  const out: (Window & { order: number })[] = []
  for (const l of limits) {
    if (!l || typeof l.name !== 'string') continue
    const kind = named.findIndex((k) => k.match.test(l.name.trim()))
    const label = kind >= 0 ? named[kind].label : human(l.name)
    const w: Window & { order: number } = {
      window: kind >= 0 ? named[kind].window : label.toLowerCase().slice(0, 16),
      label,
      left: typeof l.left === 'number' && Number.isFinite(l.left) ? Math.max(0, Math.min(100, Math.floor(l.left))) : null,
      reset: typeof l.reset === 'number' && Number.isFinite(l.reset) && l.reset > 0 ? l.reset : null,
      order: kind >= 0 ? kind : named.length,
    }
    const same = out.findIndex((o) => o.window === w.window)
    if (same < 0) out.push(w)
    else if (w.left !== null && (out[same].left === null || w.left < out[same].left!)) out[same] = w
  }
  const sorted = out.sort((a, b) => a.order - b.order)
  const kept = sorted.slice(0, most)
  const low = tightest(sorted)
  if (low !== null && tightest(kept) !== low && kept.length) kept[kept.length - 1] = sorted.find((w) => w.left === low)!
  return kept.map(({ order, ...w }) => w)
}
const tightest = (ws: Window[]) => {
  const known = ws.flatMap((w) => (w.left === null ? [] : [w.left]))
  return known.length ? Math.min(...known) : null
}

export function snapshot(s: State, pool?: PoolSnapshot) {
  const runs = projectRuns(s)
  const ids = new Set(runs.map((r) => r.id))
  return {
    app: 'Medusa',
    version: 1,
    root: s.root,
    // The project's approval level: what the phone's pill shows and the next run uses.
    access: s.settings.access ?? 'auto',
    // The project's thinking power (power.ts): how strong and costly the next run's models are.
    power: s.settings.power ?? 'high',
    // Goals kept to start again in one tap, and goals set to start at a time (daily ones repeat).
    saved: s.settings.saved ?? [],
    schedules: (s.settings.schedules ?? []).map(({ id, goal, at, daily }) => ({ id, goal, at, daily })),
    pool,
    refreshing: s.refreshing,
    // The last benchmark (bench.ts): Medusa against one plain agent call, measured on the PC.
    bench: s.bench
      ? {
          running: s.bench.running,
          at: s.bench.at,
          power: s.bench.power,
          agent: s.bench.agent || null,
          error: s.bench.error ?? null,
          done: s.bench.cases.filter((c) => c.plain && c.medusa).length,
          tasks: s.bench.cases.length,
          lines: lines(s.bench),
        }
      : null,
    agents: s.profiles
      .filter((p) => s.settings.enabled.includes(p.id))
      .map((p) => {
        const q = s.probes[p.provider]
        const status = reasonUnavailable(p, q, s.settings.reserve)
        const limits = q ? windows(q.limits) : []
        return {
          id: p.id,
          provider: p.provider,
          label: p.label,
          model: p.model,
          ready: !status,
          status: status || 'Ready',
          // The smallest listed window, which windows() guarantees is the tightest of them all.
          left: tightest(limits),
          limits,
        }
      }),
    runs: runs.slice(0, 20).map((r) => ({
      id: r.id,
      goal: r.goal,
      status: r.status,
      note: r.note,
      // 'plan' while a run on Ask for approval waits for its plan to be approved (resume approves it).
      awaiting: r.awaiting ?? null,
      created: r.created,
      branch: r.branch,
      progress: progress(r),
      // the lead that plans and reviews, with its model and effort, apart from the workers on each step
      lead: r.leadAgent ?? null,
      // Set after planning when the plan takes paths TASKS.md assigns to someone else; a warning, not a block.
      warning: r.warning ?? null,
      // What the run's agent calls cost so far: dollars as Claude Code reports them, and tokens.
      spent: r.spent ?? null,
      // The run's checklist: one entry per planned task, ticked off as the lead accepts each (checklist.ts).
      tasks: r.tasks.map((t) => {
        const c = step(r, t)
        return {
          id: t.id,
          title: t.title,
          status: t.status,
          worker: r.profiles.find((p) => p.id === t.worker)?.provider,
          skill: t.skill,
          attempts: t.attempts,
          started: t.started,
          agent: c.agent,
          step: c.step,
          result: c.result,
          reason: c.reason,
          finished: c.finished,
        }
      }),
    })),
    events: s.events
      .filter((e) => ids.has(e.run))
      .slice(0, 40)
      .reverse(),
  }
}

const rank = (a: string) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2)

// The phone link stays on the private network (checklist #11): only loopback, the private ranges (10/8, 172.16/12,
// 192.168/16), link-local and IPv6 local addresses may connect, so a PC with a public address never serves the
// internet. shortcut: carrier-grade NAT (100.64/10, which Tailscale also uses) is left out; allow it with #32.
export function privateIP(ip: string) {
  const v4 = ip.replace(/^::ffff:/i, '')
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(v4)
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])]
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  }
  return /^(::1|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i.test(ip)
}

// Network adapters Windows files under the Public profile (a café's Wi-Fi). The phone link neither offers nor
// answers on them, as the firewall's Private profile would. Read by refreshNetworks; empty off Windows.
export let publicNets = new Set<string>()
// Get-NetConnectionProfile as JSON: one object or a list; NetworkCategory is 0 or "Public" for Public.
export function publicFrom(json: string) {
  const list = [JSON.parse(json || '[]')].flat()
  return new Set<string>(list.filter((p) => p && (p.NetworkCategory === 0 || p.NetworkCategory === 'Public')).map((p) => String(p.InterfaceAlias)))
}
// PowerShell takes a second or more to start, so an answer under a minute old is used as is, and refreshed behind it.
let checked = 0
let reading: Promise<Set<string>> | undefined
export function refreshNetworks() {
  if (process.platform !== 'win32') return Promise.resolve(publicNets)
  reading ??= readNetworks().finally(() => ((checked = Date.now()), (reading = undefined)))
  return Date.now() - checked < 60_000 ? Promise.resolve(publicNets) : reading
}
function readNetworks() {
  const command = 'Get-NetConnectionProfile | Select-Object InterfaceAlias,NetworkCategory | ConvertTo-Json -Compress'
  return new Promise<Set<string>>((done) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 10_000 }, (err, out) => {
      try {
        if (err) throw err
        publicNets = publicFrom(out.trim())
      } catch (e) {
        console.warn('Could not read the Windows network profiles: ' + (e as Error).message) // keeps the last answer
      }
      done(publicNets)
    }),
  )
}

type Nets = ReturnType<typeof networkInterfaces>
// The PC's own addresses on Public networks, which the phone link does not answer on.
export const publicAddresses = (nets: Nets = networkInterfaces(), blocked = publicNets) =>
  new Set(Object.entries(nets).flatMap(([name, list]) => (blocked.has(name) ? (list ?? []).map((n) => n.address) : [])))

// Whether a connection may reach the phone link: from a private address, and not in on a Public network.
export const reaches = (peer = '', local = '', nets?: Nets, blocked?: Set<string>) =>
  privateIP(peer) && !publicAddresses(nets, blocked).has(local.replace(/^::ffff:/i, ''))

export function addresses(nets: Nets = networkInterfaces(), blocked = publicNets) {
  return Object.entries(nets)
    .filter(([name]) => !blocked.has(name))
    .flatMap(([, list]) => list ?? [])
    .filter((n) => n.family === 'IPv4' && !n.internal && privateIP(n.address))
    .map((n) => n.address + ':' + port)
    // home Wi-Fi first: VPN adapters such as Cloudflare WARP (172.16.x) are unreachable from the phone
    .sort((a, b) => rank(a) - rank(b))
}

// Pairing challenge, contract B in mobile/API.md.
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const codeShape = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/
export const pairLife = 300_000
let challenges = 0
export type PairEvent = { id: number; status: 'paired' | 'locked' }
type Reply = { status: number; body: Record<string, string> }
// Each phone that pairs gets a token of its own (checklist #9), which works for 30 days and can be revoked alone.
// Only its SHA-256 is kept, so the saved list can't be used to sign in. The manual token in settings stays one
// shared token, for a phone set up by hand.
export type Device = { id: string; hash: string; created: number; expires: number; used?: number }
export const deviceLife = 30 * 86_400_000
const digest = (token: string) => createHash('sha256').update(token).digest()

// Validated inputs only: code matches codeShape and host comes from the socket.
const landing = (host: string, code: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pair with Medusa</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#080e0b;color:#fff;font:16px/1.5 system-ui,sans-serif}
main{width:min(360px,100% - 48px);text-align:center}h1{font:400 28px/1.2 Georgia,serif;margin:0 0 8px}p{color:#c4c5c4;margin:0 0 16px}
code{display:block;margin:0 0 16px;font:600 32px/1.2 ui-monospace,monospace;letter-spacing:.2em}
a{display:block;padding:14px;border-radius:12px;background:#b2f0cb;color:#080e0b;font-weight:600;text-decoration:none}
small{display:block;margin-top:16px;color:#c4c5c4}</style></head>
<body><main><h1>Pair with Medusa</h1><p>Desktop ${host}</p><code>${code}</code>
<a href="intent://pair?host=${host}&amp;code=${code}#Intent;scheme=medusa;package=dev.medusa.remote;end">Open Medusa</a>
<small>No button? Open the Medusa app, choose Pair, and enter the address and code above.</small></main></body></html>`

// How long GET /api/state?since=<rev> holds a request open when nothing has changed.
export const holdFor = 25_000
// Open event streams and long-polls together. A phone holds one; a few more cover a reconnect racing the old one.
export const maxHeld = 16
// An action body: room for 3 files of 10 MB as base64 plus the goal.
export const actionLimit = 40e6
const hearBytes = hearLimit * 2
// What a phone shows of one task's diff.
export const diffLimit = 60_000

export class Remote {
  server?: Server
  // Open event streams, each with the `rev` it last received.
  clients = new Map<ServerResponse, number>()
  // Long-polls (GET /api/state?since=<rev>) waiting for the next change: called on every push, on timeout and with
  // 'off' when the remote stops.
  waiters = new Set<(why?: 'push' | 'timeout' | 'off') => void>()
  timer?: NodeJS.Timeout
  // `rev` counts snapshots whose content changed; `last` is the content it was counted for. It starts from the clock
  // when the remote is switched on (a per-boot epoch), so a `since` a phone kept from before a restart never equals
  // the new count and is answered at once rather than held with stale data.
  rev = Date.now()
  last = ''
  challenge?: { id: number; code: string; expires: number; misses: number }
  // Paired phones, and a callback that saves the list whenever it changes (a pairing, a revoke, a day's first use).
  devices: Device[] = []
  onDevices: (d: Device[]) => void = () => {}
  // The open sockets of each paired phone, so revoking one cuts its event stream and keep-alive at once.
  sockets = new Map<Socket, string>()
  constructor(
    public state: () => State,
    public act: (op: string, data: any) => Promise<unknown>,
    public token: string,
    public onPair: (e: PairEvent) => void = () => {},
    public hear: (pcm: Float32Array) => Promise<string> = async () => {
      throw Error('Voice typing is not set up on this PC')
    },
    public pool?: () => PoolSnapshot | undefined,
  ) {}
  // A new code replaces the previous one at once.
  issuePair() {
    const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
    this.challenge = { id: ++challenges, code, expires: Date.now() + pairLife, misses: 0 }
    return { id: this.challenge.id, code, expires: this.challenge.expires }
  }
  // Synchronous from check to consume, so two exchanges can never both succeed.
  consumePair(code: unknown): Reply {
    if (typeof code !== 'string' || !codeShape.test(code)) return { status: 400, body: { error: 'invalid_request' } }
    const c = this.challenge
    if (!c || Date.now() >= c.expires) {
      this.challenge = undefined
      return { status: 410, body: { error: 'code_expired' } }
    }
    if (timingSafeEqual(Buffer.from(code), Buffer.from(c.code))) {
      this.challenge = undefined
      const token = randomBytes(24).toString('hex')
      const now = Date.now()
      this.devices = [...this.devices.filter((d) => d.expires > now), { id: randomUUID(), hash: digest(token).toString('hex'), created: now, expires: now + deviceLife }]
      this.onDevices(this.devices)
      this.onPair({ id: c.id, status: 'paired' })
      return { status: 200, body: { token } }
    }
    if (++c.misses < 5) return { status: 401, body: { error: 'invalid_code' } }
    this.challenge = undefined
    this.onPair({ id: c.id, status: 'locked' })
    return { status: 429, body: { error: 'too_many_attempts' } }
  }
  // The snapshot as sent: its JSON with `rev` added at the end. `rev` only moves when the content changed, so a
  // phone can tell a new snapshot from a repeat and a long-poll never wakes for nothing.
  body() {
    const core = JSON.stringify(snapshot(this.state(), this.pool?.()))
    if (core !== this.last) {
      this.last = core
      this.rev++
    }
    return core.slice(0, -1) + ',"rev":' + this.rev + '}'
  }
  // Who a request is: 'manual' for the shared token, a paired phone's id, or undefined. An expired phone is no one.
  authorized(header: string | undefined, query: string | null) {
    const raw = (header?.replace(/^Bearer /, '') || query || '').trim()
    const given = Buffer.from(raw)
    const want = Buffer.from(this.token)
    if (given.length === want.length && timingSafeEqual(given, want)) return 'manual'
    const hash = digest(raw)
    const now = Date.now()
    const d = this.devices.find((d) => timingSafeEqual(Buffer.from(d.hash, 'hex'), hash))
    if (!d || d.expires <= now) return undefined
    // Saved at most once an hour, since every request passes here.
    if (!d.used || now - d.used > 3_600_000) {
      d.used = now
      this.onDevices(this.devices)
    }
    return d.id
  }
  // Signs one paired phone out: its token stops working and its open connections close now.
  revoke(id: string) {
    const before = this.devices.length
    this.devices = this.devices.filter((d) => d.id !== id)
    if (this.devices.length === before) return false
    for (const [socket, owner] of this.sockets) if (owner === id) socket.destroy()
    this.onDevices(this.devices)
    return true
  }
  private connections = new Set<Socket>()
  private pending = false
  private seen = new Map<string, number>()
  start(on = port, secure?: SecureLink) {
    if (this.server) return Promise.resolve()
    const peerAllowed = secure && subnet(secure.network)
    const counts = new Map<string, number>()
    let resetAt = Date.now() + 60000
    const handle: RequestListener = (req, res) => {
      const send = (code: number, body: unknown, headers = {}) => {
        res.writeHead(code, { 'content-type': 'application/json', ...headers })
        res.end(JSON.stringify(body))
      }
      // A phone may still hold a keep-alive connection to a server that was switched off or got a new token.
      if (this.server !== server) return send(503, { error: 'Phone remote is off' }, { connection: 'close' })
      let url: URL
      try {
        url = new URL(req.url || '/', 'http://x')
      } catch {
        return send(400, { error: 'Bad request' }, { connection: 'close' })
      }
      if (secure) {
        if (!secure.valid()) return send(503, { error: 'Network approval expired' })
        if (req.headers.origin || req.headers.host !== secure.network.address + ':' + req.socket.localPort)
          return send(403, { error: 'Use the paired app' })
        if (Date.now() >= resetAt) { counts.clear(); resetAt = Date.now() + 60000 }
        const pairing = url.pathname === '/api/pair'
        const key = req.socket.remoteAddress + (pairing ? '/pair' : '')
        const count = (counts.get(key) || 0) + 1
        if (count > (pairing ? 10 : 240) || counts.size >= 2048) return send(429, { error: 'Slow down' }, {connection:'close'})
        counts.set(key, count)
      }
      const fresh = { 'cache-control': 'no-store' }
      // Public pairing routes. GET never checks the code, so link previews can't redeem or probe it.
      if (!secure && req.method === 'GET' && url.pathname === '/pair') {
        const codes = url.searchParams.getAll('code')
        if (codes.length !== 1 || !codeShape.test(codes[0]))
          return send(400, { error: 'invalid_request' }, fresh)
        const host = req.socket.localAddress?.replace(/^::ffff:/, '') + ':' + req.socket.localPort
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
          'content-security-policy':
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        })
        return res.end(landing(host, codes[0]))
      }
      if (req.method === 'POST' && url.pathname === '/api/pair') {
        if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json')
          return send(415, { error: 'unsupported_media_type' }, fresh)
        if (Number(req.headers['content-length']) > 1024)
          return send(413, { error: 'body_too_large' }, { ...fresh, connection: 'close' })
        const chunks: Buffer[] = []
        let size = 0
        req.on('data', (d: Buffer) => {
          size += d.length
          if (size <= 1024) chunks.push(d)
          else if (size > 65536) req.destroy()
        })
        req.on('end', async () => {
          if (size > 1024) return send(413, { error: 'body_too_large' }, fresh)
          let code: unknown, verify: unknown
          try {
            const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            code = payload?.code
            verify = payload?.verify
          } catch {}
          if (secure && this.challenge && code === this.challenge.code && Date.now() < this.challenge.expires) {
            if (typeof verify !== 'string' || !/^\d{6}$/.test(verify)) return send(400, {error:'verification_required'}, fresh)
            if (this.pending) return send(409, {error:'approval_pending'}, fresh)
            const challenge = this.challenge
            this.pending = true
            let ok = false
            try { ok = await secure.approve(req.socket.remoteAddress!, verify) }
            catch { /* closing the dialog denies access */ }
            finally { this.pending = false }
            if (!ok || this.challenge !== challenge || this.server !== server || !secure.valid() || res.destroyed)
              return send(403, {error:'approval_denied'}, fresh)
          }
          const r = this.consumePair(code)
          send(r.status, r.body, fresh)
        })
        return
      }
      // Only the events stream takes the token in the URL (EventSource cannot set headers).
      const query = !secure && url.pathname === '/api/events' ? url.searchParams.get('token') : null
      const who = this.authorized(req.headers.authorization, query)
      if (secure && (who === 'manual' || !req.headers.authorization?.startsWith('Bearer ') || url.searchParams.has('token'))) return send(401, { error: 'Pair again' })
      if (!who) return send(401, { error: 'Pair this phone again from Medusa settings' })
      if (who !== 'manual' && !this.sockets.has(req.socket)) {
        this.sockets.set(req.socket, who)
        req.socket.once('close', () => this.sockets.delete(req.socket))
      }
      const held = (url.pathname === '/api/events' || url.searchParams.has('since')) && this.clients.size + this.waiters.size >= maxHeld
      if (req.method === 'GET' && held) return send(503, { error: 'Too many open connections' }, { connection: 'close' })
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const json = { 'content-type': 'application/json', 'cache-control': 'no-store' }
        const body = this.body()
        const since = url.searchParams.get('since')
        // Long-poll: a phone that already has `since` waits here until the next change, or holdFor at most.
        if (since === null || !/^\d{1,15}$/.test(since) || Number(since) !== this.rev) {
          res.writeHead(200, json)
          return res.end(body)
        }
        const wake = (why: 'push' | 'timeout' | 'off' = 'push') => {
          if (why === 'push' && this.rev === Number(since)) return
          clearTimeout(timer)
          this.waiters.delete(wake)
          if (res.writableEnded || res.destroyed) return
          if (why === 'off') {
            res.writeHead(503, { ...json, connection: 'close' })
            return res.end(JSON.stringify({ error: 'Phone remote is off' }))
          }
          res.writeHead(200, json)
          res.end(this.body())
        }
        const timer = setTimeout(() => wake('timeout'), holdFor)
        this.waiters.add(wake)
        req.on('close', () => {
          clearTimeout(timer)
          this.waiters.delete(wake)
        })
        return
      }
      // One task's changes, asked for when the phone opens them: diffs never ride in the snapshot.
      if (req.method === 'GET' && url.pathname === '/api/diff') {
        const run = projectRuns(this.state()).find((r) => r.id === url.searchParams.get('run'))
        const task = run?.tasks.find((t) => t.id === url.searchParams.get('task'))
        if (!task) return send(404, { error: 'Task not found' }, fresh)
        const diff = task.diff ?? ''
        return send(200, { diff: diff.slice(0, diffLimit), cut: diff.length > diffLimit }, fresh)
      }
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        })
        res.write('data: ' + this.body() + '\n\n')
        const ping = setInterval(() => res.write(': ping\n\n'), 15000)
        this.clients.set(res, this.rev)
        req.on('close', () => {
          clearInterval(ping)
          this.clients.delete(res)
        })
        return
      }
      // Voice typing: the phone's recording (16 kHz mono 16-bit, raw) in, what was said out.
      if (req.method === 'POST' && url.pathname === '/api/hear') {
        const tooLong = () => send(413, { error: 'Recording too long' }, { connection: 'close' })
        if (Number(req.headers['content-length']) > hearBytes) return tooLong()
        const chunks: Buffer[] = []
        let size = 0
        req.on('data', (d: Buffer) => {
          size += d.length
          if (size <= hearBytes) return void chunks.push(d)
          req.removeAllListeners('data').removeAllListeners('end')
          tooLong()
          req.destroy()
        })
        req.on('end', async () => {
          try {
            send(200, { text: await this.hear(fromInt16(Buffer.concat(chunks))) })
          } catch (e: any) {
            send(500, { error: e?.message || String(e) })
          }
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/action') {
        const tooLarge = () => send(413, { error: 'Request too large' }, { connection: 'close' })
        if (Number(req.headers['content-length']) > actionLimit) return tooLarge()
        let body = ''
        req.setEncoding('utf8')
        req.on('data', (d) => {
          body += d
          if (body.length > actionLimit) {
            req.removeAllListeners('data').removeAllListeners('end')
            tooLarge()
            req.destroy()
          }
        })
        req.on('end', async () => {
          try {
            let data: any
            try {
              data = JSON.parse(body || '{}')
            } catch {
              throw Error('Unreadable request')
            }
            // Only a plain object with a known op reaches the engine: null, arrays and numbers are refused here.
            if (!data || typeof data !== 'object' || Array.isArray(data) || !ops.includes(data.op)) throw Error('Unknown action')
            // Full access is only turned on at the PC (checklist #8); the phone may still lower it.
            if (data.op === 'access' && data.level === 'full') throw Error('Turn on Full access on your PC')
            if (data.op.startsWith('pool')) {
              const pool = this.pool?.()
              if (
                !pool ||
                typeof data.root !== 'string' ||
                data.root !== this.state().root ||
                !Number.isSafeInteger(data.revision) ||
                data.revision !== pool.revision
              )
                throw Error('Team workspace changed. Review the latest pool first.')
              const job = typeof data.id === 'string' && data.id ? pool.jobs.find((j) => j.id === data.id) : undefined
              if (
                (data.op === 'poolPause' && !pool.sharing) ||
                (data.op === 'poolAccept' && !job?.canAccept) ||
                (data.op === 'poolApprove' && !(pool.canApprove && job?.canApprove)) ||
                (data.op === 'poolRelease' && !job?.canRelease) ||
                (data.op === 'poolAnswer' && !job?.canAnswer)
              )
                throw Error('Team action unavailable')
              if (
                data.op === 'poolAnswer' &&
                (typeof data.answer !== 'string' || !data.answer.trim() || Buffer.byteLength(data.answer) > poolAnswerMaxBytes)
              )
                throw Error('Enter a non-empty answer up to 24 KiB.')
            }
            if (secure) {
              if (!secure.valid() || this.server !== server || !this.devices.some(d => d.id === who && d.expires > Date.now()))
                return send(401, {error:'Pair again'})
              const key = req.headers['x-medusa-request']
              if (typeof key !== 'string' || !/^[a-f0-9]{32}$/.test(key)) return send(400, {error:'Missing request ID'})
              const id = who + ':' + key
              for (const [k, until] of this.seen) if (until <= Date.now()) this.seen.delete(k)
              if (this.seen.has(id)) return send(409, {error:'Duplicate action'})
              if (this.seen.size >= 4096) return send(429, {error:'Too many actions'})
              this.seen.set(id, Date.now() + 300000)
            }
            const result: any = await this.act(data.op, data)
            // A note is what the phone says instead of its own "done" line ("Confirm on your PC").
            send(200, typeof result?.note === 'string' ? { ok: true, note: result.note } : { ok: true })
          } catch (e: any) {
            send(400, { error: e?.message || String(e) })
          }
        })
        return
      }
      send(404, { error: 'Not found' })
    }
    // The legacy HTTP fixture is restricted to loopback. The app always supplies a TLS link.
    const server = secure ? httpsServer({
      key: secure.key, cert: secure.cert, minVersion: 'TLSv1.2', handshakeTimeout: 5000,
    }, handle) : createServer(handle)
    server.maxConnections = 48
    server.headersTimeout = 10000
    server.requestTimeout = 30000
    server.on('connection', (socket: Socket) => {
      if (secure ? !secure.valid() || !peerAllowed!(socket.remoteAddress || '') : !reaches(socket.remoteAddress, socket.localAddress))
        return socket.destroy()
      if (secure) {
        this.connections.add(socket)
        socket.once('close', () => this.connections.delete(socket))
      }
    })
    this.server = server
    return new Promise<void>((ok, fail) => {
      this.server!.once('error', (e) => {
        this.server = undefined
        fail(e)
      })
      this.server!.listen(on, secure?.network.address ?? '127.0.0.1', () => ok())
    })
  }
  stop() {
    this.challenge = undefined
    for (const wake of [...this.waiters]) wake('off')
    for (const c of this.clients.keys()) c.end()
    this.clients.clear()
    for (const socket of this.connections) socket.destroy()
    this.connections.clear()
    this.server?.close()
    this.server = undefined
  }
  // Throttled to one push per 250 ms however often the engine changes, so a ticked step reaches a connected phone
  // within about a quarter second; a push whose snapshot did not change sends nothing.
  push() {
    if ((!this.clients.size && !this.waiters.size) || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      const body = this.body()
      for (const wake of [...this.waiters]) wake()
      const line = 'data: ' + body + '\n\n'
      for (const [c, rev] of this.clients) {
        if (rev === this.rev) continue
        this.clients.set(c, this.rev)
        // A phone that stops reading is dropped; it reconnects and gets a fresh snapshot.
        if (c.writableNeedDrain || !c.write(line)) c.destroy()
      }
    }, 250)
  }
}
