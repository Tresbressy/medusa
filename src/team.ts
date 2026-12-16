import { randomUUID, randomInt } from 'node:crypto'
import { join } from 'node:path'
import { lstat, readFile, writeFile, rename } from 'node:fs/promises'
import { command } from './providers'
import { available, logPool, schedule, validateOffer, type Offer } from './pool'
import { localModel } from './pool-worker'
import { currentPlan } from './plan'
import type { Store } from './store'
export type Member = {
  key: string
  name: string
  cap: number
  used: number
  received?: string
  manager?: boolean
  lend?: number
  lent?: number
  borrowLimit?: number
  borrowed?: number
  offer?: Offer
  contributed?: number
  contributionDay?: string
  ack?: string
  rejection?: string
}
type Route = 'api' | 'auto' | 'volunteer' | 'compute'
const routes = ['api', 'auto', 'volunteer', 'compute']
export type Job = {
  id: string
  author: string
  route?: Route
  requested?: Route
  skipped?: string
  worker?: string
  ticket?: string
  offeredAt?: number
  approvedBy?: string
  patch?: string
  base?: string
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
  paused?: boolean
  events?: { at: number; text: string }[]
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
  offer?: Offer
  unpublished?: boolean
  autoSync?: boolean
  pausePending?: boolean
  pendingPool?: string
  localCount?: { day: string; used: number }
  attempted?: string[]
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
    for (const m of t.members) m.used = m.lent = m.borrowed = 0
  }
  const m = t.members.find((m) => m.key === key)
  if (!m?.cap || t.used >= t.cap) throw Error('Inactive member or daily budget exhausted')
  if (m.used < m.cap) m.used++
  else {
    const donor = t.members
      .filter((x) => x !== m && x.cap > x.used && (x.lend ?? 0) > (x.lent ?? 0))
      .sort((a, b) => (a.lent ?? 0) - (b.lent ?? 0))[0]
    if (!donor || (m.borrowed ?? 0) >= (m.borrowLimit ?? 0))
      throw Error('Inactive member or daily budget exhausted')
    donor.used++
    donor.lent = (donor.lent ?? 0) + 1
    m.borrowed = (m.borrowed ?? 0) + 1
    logPool(t, donor.name + ' lent 1 organization call to ' + m.name)
  }
  t.used++
}
export function promoted(t: Team, category: string) {
  const r = t.records[category]
  return !!r && r.total >= 3 && r.wins / r.total >= 2 / 3
}
function applyPool(t: Team, m: Member, op: string, d: any) {
  if (!m.cap) throw Error('Membership disabled')
  const j = t.jobs.find((x) => x.id === d.id)
  if (op === 'lend') {
    checkCap(d.lend)
    if (d.lend > m.cap) throw Error('Cannot lend more than your daily allocation')
    m.lend = d.lend
    logPool(t, m.name + ' set lending to ' + d.lend + ' organization calls/day')
    return
  }
  if (op === 'offer') {
    if (d.pause) m.lend = 0
    m.offer = validateOffer(d.offer)
    logPool(t, m.name + ' updated sharing · ' + m.offer.limit + ' tasks/day')
    return
  }
  if (op === 'policy' && m.manager) {
    checkCap(d.cap)
    if (typeof d.context !== 'string' || Buffer.byteLength(d.context) > 7000) throw Error('Invalid context')
    t.cap = d.cap
    t.context = d.context
    logPool(t, m.name + ' updated project limits')
    return
  }
  if (!j) throw Error('Unknown task')
  if (op === 'approve' && (m.manager || m.key === t.owner) && j.stage === 'Submitted' && !t.paused) {
    j.approvedBy = m.key
    j.stage = 'Approved'
  } else {
    if (
      j.worker !== m.key ||
      !j.ticket ||
      j.ticket !== d.ticket ||
      !['Offered', 'Accepted'].includes(j.stage)
    )
      throw Error('Assignment expired')
    if (j.stage === 'Offered' && Date.now() - (j.offeredAt ?? 0) >= 3600000) throw Error('Assignment expired')
    if (op === 'release') {
      j.skipped = m.key
      j.stage = 'Queued'
      delete j.worker
      delete j.ticket
    } else if (t.paused) throw Error('Pool paused')
    else if (op === 'accept' && j.stage === 'Offered' && j.route === 'volunteer' && m.offer?.volunteer)
      j.stage = 'Accepted'
    else if (op === 'failure' && j.route === 'compute') {
      j.stage = 'Failed'
      j.error = 'Local inference failed or was interrupted. Check the model on the contributing PC.'
    } else if (j.stage === 'Accepted' || j.route === 'compute') {
      if (
        op === 'answer' &&
        typeof d.answer === 'string' &&
        d.answer.trim() &&
        Buffer.byteLength(d.answer) <= 24576
      )
        j.answer = d.answer
      else if (
        op === 'patch' &&
        j.stage === 'Accepted' &&
        typeof d.patch === 'string' &&
        d.patch.trim() &&
        Buffer.byteLength(d.patch) <= 49152 &&
        typeof d.base === 'string' &&
        /^[a-f0-9]{40}$/.test(d.base)
      ) {
        j.patch = d.patch
        j.base = d.base
      } else throw Error('Invalid result. Limit answers to 24 KiB and patches to 48 KiB.')
      j.chosen = m.name
      j.stage = 'Complete'
    } else throw Error('Accept the task first')
  }
  logPool(t, m.name + ' · ' + j.stage + ' · ' + j.goal.slice(0, 64))
}
export class Workspace {
  busy = false
  infer = localModel
  syncing(root: string) {
    return !!this.store.get<Private>('projects', 'team:' + root)?.autoSync
  }
  snapshot(root: string) {
    const data = this.store.get<Private>('projects', 'team:' + root)
    if (!data) return
    const t = data.team,
      m = t.members.find((x) => x.key === t.key)
    if (!m?.cap) return
    const canApprove = !t.paused && !data.pendingPool && (m.key === t.owner || !!m.manager)
    return {
      revision: t.revision,
      remaining: Math.max(0, t.cap - (t.day === day() ? t.used : 0)),
      volunteers: t.paused ? 0 : t.members.filter((x) => available(x, 'volunteer')).length,
      compute: t.paused ? 0 : t.members.filter((x) => available(x, 'compute')).length,
      sharing: !!m.lend || !!(data.offer?.limit && (data.offer.volunteer || data.offer.model)),
      canApprove,
      jobs: t.jobs.map((j) => ({
        id: j.id,
        goal: j.goal,
        stage: j.stage,
        canAccept:
          !t.paused &&
          !data.pendingPool &&
          !!data.offer?.volunteer &&
          j.worker === m.key &&
          j.route === 'volunteer' &&
          j.stage === 'Offered',
        canApprove: canApprove && j.stage === 'Submitted',
      })),
    }
  }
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
      data!.unpublished = true
      t.revision++
      save()
      await this.write(t.dir, data!.manifest ?? 'nexus-team.json', {
        ...t,
        dir: '',
        key: t.owner,
      })
      delete data!.unpublished
      save()
    }
    let message = ''
    const view = () => ({
      autoSync: !!data?.autoSync,
      message,
      offer: data?.offer,
      pendingPool: !!data?.pendingPool,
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
      data = {
        team,
        seen: [],
        flip: {},
        manifest: legacy ? 'nexus-team.json' : 'medusa-team.json',
      }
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
    if (op === 'autoSync') {
      data.autoSync = d.enabled === true
      save()
      return view()
    }
    const job = t.jobs.find((x) => x.id === d.id)
    const sendPool = async (team: Team, action: string, fields: any) => {
      const self = team.members.find((x) => x.key === key)
      if (!self?.cap) throw Error('Active membership required')
      if (key === team.owner) {
        applyPool(team, self, action, fields)
        await publish()
      } else {
        if (data!.pendingPool && action !== 'offer') throw Error('Sync the previous action first')
        applyPool(structuredClone(team), structuredClone(self), action, fields)
        const nonce = randomUUID()
        await this.write(team.dir, key + '.pool.json', {
          owner: team.owner,
          author: key,
          nonce,
          created: Date.now(),
          action,
          fields,
        })
        data!.pendingPool = nonce
        save()
        message = 'Signed update sent. Sync after the owner receives it.'
      }
    }
    if (op === 'offer' || op === 'poolPause') {
      if (!member?.cap) throw Error('Active membership required')
      if (data.pendingPool && op === 'offer') throw Error('Sync the previous action first')
      const offer = validateOffer(
        op === 'offer'
          ? d.offer
          : {
              volunteer: false,
              model: '',
              limit: 0,
              slots: 1,
              start: 0,
              end: 0,
            },
      )
      data.offer = offer
      if (op === 'poolPause') {
        data.pausePending = !!data.pendingPool
        save()
        if (data.pendingPool) {
          message = 'Sharing paused locally. Sync pending action before publishing pause.'
          return view()
        }
      }
      await sendPool(t, 'offer', { offer, pause: op === 'poolPause' })
      return view()
    }
    if (
      ['lend', 'approve', 'accept', 'release', 'answer', 'patch'].includes(op) ||
      (op === 'policy' && key !== t.owner && member?.manager)
    ) {
      if (
        op === 'accept' &&
        (!data.offer?.volunteer ||
          !member ||
          !available({ ...member, offer: data.offer, contributed: 0 }, 'volunteer'))
      )
        throw Error('Enable volunteering first')
      await sendPool(t, op, {
        id: d.id,
        lend: d.lend,
        ticket: job?.ticket,
        answer: d.answer,
        patch: d.patch,
        base: d.base,
        cap: d.cap,
        context: d.context,
      })
      return view()
    }
    const compute = async (team: Team) => {
      const self = team.members.find((x) => x.key === key)
      const offer = data!.offer
      if (
        team.paused ||
        !self?.cap ||
        !offer?.model ||
        data!.pendingPool ||
        !available({ ...self, offer, contributed: 0 }, 'compute')
      )
        return
      const assigned = team.jobs.find(
        (x) => x.worker === key && x.stage === 'Offered' && x.route === 'compute' && x.ticket,
      )
      if (!assigned || Date.now() - (assigned.offeredAt ?? 0) >= 3600000) return
      const ticket = assigned.ticket!
      const attempts = (data!.attempted ??= [])
      let answer = ''
      if (!attempts.includes(ticket)) {
        if (data!.localCount?.day !== day()) data!.localCount = { day: day(), used: 0 }
        if (data!.localCount.used >= offer.limit) return
        data!.localCount.used++
        attempts.push(ticket)
        save()
        try {
          answer = await this.infer(offer.model, assigned.goal, assigned.context)
        } catch {
          message = 'Local inference failed. Check Ollama.'
        }
      }
      await sendPool(team, answer ? 'answer' : 'failure', {
        ticket,
        id: assigned.id,
        answer,
      })
    }
    if (op === 'submit') {
      if (t.paused) throw Error('Pool paused')
      const route = d.route ?? 'api'
      if (!routes.includes(route)) throw Error('Invalid route')
      if (data.pending && !t.jobs.some((j) => j.id === data!.pending))
        throw Error('A task is awaiting sync. Ask the owner to sync first, then sync here.')
      const goal = String(d.goal || '').trim()
      if (!member?.cap || !goal || Buffer.byteLength(goal) > 5000)
        throw Error('Active membership and a task under 5 KB required')
      if (d.split && goal.split(/\r?\n/).filter((x) => x.trim()).length > 8)
        throw Error('Send up to eight tasks at once')
      const request = {
        split: d.split === true,
        owner: t.owner,
        author: key,
        id: randomUUID(),
        goal,
        route,
        created: Date.now(),
      }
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
      const self = data.team.members.find((x) => x.key === key)
      if (data.pendingPool && self?.ack === data.pendingPool) {
        delete data.pendingPool
        message = self.rejection || 'Sharing update received.'
      }
      save()
      if (data.pausePending && !data.pendingPool) {
        data.pausePending = false
        await sendPool(data.team, 'offer', { offer: data.offer, pause: true })
      } else if (op === 'sync') await compute(data.team)
      return view()
    }
    if (op === 'pauseAll') {
      t.paused = !!d.paused
      logPool(t, t.paused ? 'Owner suspended the pool' : 'Owner resumed the pool')
    }
    if (op === 'sync') {
      for (const m of t.members.filter((x) => x.cap && x.key !== key)) {
        let cmd
        try {
          cmd = await this.read(t.dir, m.key + '.pool.json', m.key)
        } catch {
          continue
        }
        if (
          cmd?.author !== m.key ||
          cmd.owner !== key ||
          typeof cmd.nonce !== 'string' ||
          !/^[a-f0-9-]{36}$/.test(cmd.nonce) ||
          seen.includes(cmd.nonce)
        )
          continue
        seen.push(cmd.nonce)
        m.ack = cmd.nonce
        delete m.rejection
        try {
          if (!Number.isSafeInteger(cmd.created) || Math.abs(Date.now() - cmd.created) > 86400000)
            throw Error('Expired action')
          applyPool(t, m, cmd.action, cmd.fields)
        } catch (e) {
          m.rejection = String(e).slice(0, 150)
        }
      }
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
        const goals: string[] =
          req.split === true
            ? req.goal
                .split(/\r?\n/)
                .map((x: string) => x.trim())
                .filter(Boolean)
            : [req.goal]
        if (goals.length > 8) continue
        if (t.jobs.length + goals.length > currentPlan().teamTasks) {
          message = 'Archive completed tasks to free queue space.'
          continue
        }
        seen.push(req.id)
        for (const [index, goal] of goals.entries())
          t.jobs.unshift({
            id: index ? randomUUID() : req.id,
            author: m.key,
            goal,
            created: req.created,
            route: routes.includes(req.route) ? req.route : 'api',
            requested: routes.includes(req.route) ? req.route : 'api',
            stage: routes.includes(req.route) && req.route !== 'api' ? 'Queued' : 'Submitted',
            context: t.context,
          })
        m.received = req.id
        if (req.id === data.pending) delete data.pending
      }
    }
    if (op === 'sync') {
      schedule(t)
      const previous = this.store.get<Private>('projects', id)
      if (data.unpublished || JSON.stringify(previous?.team) !== JSON.stringify(t)) await publish()
      else save()
      if (!t.paused) {
        const ready = t.jobs.find((x) => x.stage === 'Approved')
        if (ready) {
          const approver = t.members.find((m) => m.key === ready.approvedBy)
          if (
            !t.members.find((m) => m.key === ready.author)?.cap ||
            !approver?.cap ||
            (!approver.manager && approver.key !== key)
          ) {
            ready.stage = 'Submitted'
            delete ready.approvedBy
            await publish()
          } else {
            op = 'assess'
            d = { id: ready.id }
          }
        }
      }
      if (op === 'sync') {
        await compute(t)
        return view()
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
      checkCap(d.borrowLimit ?? 0)
      const old = t.members.find((m) => m.key === d.key)
      if (old) {
        old.borrowLimit = d.borrowLimit ?? 0
        old.lend = Math.min(old.lend ?? 0, d.cap)
        if (!d.cap) delete old.offer
        old.manager = !!d.manager
        old.cap = d.cap
        old.name = d.name.trim()
      } else {
        if (t.members.length >= currentPlan().teamMembers) throw Error('Member limit reached')
        t.members.push({
          key: d.key,
          cap: d.cap,
          name: d.name.trim(),
          manager: !!d.manager,
          borrowLimit: d.borrowLimit ?? 0,
          used: 0,
        })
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
        if (t.paused) throw Error('Pool paused')
        const premium = op === 'premium'
        if (
          (premium ? j.stage !== 'Premium review' : !['Submitted', 'Approved'].includes(j.stage)) ||
          (premium && (!j.candidate || Number(j.complexity) < 4 || Number(j.size) < 3))
        )
          throw Error('Request is not eligible')
        const token = premium && j.category === 'coding' ? this.keys.anthropic : this.keys.openai
        if (!token) throw Error('Owner must configure the organization API key first')
        // Same check as the Rust service, made before a call is reserved.
        if (Buffer.byteLength(JSON.stringify({ project: j.context, task: j.goal })) > 16000)
          throw Error('Shorten project context or objective')
        reserve(t, j.author)
        logPool(t, 'Reserved 1 call · ' + (premium ? j.candidate : 'Astra Low') + ' · ' + j.goal.slice(0, 64))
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
        logPool(t, j.stage + ' · ' + (j.tokens ?? 0) + ' tokens · ' + j.goal.slice(0, 64))
      }
    }
    await publish()
    return view()
  }
}
