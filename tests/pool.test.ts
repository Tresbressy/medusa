import { expect, it } from 'vitest'
import { available, logPool, schedule, validateOffer } from '../src/pool'
import type { Job, Member, Team } from '../src/team'

const offer = { volunteer: true, model: '', limit: 3, slots: 1, start: 0, end: 0 }
const member = (key: string): Member => ({ key, name: key, cap: 1, used: 0, offer: { ...offer } })
function team(): Team {
  return {
    key: 'a',
    owner: 'a',
    members: [member('a'), member('b')],
    records: {},
    dir: '',
    context: '',
    revision: 0,
    used: 0,
    cap: 1,
    day: '',
    jobs: ['a', 'a', 'b'].map((author, i): Job => ({
      id: String(i),
      author,
      created: i,
      stage: 'Queued',
      route: 'volunteer',
      goal: 'task',
      context: '',
    })),
  }
}
it('checks signed offers and strips unexpected fields', () => {
  expect(validateOffer({ ...offer, manager: true })).toEqual(offer)
  for (const invalid of [
    { limit: 0.5 },
    { slots: 5 },
    { start: -1 },
    { end: 24 },
    { volunteer: 1 },
    { model: 'model:cloud' },
    { model: '../file' },
  ])
    expect(() => validateOffer({ ...offer, ...invalid })).toThrow()
})
it('handles UTC overnight windows, limits and rollover', () => {
  const m = member('a')
  m.offer = { ...offer, start: 22, end: 2 }
  m.contributionDay = '2026-01-01'
  m.contributed = 3
  for (const [time, result] of [
    ['01T23', false],
    ['02T01', true],
    ['02T02', false],
    ['02T22', true],
  ] as const)
    expect(available(m, 'volunteer', new Date('2026-01-' + time + ':00:00Z'))).toBe(result)
})
it('balances authors and workers and reserves once per ticket', () => {
  const t = team()
  schedule(t)
  expect(t.jobs.map((j) => j.worker)).toEqual(['a', undefined, 'b'])
  const [first, , last] = t.jobs
  const ticket = first.ticket
  schedule(t)
  expect(first.ticket).toBe(ticket)
  expect(t.members.map((m) => m.contributed)).toEqual([0, 0])
  first.stage = 'Accepted'
  t.members[0].contributed = 1
  first.offeredAt = last.offeredAt = Date.now() - 3600001
  schedule(t)
  expect(first.ticket).toBe(ticket)
  expect(last.ticket).toBeUndefined()
  expect(last.stage).toBe('Queued')
  expect(t.jobs[1].worker).toBe('b')
  t.members[0].cap = 0
  schedule(t)
  expect(first.stage).toBe('Declined')
})
it('honors pause and routes auto to local compute then volunteer then pending approval', () => {
  const t = team()
  t.members[1].offer!.model = 'small:latest'
  t.jobs.forEach((j) => {
    j.route = 'auto'
  })
  t.paused = true
  schedule(t)
  expect(t.jobs.every((j) => !j.ticket)).toBe(true)
  t.paused = false
  schedule(t)
  expect(t.jobs.map((j) => j.route)).toEqual(['compute', 'api', 'volunteer'])
  expect(t.jobs[1].stage).toBe('Submitted')
  expect(t.used).toBe(0)
  t.jobs[0].stage = 'Accepted'
  t.members[1].cap = 0
  schedule(t)
  expect(t.jobs[0].stage).toBe('Failed')
})
it('restores volunteer capacity on release and expiry using derived reservations', () => {
  const t = team()
  t.members = [member('a')]
  t.members[0].offer = { ...offer, limit: 1, slots: 2 }
  t.jobs = t.jobs.slice(0, 2)
  schedule(t)
  expect(t.jobs.map((j) => [j.stage, j.worker])).toEqual([
    ['Offered', 'a'],
    ['Queued', undefined],
  ])
  expect(t.members[0].contributed).toBe(0)
  expect(available(t.members[0], 'volunteer', new Date(), 1)).toBe(false)

  // Release restores capacity so the next queued task can be offered.
  t.jobs[0].stage = 'Queued'
  t.jobs[0].skipped = 'a'
  delete t.jobs[0].worker
  delete t.jobs[0].ticket
  delete t.jobs[0].offeredAt
  schedule(t)
  expect(t.jobs[0].stage).toBe('Queued')
  expect(t.jobs[1]).toMatchObject({ stage: 'Offered', worker: 'a' })

  // Expiry also restores capacity; accepted contribution remains counted once.
  t.jobs[1].offeredAt = Date.now() - 3600001
  t.jobs.push({ id: '2', author: 'a', created: 2, stage: 'Queued', route: 'volunteer', goal: 'third', context: '' })
  schedule(t)
  expect(t.jobs[1].stage).toBe('Queued')
  expect(t.jobs[2]).toMatchObject({ stage: 'Offered', worker: 'a' })

  t.jobs[2].stage = 'Accepted'
  t.members[0].contributed = 1
  t.jobs.push({ id: '3', author: 'a', created: 3, stage: 'Queued', route: 'volunteer', goal: 'fourth', context: '' })
  schedule(t)
  expect(t.jobs[3].stage).toBe('Queued')
  expect(t.jobs[3].worker).toBeUndefined()
})
it('routes targeted volunteer jobs without fallback and declines with reason', () => {
  const t = team()
  t.members[1].offer!.model = 'small:latest'
  t.jobs = [
    { id: 'busy', author: 'a', created: 0, stage: 'Queued', route: 'volunteer', target: 'b', goal: 'occupy', context: '' },
    { id: 't1', author: 'a', created: 1, stage: 'Queued', route: 'auto', target: 'b', goal: 'direct', context: '' },
  ]
  schedule(t)
  expect(t.jobs[0]).toMatchObject({ stage: 'Offered', worker: 'b', route: 'volunteer' })
  expect(t.jobs[1]).toMatchObject({ stage: 'Queued', route: 'volunteer' })
  expect(t.jobs[1].worker).toBeUndefined()

  // Expiry of targeted offer restores capacity, does not decline, and lets target take queued targeted work.
  t.jobs[0].offeredAt = Date.now() - 3600001
  schedule(t)
  expect(t.jobs[0].stage).toBe('Queued')
  expect(t.jobs[0].worker).toBeUndefined()
  expect(t.jobs[0].skipped).toBeUndefined()
  expect(t.jobs[1]).toMatchObject({ stage: 'Offered', worker: 'b', route: 'volunteer' })

  // Declined targeted job transitions to Declined with reason and never falls back.
  t.jobs[1].stage = 'Queued'
  t.jobs[1].skipped = 'b'
  delete t.jobs[1].worker
  delete t.jobs[1].ticket
  delete t.jobs[1].offeredAt
  schedule(t)
  expect(t.jobs[1].stage).toBe('Declined')
  expect(t.jobs[1].reason).toMatch(/declined/i)
  expect(t.jobs[1].worker).toBeUndefined()

  // Missing or disabled target while Queued or Offered is declined with reason.
  t.jobs.push(
    { id: 't2', author: 'a', created: 2, stage: 'Queued', route: 'auto', target: 'missing', goal: 'x', context: '' },
    { id: 't3', author: 'a', created: 3, stage: 'Offered', route: 'volunteer', target: 'b', worker: 'b', ticket: 'x', offeredAt: Date.now(), goal: 'y', context: '' },
  )
  t.members[1].cap = 0
  schedule(t)
  expect(t.jobs[2].stage).toBe('Declined')
  expect(t.jobs[2].reason).toBeTruthy()
  expect(t.jobs[3].stage).toBe('Declined')
  expect(t.jobs[3].reason).toBeTruthy()
})
it('prevents ping pong across multiple declines and offer expiry', () => {
  const t = team()
  t.jobs = [{ id: '0', author: 'a', created: 0, stage: 'Queued', route: 'volunteer', goal: 'task', context: '' }]
  schedule(t)
  expect(t.jobs[0].worker).toBe('a')

  t.jobs[0].stage = 'Queued'
  t.jobs[0].skipped = 'a'
  delete t.jobs[0].worker
  delete t.jobs[0].ticket
  delete t.jobs[0].offeredAt
  schedule(t)
  expect(t.jobs[0].worker).toBe('b')

  t.jobs[0].stage = 'Queued'
  t.jobs[0].skipped = 'a,b'
  delete t.jobs[0].worker
  delete t.jobs[0].ticket
  delete t.jobs[0].offeredAt
  schedule(t)
  expect(t.jobs[0].stage).toBe('Queued')
  expect(t.jobs[0].worker).toBeUndefined()

  // Expired untargeted offer skips the unresponsive worker instead of ping-ponging back.
  t.jobs.push({
    id: '1',
    author: 'a',
    created: 1,
    stage: 'Offered',
    route: 'volunteer',
    worker: 'a',
    ticket: 'old',
    offeredAt: Date.now() - 3600001,
    goal: 'expire',
    context: '',
  })
  schedule(t)
  expect(t.jobs[1].stage).toBe('Queued')
  expect(t.jobs[1].skipped).toBe('a')
  schedule(t)
  expect(t.jobs[1].worker).toBe('b')
})
it('avoids compute double attempts when a compute offer is withdrawn or expires', () => {
  const t = team()
  t.members.push({ ...member('c'), offer: { ...offer, volunteer: false, model: 'small:latest' } })
  t.members[1].offer = { ...offer, volunteer: false, model: 'small:latest' }
  t.jobs = [
    { id: 'c1', author: 'a', created: 0, stage: 'Queued', route: 'auto', goal: 'one', context: '' },
    { id: 'c2', author: 'a', created: 1, stage: 'Queued', route: 'compute', goal: 'two', context: '' },
  ]
  schedule(t)
  expect(t.jobs.every((j) => j.stage === 'Offered' && j.route === 'compute')).toBe(true)

  const w0 = t.jobs[0].worker!
  const w1 = t.jobs[1].worker!
  t.members.find((m) => m.key === w0)!.offer!.limit = 0
  t.jobs[1].offeredAt = Date.now() - 3600001
  schedule(t)
  expect(t.jobs[0].stage).toBe('Failed')
  expect(t.jobs[0].error).toBeTruthy()
  expect(t.jobs[1].stage).toBe('Failed')
  expect(t.jobs[1].error).toBeTruthy()

  // Even after the worker resumes, failed compute offers are never re-attempted.
  t.members.find((m) => m.key === w0)!.offer!.limit = 3
  schedule(t)
  expect(t.jobs[0].stage).toBe('Failed')
  expect(t.jobs[1].stage).toBe('Failed')
  expect(t.jobs[1].worker).toBe(w1)
})
it('keeps bounded newest-first events', () => {
  const t = team()
  for (let i = 0; i < 101; i++) logPool(t, String(i))
  expect(t.events).toHaveLength(100)
  expect(t.events![0].text).toBe('100')
})
