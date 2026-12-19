import { it, expect } from 'vitest'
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

it('confirms the named key once, without granting an allocation or publishing the invite', async () => {
  const { h, w, account } = await setup()
  const policy = { domain: 'example.com', cap: 10000, assessment: 100, premium: 300 }
  await h('businessPolicy', policy)
  await w('sync')
  const input = { key: account.key, email: 'sam@example.com' }
  await expect(w('businessInvite', input)).rejects.toThrow()
  await expect(h('businessInvite', { ...input, email: 'sam@example.com.other' })).rejects.toThrow()
  const first = (await h('businessInvite', input)).invitation!
  const second = (await h('businessInvite', input)).invitation!
  const member = await w('sync')
  expect(JSON.stringify(member)).not.toContain(second.code)
  await w('businessVerify', { code: first.code })
  expect((await h('sync')).team!.members[1].confirmedEmail).toBeUndefined()
  await w('sync')
  await w('businessVerify', { code: second.code })
  const verified = (await h('sync')).team!
  expect(verified.members[1].confirmedEmail).toBe(input.email)
  expect(verified.business!.accounts[account.key]).toBeUndefined()
  await expect(h('businessAccount', {key: verified.owner, email: input.email, allocation: 500, borrowLimit: 0}))
    .rejects.toThrow('confirmed by another')
  await w('sync')
  await expect(w('businessVerify', { code: second.code })).rejects.toThrow()
  await expect(h('businessAccount', { ...input, email: 'different@example.com', allocation: 500, borrowLimit: 0 })).rejects.toThrow()
}, 45000)

it('requires fresh approval after rate changes and retains the charge after archiving', async () => {
  const { h, owner } = await setup()
  const key = (await h('get')).key
  const policy = { domain: 'example.com', cap: 10000, assessment: 100, premium: 300 }
  await h('businessPolicy', policy)
  await h('businessAccount', { key, email: 'owner@example.com', allocation: 500, borrowLimit: 0 })
  const real = owner.rpc
  let paid = 0
  owner.rpc = async d => {
    if (d.op !== 'assess') return real(d)
    paid++
    return { answer: 'done', tokens: 10 }
  }
  await h('submit', { goal: 'verify pricing' })
  const id = (await h('sync')).team!.jobs[0].id
  await h('approve', { id })
  await h('businessPolicy', { ...policy, assessment: 120 })
  expect((await h('sync')).team!.jobs[0].stage).toBe('Submitted')
  expect(paid).toBe(0)
  await h('approve', { id })
  await h('sync')
  await h('archive', { id })
  const state = (await h('sync')).team!
  expect(paid).toBe(1)
  expect(state.billingHistory).toEqual([{ provider: 'OpenAI', month: state.business!.month, cents: 120, calls: 1 }])
  expect(state.business!.accounts[key].spent).toBe(120)
}, 45000)
