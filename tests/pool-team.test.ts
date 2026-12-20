import { it, expect, vi } from 'vitest'
import { Workspace } from '../src/team'
import { Store } from '../src/store'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pool-'))
  const client = (seed: string) =>
    new Workspace(
      new Store(':memory:'),
      resolve('team/target/release/medusa-team.exe'),
      dir,
      () => seed.repeat(32),
      { openai: 'fake' },
    )
  const owner = client('11'),
    worker = client('22')
  const h = (op: string, d?: object) => owner.act('project', op, d),
    w = (op: string, d?: object) => worker.act('local', op, d)
  const host = await h('create', { dir })
  const member = await w('join', { dir, owner: host.key })
  const account = { name: 'Sam', key: member.key, cap: 3 }
  await h('member', account)
  await w('sync')
  return { owner, worker, h, w, account }
}
const offer = {
  volunteer: true,
  model: '',
  limit: 3,
  slots: 1,
  start: 0,
  end: 0,
}
it('signs, assigns, accepts and returns a volunteer result once', async () => {
  const { h, w, account, worker } = await setup()
  await w('offer', { offer })
  await h('submit', { goal: 'write a test', route: 'volunteer' })
  const job = (await h('sync')).team!.jobs[0]
  const id = job.id
  expect(job.worker).toBe(account.key)
  await w('sync')
  expect(worker.snapshot('local')?.jobs[0].canAccept).toBe(true)
  expect(worker.snapshot('local')?.volunteers).toBe(0)
  await expect(w('answer', { id, answer: 'premature' })).rejects.toThrow()
  await w('accept', { id })
  await h('sync')
  await w('sync')
  expect(worker.snapshot('local')?.volunteers).toBe(0)
  await w('answer', { id, answer: 'done' })
  await h('sync')
  expect((await h('sync')).team!.jobs[0]).toMatchObject({
    stage: 'Complete',
    answer: 'done',
  })
  await w('sync')
  expect(worker.snapshot('local')?.volunteers).toBe(1)
  await w('poolPause')
  expect(worker.snapshot('local')?.sharing).toBe(false)
  expect((await h('sync')).team!.members[1].offer?.limit).toBe(0)
}, 30000)
it('respects manager permission and reserves only once across repeated sync', async () => {
  const { h, w, account, owner } = await setup()
  const rpc = owner.rpc
  let calls = 0
  owner.rpc = async (d) => (d.op === 'assess' ? { answer: 'plan', tokens: ++calls } : rpc(d))
  await h('submit', { goal: 'plan' })
  const id = (await h('sync')).team!.jobs[0].id
  await w('sync')
  await expect(w('approve', { id })).rejects.toThrow()
  await h('member', { ...account, manager: true })
  await w('sync')
  await w('approve', { id })
  await h('sync')
  expect((await h('sync')).team!.used).toBe(1)
  expect(calls).toBe(1)
}, 30000)
it('auto routes only to opted in compute and never repeats a ticket', async () => {
  const { h, w, worker, owner } = await setup()
  const model = vi.fn(async () => 'local result')
  worker.infer = model
  await w('offer', { offer: { ...offer, model: 'llama', slots: 2, limit: 1 } })
  await h('submit', { route: 'auto', goal: 'model task' })
  await h('pauseAll', { paused: true })
  await h('sync')
  await w('sync')
  expect(model).not.toHaveBeenCalled()
  await h('pauseAll', { paused: false })
  await h('sync')
  expect(owner.snapshot('project')).toMatchObject({ volunteers: 0, compute: 0 })
  await w('sync')
  await w('sync')
  expect(model).toHaveBeenCalledTimes(1)
  expect((await h('sync')).team!.jobs[0].answer).toBe('local result')
}, 30000)

