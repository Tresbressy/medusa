import { randomUUID } from 'node:crypto'
import type { Team, Member, Job } from './team'
import { currentPlan } from './plan'

export type Offer = {
  volunteer: boolean
  model: string
  limit: number
  slots: number
  start: number
  end: number
}
type Kind = 'volunteer' | 'compute'

export function validModel(model: string) {
  return (
    typeof model === 'string' &&
    model.length <= 128 &&
    !/cloud/i.test(model) &&
    /^[\w][\w.-]*(?:\/[\w][\w.-]*)?(?::[\w][\w.-]*)?$/.test(model)
  )
}

export function validateOffer(raw: any): Offer {
  const { volunteer, model, limit, slots, start, end } = raw ?? {}
  if (typeof volunteer !== 'boolean' || (model !== '' && !validModel(model)))
    throw Error('Choose an installed local Ollama model or leave it blank')
  if (
    ![limit, slots, start, end].every(Number.isInteger) ||
    limit < 0 ||
    limit > 1000 ||
    slots < 1 ||
    slots > currentPlan().workers ||
    start < 0 ||
    start > 23 ||
    end < 0 ||
    end > 23
  )
    throw Error('Check the daily limit, worker count and UTC hours')
  return { volunteer, model, limit, slots, start, end }
}

export function available(m: Member, kind: Kind, now = new Date(), reserved = 0): boolean {
  if (!m.offer || !m.cap) return false
  const { volunteer, model, limit, start, end } = m.offer
  if (kind === 'compute' ? !model : !volunteer) return false
  const used = (m.contributionDay === now.toISOString().slice(0, 10) ? (m.contributed ?? 0) : 0) + reserved
  const h = now.getUTCHours()
  return used < limit && (start < end ? h >= start && h < end : h >= start || h < end)
}

export function logPool(t: Team, text: string) {
  const events = (t.events ??= [])
  events.unshift({ at: Date.now(), text: text.slice(0, 240) })
  events.splice(100)
}

const skippedOf = (j: Job) => new Set([...(j.declined ?? []), ...(j.skipped ?? '').split(',').filter(Boolean)])

function addSkipped(j: Job, key: string) {
  const skipped = skippedOf(j)
  skipped.add(key)
  j.skipped = [...skipped].join(',')
}

