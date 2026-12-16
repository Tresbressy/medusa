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
  expect(t.members.map((m) => m.contributed)).toEqual([1, 1])
  first.stage = 'Accepted'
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
it('keeps bounded newest-first events', () => {
  const t = team()
  for (let i = 0; i < 101; i++) logPool(t, String(i))
  expect(t.events).toHaveLength(100)
  expect(t.events![0].text).toBe('100')
})
