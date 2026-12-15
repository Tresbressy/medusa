import { randomUUID, randomInt } from 'node:crypto'
import { join } from 'node:path'
import { lstat, readFile, writeFile, rename } from 'node:fs/promises'
import { command } from './providers'
import { currentPlan } from './plan'
import type { Store } from './store'
export type Member = { key: string; name: string; cap: number; used: number; received?: string }
export type Job = {
  id: string
  author: string
  goal: string
  created: number
  stage: string
  context: string
  category?: string
  complexity?: number
  size?: number
  reason?: string
  candidate?: string
  answer?: string
  tokens?: number
  chosen?: string
  options?: string[]
  error?: string
}
export type Team = {
  dir: string
  key: string
  owner: string
  context: string
  cap: number
  used: number
  day: string
  members: Member[]
  jobs: Job[]
  records: Record<string, { wins: number; total: number }>
  revision: number
}
type Private = {
  team: Team
  seen: string[]
  flip: Record<string, number>
  pending?: string
  manifest?: string
  held?: Record<string, string>
}
type Call = (v: any) => Promise<any>
const valid = (s: string) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const day = () => new Date().toISOString().slice(0, 10)
function checkCap(v: number) {
  if (!Number.isInteger(v) || v < 0 || v > 1000) throw Error('Daily call cap must be 0–1000')
}
// True when a chosen folder (as the dialog returns it) is the repository, inside it, or holds it.
export function overlaps(dir: string, root: string) {
  const slash = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase() + '/'
  const a = slash(dir),
    b = slash(root)
  return a.startsWith(b) || b.startsWith(a)
}
export function reserve(t: Team, key: string) {
  if (t.day !== day()) {
    t.day = day()
    t.used = 0
    t.members.forEach((m) => (m.used = 0))
  }
  const m = t.members.find((m) => m.key === key)
  if (!m || m.used >= m.cap || t.used >= t.cap) throw Error('Inactive member or daily budget exhausted')
  m.used++
  t.used++
}
export function promoted(t: Team, category: string) {
  const r = t.records[category]
  return !!r && r.total >= 3 && r.wins / r.total >= 2 / 3
}
export class Workspace {
  busy = false
  constructor(
    public store: Store,
    public exe: string,
    public home: string,
    public seed: () => string,
    public keys: { openai?: string; anthropic?: string },
    public rpc: Call = (v) =>
      command(this.exe, [], this.home, undefined, JSON.stringify(v), 175000).then(JSON.parse),
  ) {}
  async read(dir: string, file: string, expected: string) {
    const path = join(dir, file)
    const st = await lstat(path)
    if (!st.isFile() || st.isSymbolicLink() || st.size > 3000000) throw Error('Invalid shared file')
    const envelope = JSON.parse(await readFile(path, 'utf8'))
    return this.rpc({ op: 'verify', expected, envelope })
  }
  async write(dir: string, file: string, body: unknown) {
    const data = await this.rpc({ op: 'sign', body, seed: this.seed() })
    const tmp = join(dir, randomUUID() + '.tmp')
    await writeFile(tmp, JSON.stringify(data), { flag: 'wx' })
    await rename(tmp, join(dir, file))
  }
  async act(root: string, op: string, d: any = {}) {
    if (!currentPlan().team) throw Error('The team workspace is not in your plan')
    if (this.busy) throw Error('A team operation is still running')
    this.busy = true
    try {
      return await this.perform(root, op, d)
    } finally {
      this.busy = false
    }
  }
  private async perform(root: string, op: string, d: any) {
    if (!root) throw Error('Select a local Git repository first')
    const key = (await this.rpc({ op: 'identity', seed: this.seed() })).public
    const id = 'team:' + root
    let data = this.store.get<Private>('projects', id)
    const save = () => this.store.put('projects', id, data)
    const publish = async () => {
      const t = data!.team
      t.revision++
      save()
      await this.write(t.dir, data!.manifest ?? 'nexus-team.json', { ...t, dir: '', key: t.owner })
    }
    const view = () => ({
      team: data?.team,
      key,
      openai: !!this.keys.openai,
      anthropic: !!this.keys.anthropic,
    })
    // Recover owner jobs a crash left in Processing. act() runs one operation at a time, so none is in flight here.
    // The paid call may have completed, so keep the reservation and never retry it.
    const stuck = data?.team.owner === key ? data!.team.jobs.filter((j) => j.stage === 'Processing') : []
    if (stuck.length) {
      for (const j of stuck) {
        if (data!.held?.[j.id] !== undefined) {
          j.answer = data!.held[j.id]
          delete data!.held[j.id]
        }
        j.stage = 'Failed'
        j.error =
          'Interrupted: the call may or may not have completed. Check your provider dashboard before retrying.'
      }
      await publish()
    }
    if (op === 'get') return view()
    if (op === 'join' || op === 'create') {
      if (data) throw Error('Repository already connected')
      const owner = op === 'join' ? d.owner : key
      if (!valid(owner) || !d.dir || (op === 'join' && owner === key))
        throw Error('Check the owner public key')
      const team: Team = {
        dir: d.dir,
        key,
        owner,
        context: '',
        cap: 10,
        used: 0,
        day: day(),
        members: [{ key: owner, name: 'Owner', cap: 5, used: 0 }],
        jobs: [],
        records: {},
        revision: 0,
      }
      const legacy = await lstat(join(team.dir, 'nexus-team.json')).catch((e) => {
        if (e.code !== 'ENOENT') throw e
      })
      data = { team, seen: [], flip: {}, manifest: legacy ? 'nexus-team.json' : 'medusa-team.json' }
      if (op === 'create') {
        if (legacy) throw Error('Use a new dedicated folder')
        try {
          await lstat(join(team.dir, 'medusa-team.json'))
          throw Error('Use a new dedicated folder')
        } catch (e: any) {
          if (e.code !== 'ENOENT') throw e
        }
      }
    }
    if (!data) throw Error('Connect a shared folder first')
    const { team: t, seen, flip } = data
    const manifest = data.manifest ?? 'nexus-team.json'
    const member = t.members.find((m) => m.key === key)
    if (op === 'submit') {
      if (data.pending && !t.jobs.some((j) => j.id === data!.pending))
        throw Error('A task is awaiting sync. Ask the owner to sync first, then sync here.')
      const goal = String(d.goal || '').trim()
      if (!member?.cap || !goal || Buffer.byteLength(goal) > 5000)
        throw Error('Active membership and a task under 5 KB required')
      const request = { owner: t.owner, author: key, id: randomUUID(), goal, created: Date.now() }
      await this.write(t.dir, key + '.json', request)
      data.pending = request.id
      save()
      return view()
    }
    if (t.owner !== key) {
      if (!['join', 'sync'].includes(op)) throw Error('Owner only')
      const remote = await this.read(t.dir, manifest, t.owner)
      if (
        remote.owner !== t.owner ||
        !Number.isSafeInteger(remote.revision) ||
        !Array.isArray(remote.members) ||
        !Array.isArray(remote.jobs) ||
        remote.revision < t.revision
      )
        throw Error('Stale or unrelated project')
      data.team = { ...remote, key, dir: t.dir }
      if (
        remote.members.some((m: Member) => m.key === key && m.received === data!.pending) ||
        remote.jobs.some((j: Job) => j.id === data!.pending)
      )
        delete data.pending
      save()
      return view()
    }
    if (op === 'sync') {
      for (const m of t.members.filter((m) => m.cap)) {
        let req
        try {
          req = await this.read(t.dir, m.key + '.json', m.key)
        } catch (e: any) {
          if (e.code !== 'ENOENT') console.warn('Rejected invalid signed task for ' + m.key.slice(0, 8))
          continue
        }
        if (
          seen.includes(req.id) ||
          req.owner !== key ||
          req.author !== m.key ||
          typeof req.goal !== 'string' ||
          !req.goal.trim() ||
          Buffer.byteLength(req.goal) > 5000 ||
          typeof req.id !== 'string' ||
          !/^[a-f0-9-]{36}$/.test(req.id) ||
          !Number.isSafeInteger(req.created)
        )
          continue
        if (Math.abs(Date.now() - req.created) > 7 * 86400000) {
          seen.push(req.id)
          m.received = req.id // expired: release the member's pending slot
          if (req.id === data.pending) delete data.pending
          continue
        }
        if (t.jobs.length >= currentPlan().teamTasks)
          throw Error('Archive finished tasks before syncing')
        seen.push(req.id)
        t.jobs.unshift({
          id: req.id,
          author: m.key,
          goal: req.goal,
          created: req.created,
          stage: 'Submitted',
          context: t.context,
        })
        m.received = req.id
        if (req.id === data.pending) delete data.pending
      }
    }
    if (op === 'policy') {
      checkCap(d.cap)
      if (typeof d.context !== 'string' || Buffer.byteLength(d.context) > 7000)
        throw Error('Context must fit within 7 KB')
      t.context = d.context
      t.cap = d.cap
    }
    if (op === 'member') {
      checkCap(d.cap)
      if (!valid(d.key) || !d.name?.trim() || d.name.length > 50)
        throw Error('Enter a name and valid public key')
      const old = t.members.find((m) => m.key === d.key)
      if (old) {
        old.cap = d.cap
        old.name = d.name.trim()
      } else {
        if (t.members.length >= currentPlan().teamMembers) throw Error('Member limit reached')
        t.members.push({ key: d.key, cap: d.cap, name: d.name.trim(), used: 0 })
      }
    }
    const j = t.jobs.find((j) => j.id === d.id)
    if (j) {
      // Put a held Astra answer back on the job once premium review is over.
      const release = () => {
        if (data!.held?.[j.id] === undefined) return
        j.answer = data!.held[j.id]
        delete data!.held[j.id]
      }
      const finish = (name: string) => {
        if (data!.held) delete data!.held[j.id]
        j.stage = 'Complete'
        j.chosen = name
        delete j.options
        delete flip[j.id]
      }
      if (op === 'archive' && ['Complete', 'Declined', 'Failed'].includes(j.stage)) {
        release()
        t.jobs = t.jobs.filter((x) => x.id !== j.id)
      }
      if (op === 'decline' && j.stage !== 'Complete') {
        release()
        j.stage = 'Declined'
      }
      if (op === 'baseline' && j.stage === 'Premium review') {
        release()
        finish('Astra Low')
      }
      if (op === 'vote' && j.stage === 'Compare' && [0, 1].includes(d.pick)) {
        const won = flip[j.id] === d.pick,
          record = (t.records[j.category!] ??= { wins: 0, total: 0 })
        record.total++
        record.wins += Number(won)
        j.answer = j.options![d.pick]
        finish(won ? j.candidate! : 'Astra Low')
      }
      if (op === 'assess' || op === 'premium') {
        const premium = op === 'premium'
        if (
          j.stage !== (premium ? 'Premium review' : 'Submitted') ||
          (premium && (!j.candidate || Number(j.complexity) < 4 || Number(j.size) < 3))
        )
          throw Error('Request is not eligible')
        const token = premium && j.category === 'coding' ? this.keys.anthropic : this.keys.openai
        if (!token) throw Error('Owner must configure the organization API key first')
        // Same check as the Rust service, made before a call is reserved.
        if (Buffer.byteLength(JSON.stringify({ project: j.context, task: j.goal })) > 16000)
          throw Error('Shorten project context or objective')
        reserve(t, j.author)
        j.stage = 'Processing'
        save()
        try {
          const result = await this.rpc({
            op,
            key: token,
            goal: j.goal,
            context: j.context,
            category: j.category,
          })
          if (!premium) {
            Object.assign(j, result)
            if (j.candidate) {
              j.stage = 'Premium review'
              ;(data.held ??= {})[j.id] = j.answer!
              delete j.answer
            } else finish('Astra Low')
          } else {
            j.tokens = (j.tokens || 0) + result.tokens
            if (promoted(t, j.category!)) {
              j.answer = result.answer
              finish(j.candidate!)
            } else {
              const index = (flip[j.id] = randomInt(2))
              const baseline = data.held?.[j.id] ?? j.answer!
              j.options = index === 0 ? [result.answer, baseline] : [baseline, result.answer]
              delete j.answer
              j.stage = 'Compare'
            }
          }
        } catch (e) {
          release()
          j.stage = 'Failed'
          j.error = String(e).slice(0, 240)
        }
      }
    }
    await publish()
    return view()
  }
}