export function schedule(t: Team) {
  const now = new Date()
  const day = now.toISOString().slice(0, 10)
  const members = new Map(t.members.map((m) => [m.key, m]))
  for (const m of t.members) {
    if (m.contributionDay === day) continue
    m.contributionDay = day
    m.contributed = 0
  }
  const active = new Map<string, number>()
  const reserved = new Map<string, number>()
  const assigned = new Map<string, number>()
  const queue: Job[] = []
  const decline = (j: Job, reason: string, log = reason) => {
    j.stage = 'Declined'
    j.reason = reason
    delete j.worker
    delete j.ticket
    delete j.offeredAt
    logPool(t, log + ' · ' + j.id.slice(0, 8))
  }
  const declineTarget = (j: Job) => {
    if (!j.target) return false
    const target = members.get(j.target)
    if (!target?.cap) {
      decline(j, 'Targeted volunteer is inactive or not a member.')
      return true
    }
    if (skippedOf(j).has(j.target)) {
      decline(j, target.name + ' declined the targeted task.', 'Targeted task declined · ' + target.name)
      return true
    }
    return false
  }
  for (const j of t.jobs) {
    if (!['Queued', 'Offered', 'Accepted'].includes(j.stage)) continue
    if (!members.get(j.author)?.cap) {
      j.stage = 'Declined'
      j.reason = 'Requesting member is inactive.'
      logPool(t, 'Request withdrawn · inactive member · ' + j.id.slice(0, 8))
      continue
    }
    if (j.stage === 'Queued') {
      queue.push(j)
      continue
    }
    const m = members.get(j.worker ?? '')
    // Accepted work may be in progress. Never silently assign it to someone else.
    if (j.stage === 'Accepted' && !m?.cap) {
      j.stage = 'Failed'
      j.error = 'Assigned member disabled. Review existing work before retrying.'
      logPool(t, j.error)
      continue
    }
    if (j.stage === 'Offered') {
      const expired = now.getTime() - (j.offeredAt ?? 0) >= 3600000
      const invalidOffer =
        !m?.cap ||
        !m.offer?.limit ||
        !(j.route === 'compute' ? m.offer.model : m.offer.volunteer) ||
        (!!j.target && (j.route === 'compute' || j.worker !== j.target || skippedOf(j).has(j.target)))
      if (invalidOffer || expired) {
        if (j.route === 'compute' && !j.target) {
          j.stage = 'Failed'
          j.error = 'Compute offer expired or withdrawn. Review existing work before retrying.'
          delete j.ticket
          delete j.offeredAt
          logPool(t, j.error)
          continue
        }
        if (declineTarget(j)) continue
        logPool(t, 'Offer expired or withdrawn · ' + j.id.slice(0, 8))
        if (expired && j.worker && !j.target) addSkipped(j, j.worker)
        j.stage = 'Queued'
        delete j.worker
        delete j.ticket
        delete j.offeredAt
        // Wait until the next sync before issuing a replacement ticket.
        continue
      }
      if (m) reserved.set(m.key, (reserved.get(m.key) ?? 0) + 1)
    }
    if (m) active.set(m.key, (active.get(m.key) ?? 0) + 1)
    assigned.set(j.author, (assigned.get(j.author) ?? 0) + 1)
  }
  if (t.paused) return
  const load = (key: string) => active.get(key) ?? 0
  const res = (key: string) => reserved.get(key) ?? 0
  const eligible = (m: Member, kind: Kind) => available(m, kind, now, res(m.key)) && load(m.key) < m.offer!.slots
  const pick = (kind: Kind, skipped: Set<string>) =>
    t.members
      .filter((m) => !skipped.has(m.key) && eligible(m, kind))
      .sort(
        (a, b) =>
          load(a.key) - load(b.key) || (a.contributed ?? 0) + res(a.key) - ((b.contributed ?? 0) + res(b.key)),
      )[0]
  while (queue.length) {
    queue.sort(
      (a, b) =>
        (assigned.get(a.author) ?? 0) - (assigned.get(b.author) ?? 0) ||
        Number(!!b.target) - Number(!!a.target) ||
        a.created - b.created,
    )
    const j = queue.shift()!
    const skipped = skippedOf(j)
    let worker: Member | undefined
    let chosen: Kind = 'volunteer'
    if (j.target) {
      if (declineTarget(j)) continue
      const target = members.get(j.target)!
      j.requested ??= 'volunteer'
      j.route = 'volunteer'
      if (!eligible(target, 'volunteer')) continue
      worker = target
    } else {
      const route = (j.requested ??= j.route ?? 'auto')
      const compute = route === 'auto' || route === 'compute' ? pick('compute', skipped) : undefined
      worker = compute ?? (route === 'auto' || route === 'volunteer' ? pick('volunteer', skipped) : undefined)
      chosen = compute ? 'compute' : 'volunteer'
      if (!worker) {
        if (route === 'api' || route === 'auto') {
          j.stage = 'Submitted'
          j.route = 'api'
          logPool(t, 'Awaiting organization approval · ' + j.id.slice(0, 8))
        }
        continue
      }
    }
    j.worker = worker.key
    j.route = chosen
    j.stage = 'Offered'
    j.ticket = randomUUID()
    j.offeredAt = now.getTime()
    reserved.set(worker.key, res(worker.key) + 1)
    active.set(worker.key, load(worker.key) + 1)
    assigned.set(j.author, (assigned.get(j.author) ?? 0) + 1)
    logPool(t, worker.name + ' · ' + j.route + ' offer · ' + j.id.slice(0, 8))
  }
}
