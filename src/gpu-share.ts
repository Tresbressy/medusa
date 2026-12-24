// Share my GPU (checklist #32): friends run open models on this PC's graphics card, through their own Medusa.
// A small gateway sits in front of the local Ollama. It listens on this PC's Tailscale address only, so nothing on the
// home network or the internet can reach it, and Tailscale encrypts the traffic between the two PCs. Ollama itself
// has no sign-in and can pull or delete models, so it is never opened: a friend can list the shared models and ask
// one of them, and nothing else. Requests run one at a time, and each friend has a daily number of requests.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const sharePort = 47822
export const ollamaUrl = 'http://127.0.0.1:11434'
export type Guest = { id: string; name: string; hash: string; created: number; cap: number; day?: string; used?: number; last?: number }
export type Share = { on: boolean; models: string[]; guests: Guest[] }
export const noShare: Share = { on: false, models: [], guests: [] }

export const modelShape = /^[a-zA-Z0-9~][\w.:/-]{0,100}$/
// Tailscale gives every PC an address in 100.64.0.0/10.
export const tailscaleIP = (ip = '') => /^(::ffff:)?100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/i.test(ip)
// Some internet providers hand out the same range, so the network adapter has to be Tailscale's too.
export function tailscaleAddress(nets: ReturnType<typeof networkInterfaces> = networkInterfaces()) {
  for (const [name, list] of Object.entries(nets))
    if (/tailscale/i.test(name))
      for (const n of list ?? []) if (n.family === 'IPv4' && tailscaleIP(n.address)) return n.address
}

const digest = (key: string) => createHash('sha256').update(key).digest()
export const today = (now = new Date()) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-')
const midnight = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
export const usedToday = (g: Guest, now = new Date()) => (g.day === today(now) ? (g.used ?? 0) : 0)

// A friend's place: only the SHA-256 of the key is kept, so the key is shown once, inside the invite.
export function newGuest(name: string, cap: number): { guest: Guest; key: string } {
  const label = name.replace(/\s+/g, ' ').trim()
  if (!label || label.length > 40) throw Error('Give your friend a name of up to 40 characters')
  if (!Number.isInteger(cap) || cap < 1 || cap > 100_000) throw Error('Give a daily limit from 1 to 100,000 requests')
  const key = randomBytes(32).toString('base64url')
  return { key, guest: { id: randomBytes(8).toString('hex'), name: label, hash: digest(key).toString('hex'), created: Date.now(), cap } }
}

// The models Ollama has on this PC. Its cloud models are left out: they would run on the owner's Ollama account.
export type LocalModel = { name: string; size: number }
export async function localModels(base = ollamaUrl): Promise<LocalModel[]> {
  const r = await fetch(base + '/api/tags', { signal: AbortSignal.timeout(4000), redirect: 'error' })
  if (!r.ok) throw Error('Ollama did not answer')
  const list: any[] = (await r.json())?.models ?? []
  return list
    .filter((m) => modelShape.test(m?.name) && !m.remote_host && !m.remote_model && !/[-:]cloud$/.test(m.name))
    .map((m) => ({ name: m.name, size: Number(m.size) || 0 }))
}

const maxBody = 16_000_000
const maxWaiting = 8 // more than this and a friend is told to try again, so nothing piles up behind the owner's back

