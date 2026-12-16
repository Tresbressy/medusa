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

export function available(m: Member, kind: Kind, now = new Date()): boolean {
  if (!m.offer || !m.cap) return false
  const { volunteer, model, limit, start, end } = m.offer
  if (kind === 'compute' ? !model : !volunteer) return false
  const used = m.contributionDay === now.toISOString().slice(0, 10) ? (m.contributed ?? 0) : 0
  const h = now.getUTCHours()
  return used < limit && (start < end ? h >= start && h < end : h >= start || h < end)
}

export function logPool(t: Team, text: string) {
  const events = (t.events ??= [])
  events.unshift({ at: Date.now(), text: text.slice(0, 240) })
  events.splice(100)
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
  const assigned = new Map<string, number>()
  const queue: Job[] = []
  for (const j of t.jobs) {
    if (!['Queued', 'Offered', 'Accepted'].includes(j.stage)) continue
    if (!members.get(j.author)?.cap) {
      j.stage = 'Declined'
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
    if (
      j.stage === 'Offered' &&
      (!m?.cap ||
        !m.offer?.limit ||
        !(j.route === 'compute' ? m.offer.model : m.offer.volunteer) ||
        now.getTime() - (j.offeredAt ?? 0) >= 3600000)
    ) {
      logPool(t, 'Offer expired or withdrawn · ' + j.id.slice(0, 8))
      j.stage = 'Queued'
      delete j.worker
      delete j.ticket
      delete j.offeredAt
      // Wait until the next sync before issuing a replacement ticket.
      continue
    }
    if (m) active.set(m.key, (active.get(m.key) ?? 0) + 1)
    assigned.set(j.author, (assigned.get(j.author) ?? 0) + 1)
  }
  if (t.paused) return
  const load = (key: string) => active.get(key) ?? 0
  const pick = (kind: Kind, skipped?: string) =>
    t.members
      .filter((m) => m.key !== skipped && available(m, kind, now) && load(m.key) < m.offer!.slots)
      .sort((a, b) => load(a.key) - load(b.key) || (a.contributed ?? 0) - (b.contributed ?? 0))[0]
  while (queue.length) {
    queue.sort(
      (a, b) => (assigned.get(a.author) ?? 0) - (assigned.get(b.author) ?? 0) || a.created - b.created,
    )
    const j = queue.shift()!
    const route = (j.requested ??= j.route ?? 'auto')
    const compute = route === 'auto' || route === 'compute' ? pick('compute', j.skipped) : undefined
    const worker =
      compute ?? (route === 'auto' || route === 'volunteer' ? pick('volunteer', j.skipped) : undefined)
    if (!worker) {
      if (route === 'api' || route === 'auto') {
        j.stage = 'Submitted'
        j.route = 'api'
        logPool(t, 'Awaiting organization approval · ' + j.id.slice(0, 8))
      }
      continue
    }
    j.worker = worker.key
    j.route = compute ? 'compute' : 'volunteer'
    j.stage = 'Offered'
    j.ticket = randomUUID()
    j.offeredAt = now.getTime()
    worker.contributed = (worker.contributed ?? 0) + 1
    active.set(worker.key, load(worker.key) + 1)
    assigned.set(j.author, (assigned.get(j.author) ?? 0) + 1)
    logPool(t, worker.name + ' · ' + j.route + ' offer · ' + j.id.slice(0, 8))
  }
}
