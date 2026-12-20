import { chargeBudget, configureAccount, configureBusiness, rollBudget, shareBudget, type Business } from './business'
import { randomUUID, randomInt, createHash } from 'node:crypto'
import { join } from 'node:path'
import { lstat, readFile, writeFile, rename } from 'node:fs/promises'
import { command } from './providers'
import { available, logPool, schedule, validateOffer, type Offer } from './pool'
import { localModel } from './pool-worker'
import { poolLoad } from './pool-capacity'
import { currentPlan } from './plan'
import { NotShared, open, seal, sealable } from './seal'
import type { Store } from './store'
export type Member = {
  emailInviteUntil?: number
  confirmedEmail?: string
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
  pauseAck?: string
  pauseRejection?: string
}
type Route = 'api' | 'auto' | 'volunteer' | 'compute'
const routes = ['api', 'auto', 'volunteer', 'compute']
export type Job = {
  budgetCents?: number
  id: string
  author: string
  route?: Route
  requested?: Route
  target?: string
  skipped?: string
  declined?: string[]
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
  business?: Business
  billingHistory?: { month: string; provider: 'OpenAI' | 'Anthropic'; calls: number; cents: number }[]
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
  invites?: Record<string, { hash: string; email: string; expires: number }>
  offer?: Offer
  unpublished?: boolean
  autoSync?: boolean
  lastSync?: number
  pausePending?: boolean
  pendingPool?: string
  pendingPoolOp?: string
  pendingPause?: string
  localCount?: { day: string; used: number }
  attempted?: string[]
  computed?: Record<string, string>
  team: Team
  seen: string[]
  flip: Record<string, number>
  pending?: string
  manifest?: string
  held?: Record<string, string>
}
type Call = (v: any) => Promise<any>
// What a shared file is sealed to: its name, with the manifest's pre-rename name counted as the same file.
const role = (file: string) => (file === 'nexus-team.json' ? 'medusa-team.json' : file)
const valid = (s: string) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const day = () => new Date().toISOString().slice(0, 10)
const pausedOffer: Offer = { volunteer: false, model: '', limit: 0, slots: 1, start: 0, end: 0 }
function bumpContribution(m: Member) {
  const today = day()
  if (m.contributionDay !== today) {
    m.contributionDay = today
    m.contributed = 0
  }
  m.contributed = (m.contributed ?? 0) + 1
}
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
  if (op === 'businessShare') {
    shareBudget(t, m.key, d)
    logPool(t, m.name + ' updated their monthly contribution')
    return
  }
  if (op === 'lend') {
    checkCap(d.lend)
    if (d.lend > m.cap) throw Error('Cannot lend more than your daily allocation')
    m.lend = d.lend
    logPool(t, m.name + ' set lending to ' + d.lend + ' organization calls/day')
    return
  }
  if (op === 'offer') {
    if (d.pause) {
      m.lend = 0
      const account = t.business?.accounts[m.key]
      if (account) account.pledge = 0
    }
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
      if (!(j.declined ??= []).includes(m.key)) j.declined.push(m.key)
      j.stage = 'Queued'
      delete j.worker
      delete j.ticket
      delete j.offeredAt
    } else if (t.paused) throw Error('Pool paused')
    else if (op === 'accept' && j.stage === 'Offered' && j.route === 'volunteer' && m.offer?.volunteer) {
      const today = day()
      const used = m.contributionDay === today ? (m.contributed ?? 0) : 0
      if (used >= m.offer.limit) throw Error('Daily volunteer limit reached')
      bumpContribution(m)
      j.stage = 'Accepted'
    } else if (op === 'failure' && j.route === 'compute') {
      j.stage = 'Failed'
      j.error = 'Local inference failed or was interrupted. Check the model on the contributing PC.'
    } else if (j.stage === 'Accepted' || j.route === 'compute') {
      if (
        op === 'answer' &&
        typeof d.answer === 'string' &&
        d.answer.trim() &&
        Buffer.byteLength(d.answer) <= 24576
      ) {
        if (j.route === 'compute' && j.stage === 'Offered') bumpContribution(m)
        j.answer = d.answer
      } else if (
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
    const loads = poolLoad(t.jobs)
    const now = new Date()
    const count = (kind: 'volunteer' | 'compute') =>
      t.paused ? 0 : t.members.filter((member) => {
        const load = loads.get(member.key)
        return member.offer && (load?.active ?? 0) < member.offer.slots &&
          available(member, kind, now, load?.reserved)
      }).length
    return {
      revision: t.revision,
      remaining: Math.max(0, t.cap - (t.day === day() ? t.used : 0)),
      volunteers: count('volunteer'),
      compute: count('compute'),
      sharing: !!t.business?.accounts[m.key]?.pledge || !!m.lend || !!(data.offer?.limit && (data.offer.volunteer || data.offer.model)),
      canApprove,
      jobs: t.jobs.map((j) => ({
        id: j.id,
        goal: j.goal,
        stage: j.stage,
        canRelease:
          !data.pendingPool && j.worker === m.key && j.route === 'volunteer' &&
          (j.stage === 'Offered' || j.stage === 'Accepted'),
        canAnswer:
          !t.paused && !data.pendingPool && j.worker === m.key && j.route === 'volunteer' &&
          j.stage === 'Accepted',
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
  // Every shared file is sealed for its readers, then signed (src/seal.ts). The signature is checked first, so
  // only a file its writer really signed is decrypted. 4 MB leaves the old 3 MB of content after base64.
  async read(dir: string, file: string, expected: string) {
    const path = join(dir, file)
    const st = await lstat(path)
    if (!st.isFile() || st.isSymbolicLink() || st.size > 4100000) throw Error('Invalid shared file')
    const envelope = JSON.parse(await readFile(path, 'utf8'))
    return open(this.seed(), role(file), expected, await this.rpc({ op: 'verify', expected, envelope }))
  }
  async write(dir: string, file: string, body: unknown, readers: string[], revision?: number) {
    const sealed = seal(this.seed(), role(file), readers, body, revision)
    const data = await this.rpc({ op: 'sign', body: sealed, seed: this.seed() })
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
      // Readable by the owner and active members only: a member set to 0 calls loses access from this publish on.
      await this.write(t.dir, data!.manifest ?? 'nexus-team.json', {
        ...t,
        dir: '',
        key: t.owner,
      }, [t.owner, ...t.members.filter((m) => m.cap).map((m) => m.key)], t.revision)
      delete data!.unpublished
      save()
    }
    let message = ''
    let invitation: { email: string; code: string } | undefined
    const view = () => ({
      invitation,
      autoSync: !!data?.autoSync,
      lastSync: data?.lastSync,
      message,
      offer: data?.offer,
      pendingPool: !!(data?.pendingPool || data?.pendingPause),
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
      if (!valid(owner) || !sealable(owner) || !d.dir || (op === 'join' && owner === key))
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
        if (data!.pendingPool || (data!.pendingPause && ['lend', 'offer', 'businessShare'].includes(action)))
          throw Error('Sync the previous action first')
        if (action !== 'businessVerify') applyPool(structuredClone(team), structuredClone(self), action, fields)
        const nonce = randomUUID()
        await this.write(team.dir, key + '.pool.json', {
          owner: team.owner,
          author: key,
          nonce,
          created: Date.now(),
          action,
          pauseAck: self.pauseAck,
          rate: team.business?.assessment,
          fields,
        }, [team.owner])
        data!.pendingPool = nonce
        data!.pendingPoolOp = action
        save()
        message = 'Signed update sent. Sync after the owner receives it.'
      }
    }
    const sendPause = async (team: Team) => {
      const nonce = data!.pendingPause ?? randomUUID()
      data!.pendingPause = nonce
      save()
      await this.write(team.dir, key + '.pause.json', {
        owner: team.owner,
        author: key,
        nonce,
        created: Date.now(),
        pause: true,
      }, [team.owner])
      if (data!.pendingPoolOp === 'businessShare' || data!.pendingPoolOp === 'lend' || data!.pendingPoolOp === 'offer') {
        delete data!.pendingPool
        delete data!.pendingPoolOp
      }
      save()
      message = 'Signed pause sent. Sync after the owner receives it.'
    }
    if (t.business) rollBudget(t)
    if (op === 'businessInvite') {
      if (key !== t.owner || !t.business) throw Error('Business owner only')
      const target = t.members.find(x => x.key === d.key)
      if (!target?.cap || target.key === key) throw Error('Choose an active teammate')
      const email = String(d.email ?? '').trim().toLowerCase()
      if (!/^[a-z0-9._%+-]{1,64}@[^@]+$/.test(email) || email.split('@')[1] !== t.business.domain)
        throw Error('Enter a work email on your company domain')
      if (t.business.accounts[target.key] && t.business.accounts[target.key].email !== email)
        throw Error('Use the address already assigned to this project key')
      const code = randomUUID()
      const expires = Date.now() + 30 * 60000
      target.emailInviteUntil = expires
      ;(data.invites ??= {})[target.key] = { hash: createHash('sha256').update(code).digest('hex'), email, expires }
      invitation = { code, email }
      await publish()
      return view()
    }
    if (op === 'businessVerify') {
      if (key === t.owner || !member?.emailInviteUntil || !t.business) throw Error('No pending invitation')
      const code = String(d.code ?? '').trim()
      if (!/^[0-9a-f-]{36}$/.test(code)) throw Error('Paste the complete invitation code')
      await sendPool(t, op, { code })
      return view()
    }
    if (op === 'businessPolicy' || op === 'businessAccount') {
      if (key !== t.owner) throw Error('Owner only')
      if (op === 'businessPolicy') {
        const changed = t.business?.assessment !== d.assessment || t.business?.premium !== d.premium
        configureBusiness(t, d)
        if (changed) {
          for (const job of t.jobs) {
            if (job.stage !== 'Approved') continue
            job.stage = 'Submitted'
            delete job.approvedBy
            logPool(t, 'New budget rates require approval again · ' + job.id.slice(0, 8))
          }
        }
      } else {
        const member = t.members.find(x => x.key === d.key)
        if (member?.confirmedEmail && member.confirmedEmail !== String(d.email).trim().toLowerCase())
          throw Error('The verified address belongs to this key. Use a new key for a new person.')
        if (t.members.some(x => x.key !== d.key && x.confirmedEmail === String(d.email).trim().toLowerCase()))
          throw Error('This address was confirmed by another project key')
        configureAccount(t, d)
      }
      logPool(t, op === 'businessPolicy' ? 'Owner updated business budget' : 'Owner updated a business allocation')
      await publish()
      return view()
    }
    if (op === 'businessShare') {
      await sendPool(t, op, { pledge: d.pledge, reserve: d.reserve, month: d.month })
      return view()
    }
    if (op === 'offer' || op === 'poolPause') {
      if (!member?.cap) throw Error('Active membership required')
      if (op === 'offer' && (data.pendingPool || data.pendingPause))
        throw Error('Sync the previous action first')
      const offer = validateOffer(op === 'offer' ? d.offer : pausedOffer)
      data.offer = offer
      if (op === 'poolPause') {
        delete data.pausePending
        if (key === t.owner) {
          applyPool(t, member, 'offer', { offer, pause: true })
          await publish()
          return view()
        }
        await sendPause(t)
        return view()
      }
      await sendPool(t, 'offer', { offer, pause: false })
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
    const pruneCompute = (team: Team) => {
      if (data!.pendingPool) return
      const activeTickets = new Set(team.jobs.flatMap((x) => (x.ticket ? [x.ticket] : [])))
      if (data!.attempted?.length) data!.attempted = data!.attempted.filter((tk) => activeTickets.has(tk))
      if (data!.computed) {
        const offered = new Set(
          team.jobs
            .filter((x) => x.worker === key && x.stage === 'Offered' && x.route === 'compute' && x.ticket)
            .map((x) => x.ticket!),
        )
        for (const tk of Object.keys(data!.computed)) if (!offered.has(tk)) delete data!.computed[tk]
      }
    }
    const compute = async (team: Team) => {
      pruneCompute(team)
      save()
      const self = team.members.find((x) => x.key === key)
      const offer = data!.offer
      if (team.paused || !self?.cap || data!.pendingPool) return
      const nowMs = Date.now()
      const assigned = team.jobs.find(
        (x) =>
          x.worker === key &&
          x.stage === 'Offered' &&
          x.route === 'compute' &&
          x.ticket &&
          nowMs - (x.offeredAt ?? 0) < 3600000,
      )
      if (!assigned) return
      const ticket = assigned.ticket!
      const attempts = (data!.attempted ??= [])
      const computed = (data!.computed ??= {})
      if (!attempts.includes(ticket)) {
        if (!offer?.model || !available({ ...self, offer, contributed: 0 }, 'compute')) return
        if (data!.localCount?.day !== day()) data!.localCount = { day: day(), used: 0 }
        if (data!.localCount.used >= offer.limit) return
        data!.localCount.used++
        attempts.push(ticket)
        save()
        try {
          const out = await this.infer(offer.model, assigned.goal, assigned.context)
          if (typeof out === 'string' && out.trim() && Buffer.byteLength(out) <= 24576) {
            computed[ticket] = out
            save()
          } else {
            message = 'Local inference failed. Check Ollama.'
          }
        } catch {
          message = 'Local inference failed. Check Ollama.'
        }
      }
      const answer = Object.hasOwn(computed, ticket) ? computed[ticket] : ''
      await sendPool(team, answer ? 'answer' : 'failure', {
        ticket,
        id: assigned.id,
        answer,
      })
      pruneCompute(team)
      save()
    }
    if (op === 'submit') {
      if (t.paused) throw Error('Pool paused')
      const route = d.route ?? 'api'
      if (!routes.includes(route)) throw Error('Invalid route')
      let target: string | undefined
      if (d.target !== undefined && d.target !== null && d.target !== '') {
        if (typeof d.target !== 'string') throw Error('Check the target public key')
        const trimmed = d.target.trim()
        if (trimmed) {
          if (!valid(trimmed)) throw Error('Check the target public key')
          if (route !== 'volunteer') throw Error('Targeted tasks require the volunteer route')
          target = trimmed
        }
      }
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
        ...(target ? { target } : {}),
        created: Date.now(),
      }
      await this.write(t.dir, key + '.json', request, [t.owner])
      data.pending = request.id
      save()
      return view()
    }
    if (t.owner !== key) {
      if (!['join', 'sync'].includes(op)) throw Error('Owner only')
      let remote
      try {
        remote = await this.read(t.dir, manifest, t.owner)
      } catch (e) {
        if (!(e instanceof NotShared)) throw e
        if (!Number.isSafeInteger(e.revision) || e.revision! < t.revision) throw Error('Stale or unrelated project')
        // Joining before the owner adds you is the usual order: keep the connection, show nothing of the team. A
        // member the owner set to 0 calls lands here too, so drop the copy of the team this computer still holds.
        data.team = {
          ...t,
          members: [{ key: t.owner, name: 'Owner', cap: 5, used: 0 }],
          jobs: [],
          events: [],
          records: {},
          context: '',
          business: undefined,
          billingHistory: undefined,
          revision: e.revision!,
        }
        if (op === 'sync') data.lastSync = Date.now()
        save()
        message = e.message
        return view()
      }
      if (
        remote.owner !== t.owner ||
        !Number.isSafeInteger(remote.revision) ||
        !Array.isArray(remote.members) ||
        !Array.isArray(remote.jobs) ||
        remote.revision < t.revision
      )
        throw Error('Stale or unrelated project')
      data.team = { ...remote, key, dir: t.dir }
      if (op === 'sync') data.lastSync = Date.now()
      if (
        remote.members.some((m: Member) => m.key === key && m.received === data!.pending) ||
        remote.jobs.some((j: Job) => j.id === data!.pending)
      )
        delete data.pending
      const self = data.team.members.find((x) => x.key === key)
      if (data.pendingPool && self?.ack === data.pendingPool) {
        delete data.pendingPool
        delete data.pendingPoolOp
        message = self.rejection || 'Sharing update received.'
      }
      if (data.pendingPause && self?.pauseAck === data.pendingPause) {
        delete data.pendingPause
        message =
          self.pauseRejection ||
          (message && message !== 'Sharing update received.' ? message : 'Sharing pause confirmed by owner.')
      }
      save()
      if (data.pendingPause) await sendPause(data.team)
      else if (data.pausePending && !data.pendingPool) {
        data.pausePending = false
        data.offer = validateOffer(pausedOffer)
        await sendPause(data.team)
      }
      if (op === 'sync') await compute(data.team)
      return view()
    }
    if (op === 'pauseAll') {
      t.paused = !!d.paused
      logPool(t, t.paused ? 'Owner suspended the pool' : 'Owner resumed the pool')
    }
    if (op === 'sync') {
      for (const m of t.members.filter((x) => x.cap && x.key !== key)) {
        let cmd: any
        try {
          cmd = await this.read(t.dir, m.key + '.pool.json', m.key)
        } catch {}
        if (
          cmd?.author !== m.key ||
          cmd.owner !== key ||
          typeof cmd.nonce !== 'string' ||
          !/^[a-f0-9-]{36}$/.test(cmd.nonce) ||
          seen.includes(cmd.nonce)
        )
          cmd = undefined

        let pause: any
        try {
          pause = await this.read(t.dir, m.key + '.pause.json', m.key)
        } catch {}
        if (
          pause?.author !== m.key ||
          pause.owner !== key ||
          pause.pause !== true ||
          typeof pause.nonce !== 'string' ||
          !/^[a-f0-9-]{36}$/.test(pause.nonce) ||
          seen.includes(pause.nonce)
        )
          pause = undefined

        const freshPause =
          pause && Number.isSafeInteger(pause.created)
        if (cmd) {
          seen.push(cmd.nonce)
          m.ack = cmd.nonce
          delete m.rejection
          if (
            ['lend', 'offer', 'businessShare'].includes(cmd.action) &&
            (freshPause || (m.pauseAck && cmd.pauseAck !== m.pauseAck))
          ) {
            // Urgent signed pause supersedes pending lend/offer.
          } else {
            try {
              if (!Number.isSafeInteger(cmd.created) || Math.abs(Date.now() - cmd.created) > 86400000)
                throw Error('Expired action')
              if (cmd.action === 'approve' && cmd.rate !== t.business?.assessment)
                throw Error('Budget rates changed. Sync and approve again.')
              if (cmd.action === 'businessVerify') {
                const invite = data.invites?.[m.key]
                if (!invite || invite.expires < Date.now() || !t.business ||
                    invite.email.split('@')[1] !== t.business.domain ||
                    createHash('sha256').update(String(cmd.fields?.code)).digest('hex') !== invite.hash ||
                    (t.business.accounts[m.key] && t.business.accounts[m.key].email !== invite.email) ||
                    t.members.some(x => x.key !== m.key && (x.confirmedEmail === invite.email ||
                      t.business?.accounts[x.key]?.email === invite.email)))
                  throw Error('Invalid or expired invitation. Ask the owner for a new code.')
                m.confirmedEmail = invite.email
                delete m.emailInviteUntil
                delete data.invites![m.key]
                logPool(t, m.name + ' confirmed their work email')
              } else applyPool(t, m, cmd.action, cmd.fields)
            } catch (e) {
              m.rejection = String(e).slice(0, 150)
            }
          }
        }
        if (pause) {
          seen.push(pause.nonce)
          m.pauseAck = pause.nonce
          delete m.pauseRejection
          try {
            if (!freshPause) throw Error('Expired action')
            applyPool(t, m, 'offer', { offer: pausedOffer, pause: true })
          } catch (e) {
            m.pauseRejection = String(e).slice(0, 150)
          }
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
        const jobRoute: Route = routes.includes(req.route) ? req.route : 'api'
        let target: string | undefined
        if (req.target !== undefined && req.target !== null && req.target !== '') {
          if (typeof req.target !== 'string' || !valid(req.target)) continue
          const targetMember = t.members.find((x) => x.key === req.target)
          if (
            jobRoute !== 'volunteer' ||
            !targetMember?.cap ||
            !targetMember.offer?.volunteer ||
            targetMember.offer.limit <= 0 ||
            targetMember.offer.slots <= 0
          ) {
            seen.push(req.id)
            m.received = req.id
            if (req.id === data.pending) delete data.pending
            logPool(t, 'Rejected targeted task · ' + m.name + ' · target volunteer unavailable')
            continue
          }
          target = req.target
        }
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
            route: jobRoute,
            requested: jobRoute,
            ...(target ? { target } : {}),
            stage: jobRoute !== 'api' ? 'Queued' : 'Submitted',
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
      data.lastSync = Date.now()
      save()
      if (!t.paused) {
        const today = day()
        const activeDay = t.day === today
        const memberUsed = (m: Member) => (activeDay ? m.used : 0)
        const memberLent = (m: Member) => (activeDay ? (m.lent ?? 0) : 0)
        const memberBorrowed = (m: Member) => (activeDay ? (m.borrowed ?? 0) : 0)
        const canReserve = (authorKey: string) => {
          const m = t.members.find((x) => x.key === authorKey)
          const teamUsed = activeDay ? t.used : 0
          if (!m?.cap || teamUsed >= t.cap) return false
          if (memberUsed(m) < m.cap) return true
          if (memberBorrowed(m) >= (m.borrowLimit ?? 0)) return false
          return t.members.some((x) => x !== m && x.cap > memberUsed(x) && (x.lend ?? 0) > memberLent(x))
        }
        const eligible: Job[] = []
        let demoted = false
        let blockedReason = ''
        for (const candidate of t.jobs.filter((x) => x.stage === 'Approved')) {
          const author = t.members.find((m) => m.key === candidate.author)
          const approver = t.members.find((m) => m.key === candidate.approvedBy)
          if (!author?.cap || !approver?.cap || (!approver.manager && approver.key !== key)) {
            candidate.stage = 'Submitted'
            delete candidate.approvedBy
            demoted = true
            continue
          }
          if (!this.keys.openai) {
            blockedReason ||= 'Owner must configure the organization API key first'
            continue
          }
          if (Buffer.byteLength(JSON.stringify({ project: candidate.context, task: candidate.goal })) > 16000) {
            blockedReason ||= 'Shorten project context or objective'
            continue
          }
          if (t.business) {
            try {
              chargeBudget({ ...t, business: structuredClone(t.business) }, candidate.author, false)
            } catch (error) {
              blockedReason ||= String(error)
              continue
            }
          }
          if (!canReserve(candidate.author)) {
            blockedReason ||= 'Approved task waiting on daily budget'
            continue
          }
          eligible.push(candidate)
        }
        if (demoted) await publish()
        if (eligible.length) {
          const consumed = (authorKey: string) => {
            const m = t.members.find((x) => x.key === authorKey)
            return m ? memberUsed(m) + memberBorrowed(m) : 0
          }
          eligible.sort((a, b) => consumed(a.author) - consumed(b.author) || a.created - b.created)
          op = 'assess'
          d = { id: eligible[0].id }
        } else if (blockedReason && !message) {
          message = blockedReason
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
      if (!valid(d.key) || !sealable(d.key) || !d.name?.trim() || d.name.length > 50)
        throw Error('Enter a name and valid public key')
      checkCap(d.borrowLimit ?? 0)
      const old = t.members.find((m) => m.key === d.key)
      if (old) {
        old.borrowLimit = d.borrowLimit ?? 0
        old.lend = Math.min(old.lend ?? 0, d.cap)
        if (!d.cap) {
          delete old.offer
          delete old.emailInviteUntil
          if (data.invites) delete data.invites[old.key]
          if (t.business?.accounts[old.key]) t.business.accounts[old.key].pledge = 0
        }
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
        // Save both reservations together before dispatch. An interrupted call may have been billed.
        reserve(t, j.author)
        if (t.business) {
          chargeBudget(t, j.author, premium)
          const amount = premium ? t.business.premium : t.business.assessment
          j.budgetCents = (j.budgetCents ?? 0) + amount
          const provider = premium && j.category === 'coding' ? 'Anthropic' : 'OpenAI'
          const month = t.business.month
          const history = (t.billingHistory ??= [])
          let row = history.find(entry => entry.provider === provider && entry.month === month)
          if (!row) {
            row = { month, provider, calls: 0, cents: 0 }
            history.unshift(row)
            history.splice(24)
          }
          row.calls++
          row.cents += amount
          logPool(t, 'Business reservation $' + (amount / 100).toFixed(2) + ' · ' + j.id.slice(0, 8))
        }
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