export class GpuShare {
  server?: Server
  address?: string
  private line: (() => void)[] = []
  private working = false
  private active = new Map<AbortController, string>()
  // `peer` decides which addresses may connect; tests on one machine pass their own.
  constructor(
    private share: () => Share,
    private changed: () => void,
    private base = ollamaUrl,
    private peer: (ip?: string) => boolean = tailscaleIP,
  ) {}
  get port() {
    const a = this.server?.address()
    return a && typeof a === 'object' ? a.port : sharePort
  }
  async start(address: string, port = sharePort) {
    if (this.server && this.address === address) return
    this.stop()
    const server = createServer((req, res) => {
      this.handle(req, res).catch(() => (res.headersSent ? res.destroy() : say(res, 500, 'Something went wrong on the sharing PC')))
    })
    server.maxConnections = 64
    await new Promise<void>((ok, no) => server.once('error', no).listen(port, address, () => (server.off('error', no), ok())))
    server.on('error', () => {})
    this.server = server
    this.address = address
  }
  stop() {
    for (const c of this.active.keys()) c.abort()
    this.server?.close()
    this.server?.closeAllConnections()
    this.server = this.address = undefined
  }
  // Removing a friend also stops the request they have running.
  drop(id: string) {
    for (const [c, guest] of this.active) if (guest === id) c.abort()
  }
  private guest(req: IncomingMessage) {
    const key = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
    if (!key) return
    const got = digest(key)
    return this.share().guests.find((g) => timingSafeEqual(Buffer.from(g.hash, 'hex'), got))
  }
  private turn(signal: AbortSignal) {
    return new Promise<void>((ok, no) => {
      if (!this.working) return (this.working = true), ok()
      const go = () => (signal.removeEventListener('abort', gone), ok())
      const gone = () => ((this.line = this.line.filter((f) => f !== go)), no(Error('gone')))
      this.line.push(go)
      signal.addEventListener('abort', gone, { once: true })
    })
  }
  private next() {
    const go = this.line.shift()
    if (go) go()
    else this.working = false
  }
  private async handle(req: IncomingMessage, res: ServerResponse) {
    if (!this.peer(req.socket.remoteAddress)) return void req.socket.destroy()
    const who = this.guest(req)
    if (!who) return say(res, 401, 'This invite no longer works. Ask your friend for a new one.')
    const path = (req.url ?? '').split('?')[0]
    const models = this.share().models
    if (req.method === 'GET' && path === '/v1/models')
      return send(res, 200, {
        object: 'list',
        data: models.map((id) => ({ id, object: 'model', owned_by: 'medusa' })),
        medusa: { limit: who.cap, remaining: Math.max(0, who.cap - usedToday(who)), resetsAt: midnight() },
      })
    if (req.method !== 'POST' || path !== '/v1/responses') return say(res, 404, 'Not shared')
    const body = await read(req)
    if (!body) return say(res, 413, 'That request is too large to share')
    let ask: any
    try {
      ask = JSON.parse(body.toString('utf8'))
    } catch {
      return say(res, 400, 'Not a request')
    }
    if (!ask || typeof ask !== 'object' || !models.includes(ask.model)) return say(res, 404, 'Your friend does not share that model')
    if (this.line.length >= maxWaiting) return say(res, 503, 'Your friend’s PC is busy. Try again in a few minutes.')
    const c = new AbortController()
    res.on('close', () => c.abort())
    this.active.set(c, who.id)
    try {
      await this.turn(c.signal)
    } catch {
      this.active.delete(c)
      return void res.destroy()
    }
    try {
      // Read again after the wait: the friend may have been removed, or used up the day, meanwhile.
      const g = this.share().guests.find((x) => x.id === who.id)
      if (!g || c.signal.aborted) return void res.destroy()
      if (usedToday(g) >= g.cap) return say(res, 429, 'Usage limit reached: your requests for today on your friend’s PC are used up')
      g.used = usedToday(g) + 1
      g.day = today()
      g.last = Date.now()
      this.changed()
      const up = await fetch(this.base + '/v1/responses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...ask, store: false }),
        signal: c.signal,
        redirect: 'error',
      }).catch(() => undefined)
      if (!up) return c.signal.aborted ? void res.destroy() : say(res, 502, 'Ollama is not running on your friend’s PC')
      res.writeHead(up.status, { 'content-type': up.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' })
      if (up.body) await pipeline(Readable.fromWeb(up.body as any), res).catch(() => {})
      else res.end()
    } finally {
      this.active.delete(c)
      this.next()
    }
  }
}
function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
const say = (res: ServerResponse, status: number, message: string) => send(res, status, { error: { message, type: 'medusa_share' } })
async function read(req: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > maxBody) return
    parts.push(part)
  }
  return Buffer.concat(parts)
}
