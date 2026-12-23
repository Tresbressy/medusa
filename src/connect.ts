// Other apps use Medusa: one MCP server that every connected editor and agent shares, on this PC only (127.0.0.1).
// It is off until the person turns it on. Each app gets a key of its own, kept in a file only this account can read
// (never in the other app's settings), and reaches the server through the small bridge in connect-bridge.ts, so any
// app that can start an MCP server by command can connect.
//
// What an app may do: look at the runs of the open project, ask for a new one, and pause, resume or stop the ones it
// asked for. The person answers each request for a run on the PC. Approving a plan or a patch, merging, settings and
// Full access have no tool here, so nothing an app says can stand in for the person.
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serveRpc } from './browser-mcp'
import { progress, progressLabel, redact, step } from './checklist'
import type { Run, State } from './types'

// An app the person set up. `app` is its name in apps.ts; `seen` is the last sign of life from its bridge.
// The key is made anew each time the server opens and is never saved with the rest.
export type Connection = { app: string; key: string; seen?: number; used?: number }
// What the views and the phone show of one: never its key.
export type ConnectedApp = { app: string; live: boolean; used: number | null }

export const GOAL = 2000 // the longest goal an app may ask for: the person reads all of it before saying yes
export const HOLD = 45_000 // below the 60 s most MCP clients wait for an answer
export const DIFF = 12_000
const ALIVE = 45_000 // the bridge says hello every 20 s while its app runs
const COOL = 60_000 // after "Not now", the same app can't ask again at once