it('lends only within opt-in, borrower and workspace caps, with pause revocation', async () => {
  const { owner, h, w, account } = await setup()
  await h('member', { ...account, cap: 1, borrowLimit: 2 })
  await h('lend', { lend: 1 })
  const rpc = owner.rpc
  owner.rpc = async (d) => (d.op === 'assess' ? { answer: 'plan', tokens: 1 } : rpc(d))
  for (let i = 0; i < 3; i++) {
    await w('sync')
    await w('submit', { goal: 'plan ' + i })
    const id = (await h('sync')).team!.jobs[0].id
    if (i < 2) await h('assess', { id })
    else await expect(h('assess', { id })).rejects.toThrow('budget')
  }
  const team = (await h('poolPause')).team!
  expect(team.members[0]).toMatchObject({ lent: 1, lend: 0 })
  expect(team.members[1].borrowed).toBe(1)
  expect(team.used).toBe(2)
}, 30000)

it('keeps a direct offer private to its assignee for actions and restores a declined slot', async () => {
  const { h, w, account, worker } = await setup()
  const host = await h('get')
  const other = new Workspace(new Store(':memory:'), resolve('team/target/release/medusa-team.exe'),
    host.team!.dir, () => '33'.repeat(32), {})
  const third = (op: string, fields?: object) => other.act('third', op, fields)
  const { key } = await third('join', { dir: host.team!.dir, owner: host.key })
  await h('member', { key, cap: 2, name: 'Lee' })
  await third('sync')
  await third('offer', { offer })
  await w('offer', { offer: { ...offer, limit: 1 } })
  await h('sync')
  await w('sync')
  await third('sync')
  const request = { goal: 'Check empty cart', route: 'volunteer', target: account.key }
  await h('submit', request)
  const job = (await h('sync')).team!.jobs[0]
  expect(job.worker).toBe(account.key)
  await third('sync')
  expect(other.snapshot('third')?.jobs[0].canAccept).toBe(false)
  await expect(third('accept', { id: job.id })).rejects.toThrow()
  await w('sync')
  expect(worker.snapshot('local')?.jobs[0].canRelease).toBe(true)
  await w('release', { id: job.id })
  await h('sync')
  await w('sync')
  await h('submit', { ...request, goal: 'Check full cart' })
  const next = (await h('sync')).team!
  expect(next.jobs[0].worker).toBe(account.key)
  expect(next.jobs[1].worker).not.toBe(key)
  await w('sync')
  await w('accept', { id: next.jobs[0].id })
  await h('sync')
  await w('sync')
  expect(worker.snapshot('local')?.jobs[0].canAnswer).toBe(true)
}, 30000)

it('blocks borrowing with no permission and charges only once after permission is granted', async () => {
  const { owner, h, w, account } = await setup()
  const rpc = owner.rpc
  const assess = vi.fn(async () => ({ answer: 'ok', tokens: 1 }))
  owner.rpc = async d => d.op === 'assess' ? assess() : rpc(d)
  await h('lend', { lend: 2 })
  await h('member', { ...account, cap: 1 })
  for (const goal of ['own', 'borrow']) {
    await w('sync')
    await w('submit', { goal })
    const { id } = (await h('sync')).team!.jobs[0]
    if (goal === 'borrow') {
      await expect(h('assess', { id })).rejects.toThrow('budget')
      expect(assess).toHaveBeenCalledTimes(1)
      await h('member', { ...account, cap: 1, borrowLimit: 1 })
    }
    await h('approve', { id })
    await h('sync')
    await h('sync')
  }
  expect(assess).toHaveBeenCalledTimes(2)
  expect((await h('get')).team!.members[1].borrowed).toBe(1)
}, 30000)

it('a delayed pledge cannot undo a newer pause, and new consent can restore lending', async () => {
  const { h, w, account } = await setup()
  const { rename } = await import('node:fs/promises')
  const path = join((await h('get')).team!.dir, account.key + '.pool.json')
  await w('lend', { lend: 2 })
  await rename(path, path + '.delayed')
  await w('poolPause')
  expect((await h('sync')).team!.members[1].lend).toBe(0)
  await rename(path + '.delayed', path)
  expect((await h('sync')).team!.members[1].lend).toBe(0)
  await w('sync')
  await w('lend', { lend: 1 })
  expect((await h('sync')).team!.members[1].lend).toBe(1)
}, 30000)
