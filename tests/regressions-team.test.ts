import { expect, it } from 'vitest'
import { Workspace } from '../src/team'
import { Store } from '../src/store'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, copyFileSync } from 'node:fs'
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'medusa-team-'))
  const client = (seed: string) =>
    new Workspace(
      new Store(':memory:'),
      resolve('team/target/release/medusa-team.exe'),
      dir,
      () => seed.repeat(32),
      { openai: 'dummy', anthropic: 'dummy' },
    )
  const owner = client('11'),
    member = client('22')
  const native = owner.rpc
  owner.rpc = async (v) =>
    v.op === 'premium'
      ? { answer: 'Premium', tokens: 2 }
      : v.op === 'assess'
        ? {
            answer: 'Baseline',
            category: 'coding',
            complexity: 5,
            size: 4,
            tokens: 1,
            candidate: 'claude-opus-5-5',
          }
        : native(v)
  const h = (op: string, d?: any) => owner.act('p', op, d),
    m = (op: string, d?: any) => member.act('c', op, d)
  const host = await h('create', { dir })
  const remote = await m('join', { dir, owner: host.key })
  await h('member', { name: 'M', key: remote.key, cap: 5 })
  await h('policy', { context: 'notes', cap: 10 })
  await m('sync')
  return { dir, h, m, host, owner, native }
}
it('BUG D: a request that expires before the owner syncs locks the member out of submitting', async () => {
  const { h, m } = await setup()
  await m('submit', { goal: 'first task' })
  const realNow = Date.now
  Date.now = () => realNow() + 8 * 86400000 // owner syncs 8 days later
  try {
    await h('sync')
    await m('sync')
    // Expected: the member is told the request expired and can submit again.
    await m('submit', { goal: 'second task' })
  } finally {
    Date.now = realNow
  }
}, 30000)
it('BUG E: the owner has already read the Astra answer, so the "randomized" comparison is not blind', async () => {
  const { h, m } = await setup()
  await m('submit', { goal: 'Build a feature' })
  const id = (await h('sync')).team!.jobs[0].id
  const shownBeforeCompare = (await h('assess', { id })).team!.jobs[0].answer
  const options = (await h('premium', { id })).team!.jobs[0].options!
  // Expected: nothing the owner saw before identifies an option. Actual: the earlier answer is one of them.
  expect(options.includes(shownBeforeCompare!), 'Astra answer was shown before comparison').toBe(
    false,
  )
}, 30000)
it('BUG F: an owner-signed request file replayed as the manifest crashes member sync', async () => {
  const { dir, h, m, host } = await setup()
  await h('submit', { goal: 'owner task' }) // writes <owner>.json signed by the owner
  copyFileSync(join(dir, host.key + '.json'), join(dir, 'medusa-team.json'))
  // Expected: rejected as "Stale or unrelated project". Actual: TypeError.
  await expect(m('sync')).rejects.toThrow('Stale or unrelated project')
}, 30000)
it('BUG J: input the Rust service would reject is refused before a call is reserved', async () => {
  const { h, m, owner, native } = await setup()
  owner.rpc = native // the real service, which rejects oversized input before any network call
  await h('policy', { context: '"'.repeat(6900), cap: 10 })
  await m('sync')
  await m('submit', { goal: '"'.repeat(5000) })
  const id = (await h('sync')).team!.jobs[0].id
  await expect(h('assess', { id })).rejects.toThrow('Shorten project context or objective')
  const t = (await h('get')).team!
  expect(t.used, 'organization calls used').toBe(0)
  expect(t.jobs[0].stage).toBe('Submitted')
}, 30000)
it('K: a premium call that fails gives back the baseline answer the team paid for', async () => {
  const { h, m, owner } = await setup()
  await m('submit', { goal: 'Build a feature' })
  const id = (await h('sync')).team!.jobs[0].id
  await h('assess', { id })
  const assess = owner.rpc
  owner.rpc = async (v) => (v.op === 'premium' ? Promise.reject(Error('429')) : assess(v))
  const job = (await h('premium', { id })).team!.jobs[0]
  expect(job.stage).toBe('Failed')
  expect(job.answer).toBe('Baseline')
}, 30000)
it('K: declining a job at premium review gives back the baseline answer', async () => {
  const { h, m } = await setup()
  await m('submit', { goal: 'Build a feature' })
  const id = (await h('sync')).team!.jobs[0].id
  await h('assess', { id })
  const job = (await h('decline', { id })).team!.jobs[0]
  expect(job.stage).toBe('Declined')
  expect(job.answer).toBe('Baseline')
}, 30000)
it("L: the owner's own expired request no longer blocks the owner's next submit", async () => {
  const { h } = await setup()
  await h('submit', { goal: 'owner task' })
  const realNow = Date.now
  Date.now = () => realNow() + 8 * 86400000
  try {
    await h('sync')
    await h('submit', { goal: 'second owner task' })
  } finally {
    Date.now = realNow
  }
}, 30000)
it('B13: a job left Processing by a crash is failed on reopen, never retried', async () => {
  const { h, owner } = await setup()
  await h('submit', { goal: 'Build a feature' })
  const id = (await h('sync')).team!.jobs[0].id
  await h('assess', { id })
  // Simulate quitting mid premium call: reserved, Processing, baseline still held back.
  const data = owner.store.get<any>('projects', 'team:p')
  data.team.used++
  data.team.jobs[0].stage = 'Processing'
  const used = data.team.used
  owner.store.put('projects', 'team:p', data)
  const calls: string[] = []
  const rpc = owner.rpc
  owner.rpc = async (v) => (calls.push(v.op), rpc(v))
  const t = (await h('get')).team!
  expect(t.jobs[0].stage).toBe('Failed')
  expect(t.jobs[0].error).toContain('Interrupted: the call may or may not have completed')
  expect(t.jobs[0].answer).toBe('Baseline')
  expect(t.used).toBe(used)
  expect(calls.filter((op) => op === 'assess' || op === 'premium')).toEqual([])
}, 30000)
it('R2: a team folder that is the drive root holding the repository is refused', async () => {
  const { overlaps } = await import('../src/team')
  expect(overlaps('C:\\', 'C:/code/repo')).toBe(true)
  expect(overlaps('C:\\code', 'C:/code/repo')).toBe(true)
  expect(overlaps('C:\\code\\repo\\team', 'C:/code/repo')).toBe(true)
  expect(overlaps('C:\\code\\repo-team', 'C:/code/repo')).toBe(false)
  expect(overlaps('D:\\', 'C:/code/repo')).toBe(false)
})
