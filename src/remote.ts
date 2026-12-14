import { createServer, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { timingSafeEqual } from 'node:crypto'
import { reasonUnavailable, remaining, type State } from './types'

// Phone remote over the local network. Contract: mobile/API.md.
export const port = 47821
export const ops = ['start', 'pause', 'resume', 'cancel', 'merge', 'refresh']

// Only the selected repository is visible to the phone.
export const projectRuns = (s: State) => s.runs.filter((r) => r.root === s.root)

export function snapshot(s: State) {
  const runs = projectRuns(s)
  const ids = new Set(runs.map((r) => r.id))
  return {
    app: 'Medusa',
    version: 1,
    root: s.root,
    refreshing: s.refreshing,
    agents: s.profiles
      .filter((p) => s.settings.enabled.includes(p.id))
      .map((p) => {
        const q = s.probes[p.provider]
        const status = reasonUnavailable(p, q, s.settings.reserve)
        return {
          id: p.id,
          provider: p.provider,
          label: p.label,
          model: p.model,
          ready: !status,
          status: status || 'Ready',
          left: q ? remaining(q.limits) : null,
        }
      }),
    runs: runs.slice(0, 20).map((r) => ({
      id: r.id,
      goal: r.goal,
      status: r.status,
      created: r.created,
      branch: r.branch,
      tasks: r.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        worker: r.profiles.find((p) => p.id === t.worker)?.provider,
        skill: t.skill,
        attempts: t.attempts,
        started: t.started,
      })),
    })),
    events: s.events
      .filter((e) => ids.has(e.run))
      .slice(0, 40)
      .reverse(),
  }
}

export function addresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => n!.address + ':' + port)
}

export class Remote {
  server?: Server
  clients = new Set<ServerResponse>()
  timer?: NodeJS.Timeout
  constructor(
    public state: () => State,
    public act: (op: string, data: any) => Promise<unknown>,
    public token: string,
  ) {}
  authorized(header: string | undefined, query: string | null) {
    const given = Buffer.from((header?.replace(/^Bearer /, '') || query || '').trim())
    const want = Buffer.from(this.token)
    return given.length === want.length && timingSafeEqual(given, want)
  }
  start(on = port) {
    if (this.server) return Promise.resolve()
    this.server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://x')
      const send = (code: number, body: unknown) => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body))
      }
      if (!this.authorized(req.headers.authorization, url.searchParams.get('token')))
        return send(401, { error: 'Pair with the token shown in Medusa settings' })
      if (req.method === 'GET' && url.pathname === '/api/state')
        return send(200, snapshot(this.state()))
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        })
        res.write('data: ' + JSON.stringify(snapshot(this.state())) + '\n\n')
        const ping = setInterval(() => res.write(': ping\n\n'), 15000)
        this.clients.add(res)
        req.on('close', () => {
          clearInterval(ping)
          this.clients.delete(res)
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/action') {
        let body = ''
        req.setEncoding('utf8')
        req.on('data', (d) => {
          body += d
          if (body.length > 65536) req.destroy()
        })
        req.on('end', async () => {
          try {
            const data = JSON.parse(body || '{}')
            if (!ops.includes(data.op)) throw Error('Unknown action')
            await this.act(data.op, data)
            send(200, { ok: true })
          } catch (e: any) {
            send(400, { error: e?.message || String(e) })
          }
        })
        return
      }
      send(404, { error: 'Not found' })
    })
    return new Promise<void>((ok, fail) => {
      this.server!.once('error', (e) => {
        this.server = undefined
        fail(e)
      })
      this.server!.listen(on, '0.0.0.0', () => ok())
    })
  }
  stop() {
    for (const c of this.clients) c.end()
    this.clients.clear()
    this.server?.close()
    this.server = undefined
  }
  // Throttled to one push per 250 ms however often the engine changes.
  push() {
    if (!this.clients.size || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      const line = 'data: ' + JSON.stringify(snapshot(this.state())) + '\n\n'
      // A phone that stops reading is dropped; it reconnects and gets a fresh snapshot.
      for (const c of this.clients) if (c.writableNeedDrain || !c.write(line)) c.destroy()
    }, 250)
  }
}