// The goal exactly as the person will read it: no invisible or direction-changing characters, and no run of empty
// lines that could push a part of it out of sight.
export const plain = (goal: string) =>
  goal
    .replace(/\r\n?/g, '\n')
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : c === '\t' ? ' ' : ''))
    .replace(/[^\S\n]{3,}/g, '  ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const newKey = () => randomBytes(24).toString('base64url')
export type Hooks = {
  state: () => State
  busy: () => boolean
  // Asks the person on the PC, and starts the run on their yes. Resolves to its id, or undefined for a no.
  start: (app: string, goal: string) => Promise<string | undefined>
  control: (action: 'pause' | 'resume' | 'stop', run: Run) => void
  save: (list: { app: string; used?: number }[]) => void
  changed: () => void
}
export class Connect {
  list: Connection[] = []
  server?: Awaited<ReturnType<typeof serveRpc>>
  private watching = new Set<() => void>()
  private asking = new Map<string, Promise<string>>() // requests the person hasn't answered, by app
  private refused = new Map<string, number>()
  private timer?: NodeJS.Timeout
  constructor(
    private dir: string,
    private on: Hooks,
    private now = Date.now,
  ) {}
  load(saved: { app: string; used?: number }[]) {
    this.list = saved.map(({ app, used }) => ({ app, used, key: newKey() }))
  }
  private save = () => this.on.save(this.list.map(({ app, used }) => ({ app, used })))
  file = (app: string) => join(this.dir, app.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.json')
  apps(): ConnectedApp[] {
    return this.list.map((c) => ({ app: c.app, live: !!this.server && !!c.seen && this.now() - c.seen < ALIVE, used: c.used ?? null }))
  }
  async open() {
    if (this.server) return
    this.server = await serveRpc(
      (key) => this.list.some((c) => c.key === key),
      (key, m) => this.answer(this.list.find((c) => c.key === key)!, m),
    )
    for (const c of this.list) {
      c.key = newKey()
      this.write(c)
    }
    let was = ''
    this.timer = setInterval(() => {
      const is = JSON.stringify(this.apps().map((a) => a.live))
      if (is !== was) this.on.changed()
      was = is
    }, 15_000)
    this.timer.unref?.()
  }
  // Off: nothing listens any more and no key is left on disk, so a bridge that still runs finds nothing to talk to.
  async close() {
    clearInterval(this.timer)
    for (const c of this.list) rmSync(this.file(c.app), { force: true })
    for (const wake of [...this.watching]) wake()
    const server = this.server
    this.server = undefined
    await server?.close()
  }
  private write(c: Connection) {
    if (!this.server) return
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(this.file(c.app), JSON.stringify({ port: this.server.port, key: c.key }), { mode: 0o600 })
    chmodSync(this.file(c.app), 0o600) // a file that was already there keeps its old mode otherwise
  }
  add(app: string) {
    this.list = [...this.list.filter((c) => c.app !== app), { app, key: newKey() }]
    this.save()
    this.write(this.list.at(-1)!)
    this.on.changed()
  }
  remove(app: string) {
    this.list = this.list.filter((c) => c.app !== app)
    rmSync(this.file(app), { force: true })
    this.save()
    this.on.changed()
  }
  // Called whenever the engine changes something: lets go of every medusa_status that waits for it.
  push() {
    for (const wake of [...this.watching]) wake()
  }
  private runs = () => this.on.state().runs.filter((r) => r.root === this.on.state().root)
  private find(id: unknown) {
    const r = this.runs().find((x) => x.id === id)
    if (!r) throw Error('No run ' + String(id).slice(0, 40) + ' in the open project. Call medusa_status for the list.')
    return r
  }
  async answer(c: Connection, m: any): Promise<object | undefined> {
    const first = !this.apps().find((a) => a.app === c.app)?.live
    c.seen = this.now()
    if (first) this.on.changed()
    if (m?.method === 'ping') return { jsonrpc: '2.0', id: m.id, result: {} }
    if (m?.method !== 'tools/call') return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32601, message: 'Method not found' } }
    const text = async () => {
      const a = m.params?.arguments ?? {}
      switch (m.params?.name) {
        case 'medusa_status':
          return this.status(c, a.run, a.wait === true)
        case 'medusa_start':
          return this.start(c, a.goal)
        case 'medusa_control':
          return this.control(c, a.run, a.action)
        case 'medusa_diff':
          return this.diff(a.run, a.step, Number(a.part) || 1)
      }
      throw Error('Unknown tool')
    }
    c.used = this.now()
    this.save()
    const body = await text().then(
      (t) => ({ content: [{ type: 'text', text: redact(t) }] }),
      (e) => ({ content: [{ type: 'text', text: redact((e as Error).message || String(e)) }], isError: true }),
    )
    this.on.changed()
    return { jsonrpc: '2.0', id: m.id, result: body }
  }
  // What a waiting app is woken for: a new state, a step done or stuck. Not every line an agent prints.
  private mark = (c: Connection, runs: Run[]) =>
    JSON.stringify([this.asking.has(c.app), runs.map((r) => [r.id, r.status, r.awaiting, r.tasks.map((t) => t.status)])])
  private async status(c: Connection, id: unknown, wait: boolean) {
    const pick = () => (id === undefined || id === '' ? this.runs().slice(0, 5) : [this.find(id)])
    const moving = () => this.asking.has(c.app) || pick().some((r) => ['planning', 'active', 'testing'].includes(r.status))
    if (wait && moving()) {
      const was = this.mark(c, pick())
      // The project may be switched meanwhile, and the run is then no longer there to look at.
      const changed = () => {
        try {
          return !this.server || this.mark(c, pick()) !== was
        } catch {
          return true
        }
      }
      await new Promise<void>((done) => {
        const end = () => {
          clearTimeout(timer)
          this.watching.delete(wake)
          done()
        }
        const wake = () => changed() && end()
        const timer = setTimeout(end, HOLD)
        this.watching.add(wake)
      })
    }
    const s = this.on.state()
    if (!s.root) return 'No project is open in Medusa. Ask the person to choose one there.'
    const lines = ['Project ' + s.root]
    if (this.asking.has(c.app)) lines.push('Your request for a run waits for the person in Medusa.')
    const runs = pick()
    if (!runs.length) lines.push('No runs yet.')
    for (const r of runs) {
      const note = r.awaiting === 'plan' ? 'the person has to approve the plan in Medusa' : r.status === 'ready' ? 'the person can review and merge it in Medusa' : r.note
      lines.push(`${r.id} ${r.status}${r.tasks.length ? ' (' + progressLabel(progress(r)) + ')' : ''}: ${r.goal.replace(/\s+/g, ' ').slice(0, 120)}${note ? '. ' + note : ''}`)
      if (id === undefined || id === '') continue
      for (const t of r.tasks) {
        const x = step(r, t)
        lines.push(`- ${t.id} ${t.status}: ${t.title}${x.agent ? ' [' + x.agent + ']' : ''}${x.reason || x.result || x.step ? '. ' + (x.reason || x.result || x.step) : ''}`)
      }
    }
    return lines.join('\n')
  }
  private async start(c: Connection, raw: unknown) {
    const goal = plain(typeof raw === 'string' ? raw : '')
    if (!goal) throw Error('Give the goal')
    if (goal.length > GOAL) throw Error('Give the goal in under ' + GOAL + ' characters')
    if (!this.on.state().root) throw Error('No project is open in Medusa. Ask the person to choose one there.')
    if (this.asking.size) throw Error('Medusa is still asking the person about another run')
    if (this.on.busy()) throw Error('Medusa is busy with a run. Wait for it with medusa_status.')
    if (this.now() - (this.refused.get(c.app) ?? -COOL) < COOL) throw Error('The person said no a moment ago. Ask them before you try again.')
    const asked = this.on
      .start(c.app, goal)
      .then((id) => {
        if (id) return 'Started run ' + id + '. Follow it with medusa_status and wait.'
        this.refused.set(c.app, this.now())
        return 'The person chose not to start it.'
      })
      .finally(() => {
        this.asking.delete(c.app)
        this.push()
      })
    this.asking.set(c.app, asked)
    let timer: NodeJS.Timeout | undefined
    const later = new Promise<string>((ok) => (timer = setTimeout(() => ok('Medusa is asking the person. Call medusa_status with wait to see when it starts.'), HOLD)))
    asked.catch(() => {}) // answered after this call has returned: the error is the person's to see on the PC
    return Promise.race([asked, later]).finally(() => clearTimeout(timer))
  }
  private control(c: Connection, id: unknown, action: unknown) {
    const r = this.find(id)
    if (action !== 'pause' && action !== 'resume' && action !== 'stop') throw Error('action is pause, resume or stop')
    if (r.by !== c.app) throw Error('You can only control runs you started. The person can do this in Medusa.')
    // Only a plain pause: going on after a plan is the person's approval of it, a blocked run waits for their decision,
    // and one that Medusa found cut short after a restart has to be looked at first.
    if (action === 'resume' && (r.awaiting || r.status !== 'paused' || !/^Paused/.test(r.note))) throw Error('Only the person can continue this run, in Medusa.')
    this.on.control(action, r)
    return Promise.resolve(action === 'pause' ? 'It pauses after the steps under way.' : action === 'stop' ? 'Stopped.' : 'Resumed.')
  }
  private diff(id: unknown, task: unknown, part: number) {
    const t = this.find(id).tasks.find((x) => x.id === task)
    if (!t) throw Error('No such step')
    if (!t.diff) return Promise.resolve('No changes yet.')
    const parts = Math.ceil(t.diff.length / DIFF)
    const at = Math.min(Math.max(1, Math.floor(part)), parts)
    return Promise.resolve((parts > 1 ? `Part ${at} of ${parts}\n` : '') + t.diff.slice((at - 1) * DIFF, at * DIFF))
  }
}
