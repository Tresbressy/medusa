import { expect, it } from 'vitest'
import { Workspace, promoted } from '../src/team'
import { Store } from '../src/store'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
it('authenticates members, budgets provider calls and never accepts member-picked models', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'team-'))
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
  let calls = 0
  owner.rpc = async (v) => {
    if (v.op === 'premium' || v.op === 'assess') {
      calls++
      return v.op === 'premium'
        ? { answer: 'Premium', tokens: 200 }
        : {
            answer: 'Baseline',
            category: 'coding',
            complexity: 5,
            size: 4,
            tokens: 100,
            candidate: 'claude-opus-5-5',
          }
    }
    return native(v)
  }
  const h = (op: string, d?: any) => owner.act('project', op, d)
  const m = (op: string, d?: any) => member.act('checkout', op, d)
  const host = await h('create', { dir })
  const remote = await m('join', { dir, owner: host.key })
  await expect(m('submit', { goal: 'x' })).rejects.toThrow('membership')
  await h('member', { name: 'M', key: remote.key, cap: 2 })
  await h('policy', { context: 'team notes', cap: 3 })
  await m('sync')
  await m('submit', { goal: 'Build a feature', model: 'anything' })
  await expect(m('submit', { goal: 'overwrite' })).rejects.toThrow('awaiting')
  const a = (await h('sync')).team!.jobs[0],
    id = a.id
  expect(a.context).toBe('team notes')
  expect(a).not.toHaveProperty('model')
  expect((await h('sync')).team!.jobs).toHaveLength(1)
  await expect(m('premium', { id })).rejects.toThrow('Owner only')
  await expect(h('premium', { id })).rejects.toThrow('not eligible')
  expect(calls).toBe(0)
  const classified = await h('assess', { id })
  expect(classified.team!.jobs[0].stage).toBe('Premium review')
  expect(calls).toBe(1)
  const compared = await h('premium', { id })
  expect(compared.team!.jobs[0].stage).toBe('Compare')
  const result = await h('vote', { id, pick: compared.team!.jobs[0].options!.indexOf('Premium') })
  expect(promoted(result.team!, 'coding')).toBe(false)
  expect(result.team!.records.coding.wins).toBe(1)
  expect((await m('sync')).team!.jobs[0].answer).toBe('Premium')
  await m('submit', { goal: 'new task' })
  const next = await h('sync')
  await expect(h('assess', { id: next.team!.jobs[0].id })).rejects.toThrow('budget')
  expect(calls).toBe(2)
  const path = join(dir, 'medusa-team.json')
  const raw = readFileSync(path, 'utf8')
  expect(raw).not.toContain('dummy')
  const legacy = mkdtempSync(join(tmpdir(), 'legacy-team-'))
  writeFileSync(join(legacy, 'nexus-team.json'), raw)
  // A member, so the sealed manifest opens under its pre-rename name too.
  const joined = await member.act('legacy', 'join', { dir: legacy, owner: host.key })
  expect(joined.team!.jobs[0].goal).toBe('new task')
  expect(raw).not.toContain('new task')
  const env = JSON.parse(raw)
  const sealed = JSON.parse(env.body)
  sealed.data = (sealed.data[0] === 'A' ? 'B' : 'A') + sealed.data.slice(1)
  writeFileSync(path, JSON.stringify({ ...env, body: JSON.stringify(sealed) }))
  await expect(m('sync')).rejects.toThrow()
}, 30000)
