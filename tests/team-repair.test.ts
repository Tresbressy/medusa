import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Store } from '../src/store'
import { Workspace } from '../src/team'
import { open } from '../src/seal'

const tempDirs: string[] = []
const exe = resolve('team/target/release/medusa-team.exe')

function makeEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'team-repair-'))
  tempDirs.push(dir)
  const client = (seed: string, keys: { openai?: string; anthropic?: string } = { openai: 'dummy', anthropic: 'dummy' }) =>
    new Workspace(new Store(':memory:'), exe, dir, () => seed.repeat(32), keys)
  return { dir, client }
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

it('urgent signed pause supersedes pending lend/offer and preserves pending work delivery', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const member = client('22')
  const h = (op: string, d?: any) => owner.act('host', op, d)
  const m = (op: string, d?: any) => member.act('member', op, d)

  const host = await h('create', { dir })
  const joined = await m('join', { dir, owner: host.key })
  await h('member', { name: 'M', key: joined.key, cap: 3 })
  await m('sync')

  // Member lends 2 calls, then pauses before owner syncs.
  await m('lend', { lend: 2 })
  const paused = await m('poolPause')
  expect(paused.pendingPool).toBe(true)
  expect(paused.offer?.limit).toBe(0)
  await expect(m('lend', { lend: 1 })).rejects.toThrow('Sync the previous action first')
  await expect(
    m('offer', { offer: { volunteer: true, model: '', limit: 2, slots: 1, start: 0, end: 0 } }),
  ).rejects.toThrow('Sync the previous action first')

  const afterOwnerSync = await h('sync')
  const mOnOwner = afterOwnerSync.team!.members.find((x) => x.key === joined.key)!
  expect(mOnOwner.lend).toBe(0)
  expect(mOnOwner.offer?.limit).toBe(0)
  expect(mOnOwner.offer?.volunteer).toBe(false)

  const confirmed = await m('sync')
  expect(confirmed.pendingPool).toBe(false)
  expect(confirmed.message).toContain('confirmed')

  // Pending offer is also superseded immediately by urgent pause.
  await m('offer', { offer: { volunteer: true, model: '', limit: 4, slots: 1, start: 0, end: 0 } })
  await m('poolPause')
  const ownerAfterOfferPause = await h('sync')
  expect(ownerAfterOfferPause.team!.members.find((x) => x.key === joined.key)!.offer?.limit).toBe(0)
  expect((await m('sync')).pendingPool).toBe(false)

  // Resuming sharing works after pause confirmation, and pausing after sending an answer does not drop the answer.
  await m('offer', { offer: { volunteer: true, model: '', limit: 2, slots: 1, start: 0, end: 0 } })
  await h('sync')
  await m('sync')
  await m('submit', { goal: 'Deliver answer then pause', route: 'volunteer' })
  await h('sync')
  await m('sync')
  const jobId = (await m('get')).team!.jobs[0].id
  await m('accept', { id: jobId })
  await h('sync')
  await m('sync')

  await m('answer', { id: jobId, answer: 'Completed findings' })
  const pausedAfterAnswer = await m('poolPause')
  expect(pausedAfterAnswer.pendingPool).toBe(true)

  const finalOwner = await h('sync')
  expect(finalOwner.team!.jobs[0].stage).toBe('Complete')
  expect(finalOwner.team!.jobs[0].answer).toBe('Completed findings')
  expect(finalOwner.team!.members.find((x) => x.key === joined.key)!.offer?.limit).toBe(0)
  expect((await m('sync')).pendingPool).toBe(false)
}, 45000)

it('skips blocked approved jobs fairly without stalling eligible work', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const alice = client('22')
  const bob = client('33')
  const carol = client('44')
  const native = owner.rpc
  owner.rpc = async (v) => {
    if (v.op === 'assess') {
      return {
        answer: 'Done: ' + v.goal,
        category: 'general',
        complexity: 2,
        size: 1,
        reason: 'ok',
        tokens: 10,
      }
    }
    return native(v)
  }
  const h = (op: string, d?: any) => owner.act('host', op, d)
  const a = (op: string, d?: any) => alice.act('a', op, d)
  const b = (op: string, d?: any) => bob.act('b', op, d)
  const c = (op: string, d?: any) => carol.act('c', op, d)

  const host = await h('create', { dir })
  const aJoin = await a('join', { dir, owner: host.key })
  const bJoin = await b('join', { dir, owner: host.key })
  const cJoin = await c('join', { dir, owner: host.key })
  await h('member', { name: 'Alice', key: aJoin.key, cap: 1 })
  await h('member', { name: 'Bob', key: bJoin.key, cap: 3 })
  await h('member', { name: 'Carol', key: cJoin.key, cap: 3 })
  await Promise.all([a('sync'), b('sync'), c('sync')])

  // Exhaust Alice's 1-call daily cap.
  await a('submit', { goal: 'Alice initial' })
  const s1 = await h('sync')
  await h('assess', { id: s1.team!.jobs[0].id })
  await a('sync')

  // Approve funded Bob task first, then newer unfunded Alice task (which sits at jobs[0]).
  await b('submit', { goal: 'Bob funded' })
  const s2 = await h('sync')
  const bobJobId = s2.team!.jobs[0].id

  await a('submit', { goal: 'Alice unfunded' })
  const s3 = await h('sync')
  const aliceJobId = s3.team!.jobs[0].id
  await h('approve', { id: bobJobId })
  await h('approve', { id: aliceJobId })

  // Owner sync skips unfunded Alice job and runs Bob's funded job.
  const s4 = await h('sync')
  expect(s4.team!.jobs.find((j) => j.id === bobJobId)!.stage).toBe('Complete')
  expect(s4.team!.jobs.find((j) => j.id === aliceJobId)!.stage).toBe('Approved')
  // Direct manual assess on the unfunded job still throws budget error.
  await expect(h('assess', { id: aliceJobId })).rejects.toThrow('budget')

  // With only blocked approved jobs remaining, owner sync succeeds cleanly with a status message.
  const s5 = await h('sync')
  expect(s5.message).toContain('budget')
  expect(s5.team!.jobs.find((j) => j.id === aliceJobId)!.stage).toBe('Approved')

  // Fairness across funded authors: Bob (used 1) has an older approved job, Carol (used 0) has a newer one.
  await b('sync')
  await b('submit', { goal: 'Bob second' })
  const s6 = await h('sync')
  const bobSecondId = s6.team!.jobs.find((j) => j.goal === 'Bob second')!.id

  await new Promise((r) => setTimeout(r, 10))
  await c('submit', { goal: 'Carol first' })
  const s7 = await h('sync')
  const carolFirstId = s7.team!.jobs.find((j) => j.goal === 'Carol first')!.id
  await h('approve', { id: bobSecondId })
  await h('approve', { id: carolFirstId })

  const s8 = await h('sync')
  expect(s8.team!.jobs.find((j) => j.id === carolFirstId)!.stage).toBe('Complete')
  expect(s8.team!.jobs.find((j) => j.id === bobSecondId)!.stage).toBe('Approved')

  // Missing OpenAI key also skips cleanly on sync rather than throwing.
  owner.keys = {}
  const s9 = await h('sync')
  expect(s9.message).toContain('API key')
  expect(s9.team!.jobs.find((j) => j.id === bobSecondId)!.stage).toBe('Approved')
}, 45000)

it('persists compute answers through failed delivery and retries safely without duplicate inference', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const worker = client('22')
  const h = (op: string, d?: any) => owner.act('host', op, d)
  const w = (op: string, d?: any) => worker.act('worker', op, d)

  const host = await h('create', { dir })
  const wJoin = await w('join', { dir, owner: host.key })
  await h('member', { name: 'Worker', key: wJoin.key, cap: 2 })
  await w('sync')
  await w('offer', { offer: { volunteer: false, model: 'llama3.2:latest', limit: 1, slots: 1, start: 0, end: 0 } })
  await h('sync')

  // Submit compute task and offer to worker.
  await h('submit', { goal: 'Compute answer persistence', route: 'compute' })
  await h('sync')

  let inferCalls = 0
  worker.infer = async () => {
    inferCalls++
    return 'Persisted compute answer'
  }
  const origWorkerWrite = worker.write.bind(worker)
  let failWriteOnce = true
  worker.write = async (d, file, body, readers) => {
    if (failWriteOnce && file.endsWith('.pool.json')) {
      failWriteOnce = false
      throw Error('Transient share error')
    }
    return origWorkerWrite(d, file, body, readers)
  }

  await expect(w('sync')).rejects.toThrow('Transient share error')
  expect(inferCalls).toBe(1)

  // Pause sharing locally between inference and delivery; retry must still deliver the saved answer without re-running infer.
  await w('poolPause')
  await w('sync')
  expect(inferCalls).toBe(1)

  const afterOwner = await h('sync')
  expect(afterOwner.team!.jobs[0].stage).toBe('Complete')
  expect(afterOwner.team!.jobs[0].answer).toBe('Persisted compute answer')
  expect(afterOwner.team!.members.find((x) => x.key === wJoin.key)!.offer?.limit).toBe(0)
  await w('sync')

  // Failed inference + failed delivery retry must deliver failure without re-running infer.
  await w('offer', { offer: { volunteer: false, model: 'llama3.2:latest', limit: 2, slots: 1, start: 0, end: 0 } })
  await h('sync')
  await w('sync')
  await h('submit', { goal: 'Compute failure retry', route: 'compute' })
  await h('sync')

  let failInferCalls = 0
  worker.infer = async () => {
    failInferCalls++
    throw Error('Ollama offline')
  }
  failWriteOnce = true
  await expect(w('sync')).rejects.toThrow('Transient share error')
  expect(failInferCalls).toBe(1)

  await w('sync')
  expect(failInferCalls).toBe(1)
  const failedOwner = await h('sync')
  expect(failedOwner.team!.jobs[0].stage).toBe('Failed')

  // Owner-side compute worker recovers publish failure without re-running infer.
  await w('poolPause')
  await h('sync')
  await w('sync')
  await h('offer', { offer: { volunteer: false, model: 'llama3.2:latest', limit: 1, slots: 1, start: 0, end: 0 } })
  await h('submit', { goal: 'Owner compute retry', route: 'compute' })
  let ownerInferCalls = 0
  owner.infer = async () => {
    ownerInferCalls++
    return 'Owner persisted answer'
  }
  const origOwnerWrite = owner.write.bind(owner)
  let failPublishAfterInfer = false
  owner.write = async (d, file, body: any, readers) => {
    if (failPublishAfterInfer && file === 'medusa-team.json' && body?.jobs?.[0]?.stage === 'Complete') {
      failPublishAfterInfer = false
      throw Error('Publish write failed')
    }
    return origOwnerWrite(d, file, body, readers)
  }
  failPublishAfterInfer = true
  await expect(h('sync')).rejects.toThrow('Publish write failed')
  expect(ownerInferCalls).toBe(1)

  const recoveredOwner = await h('sync')
  expect(ownerInferCalls).toBe(1)
  expect(recoveredOwner.team!.jobs[0].stage).toBe('Complete')
  expect(recoveredOwner.team!.jobs[0].answer).toBe('Owner persisted answer')
}, 45000)

it('accepts optional target on submit, persists Job.target, and validates active volunteer on ingestion', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const alice = client('22')
  const bob = client('33')
  const charlie = client('44')
  const dave = client('55')
  const h = (op: string, d?: any) => owner.act('host', op, d)
  const a = (op: string, d?: any) => alice.act('a', op, d)
  const b = (op: string, d?: any) => bob.act('b', op, d)
  const c = (op: string, d?: any) => charlie.act('c', op, d)
  const d = (op: string, d?: any) => dave.act('d', op, d)

  const host = await h('create', { dir })
  const [aJoin, bJoin, cJoin, dJoin] = await Promise.all([
    a('join', { dir, owner: host.key }),
    b('join', { dir, owner: host.key }),
    c('join', { dir, owner: host.key }),
    d('join', { dir, owner: host.key }),
  ])
  await h('member', { name: 'Alice', key: aJoin.key, cap: 2 })
  await h('member', { name: 'Bob', key: bJoin.key, cap: 2 })
  await h('member', { name: 'Charlie', key: cJoin.key, cap: 2 })
  await h('member', { name: 'Dave', key: dJoin.key, cap: 0 })
  await Promise.all([a('sync'), b('sync'), c('sync')])

  await b('offer', { offer: { volunteer: true, model: '', limit: 2, slots: 1, start: 0, end: 0 } })
  await c('offer', { offer: { volunteer: false, model: 'llama3.2:latest', limit: 2, slots: 1, start: 0, end: 0 } })
  await h('sync')
  await a('sync')

  // Reject malformed keys and non-volunteer routes when target is specified.
  await expect(a('submit', { goal: 'Bad key', route: 'volunteer', target: 'not-a-key' })).rejects.toThrow('public key')
  await expect(a('submit', { goal: 'Wrong route api', route: 'api', target: bJoin.key })).rejects.toThrow('volunteer')
  await expect(a('submit', { goal: 'Wrong route auto', route: 'auto', target: bJoin.key })).rejects.toThrow('volunteer')
  await expect(a('submit', { goal: 'Wrong route compute', route: 'compute', target: bJoin.key })).rejects.toThrow('volunteer')

  // Valid volunteer target persists in signed request and on Job.target (including split batches).
  await a('submit', { goal: 'Targeted work', route: 'volunteer', target: bJoin.key })
  const signedEnvelope = JSON.parse(readFileSync(join(dir, aJoin.key + '.json'), 'utf8'))
  // Sealed for the owner only: open it with the owner's seed to check what Alice signed.
  expect(open('11'.repeat(32), aJoin.key + '.json', aJoin.key, JSON.parse(signedEnvelope.body)).target).toBe(bJoin.key)
  const ingested = await h('sync')
  expect(ingested.team!.jobs[0].target).toBe(bJoin.key)
  expect(ingested.team!.jobs[0].route).toBe('volunteer')
  await a('sync')

  await a('submit', { goal: 'Split one\nSplit two', route: 'volunteer', split: true, target: bJoin.key })
  const splitIngested = await h('sync')
  expect(splitIngested.team!.jobs.slice(0, 2).map((j) => j.target)).toEqual([bJoin.key, bJoin.key])
  await a('sync')

  // Unknown key, disabled member, and compute-only member are rejected on ingestion and release pending slot.
  for (const invalidTarget of ['ff'.repeat(32), dJoin.key, cJoin.key]) {
    const beforeCount = (await h('get')).team!.jobs.length
    await a('submit', { goal: 'Invalid target', route: 'volunteer', target: invalidTarget })
    const afterReject = await h('sync')
    expect(afterReject.team!.jobs).toHaveLength(beforeCount)
    await a('sync')
  }

  // Target pauses after Alice submits (with Alice's stale local state) -> owner rejects on ingestion.
  await a('submit', { goal: 'Bob about to pause', route: 'volunteer', target: bJoin.key })
  await b('poolPause')
  const countBeforePauseSync = (await h('get')).team!.jobs.length
  const afterBobPauseSync = await h('sync')
  expect(afterBobPauseSync.team!.jobs).toHaveLength(countBeforePauseSync)
  await a('sync')
  // Alice's pending slot is free again.
  await a('submit', { goal: 'Follow-up task', route: 'api' })
  expect((await h('sync')).team!.jobs[0].goal).toBe('Follow-up task')
}, 45000)

it('tracks Job.declined on release and increments m.contributed on volunteer accept', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const w1 = client('22')
  const w2 = client('33')
  const h = (op: string, d?: any) => owner.act('host', op, d)
  const v1 = (op: string, d?: any) => w1.act('w1', op, d)
  const v2 = (op: string, d?: any) => w2.act('w2', op, d)

  const host = await h('create', { dir })
  const [j1, j2] = await Promise.all([v1('join', { dir, owner: host.key }), v2('join', { dir, owner: host.key })])
  await h('member', { name: 'V1', key: j1.key, cap: 2 })
  await h('member', { name: 'V2', key: j2.key, cap: 2 })
  await Promise.all([v1('sync'), v2('sync')])

  await v1('offer', { offer: { volunteer: true, model: '', limit: 1, slots: 1, start: 0, end: 0 } })
  await v2('offer', { offer: { volunteer: true, model: '', limit: 1, slots: 1, start: 0, end: 0 } })
  await h('sync')
  await Promise.all([v1('sync'), v2('sync')])

  await h('submit', { goal: 'Volunteer decline test', route: 'volunteer' })
  const s1 = await h('sync')
  const task1 = s1.team!.jobs[0]
  const firstKey = task1.worker!
  expect([j1.key, j2.key]).toContain(firstKey)
  // Reservations do not consume m.contributed while only Offered.
  expect(s1.team!.members.find((x) => x.key === firstKey)!.contributed ?? 0).toBe(0)

  const firstWorker = firstKey === j1.key ? v1 : v2
  const secondKey = firstKey === j1.key ? j2.key : j1.key
  const secondWorker = firstKey === j1.key ? v2 : v1

  await firstWorker('sync')
  await firstWorker('release', { id: task1.id })
  const s2 = await h('sync')
  const task1AfterRelease = s2.team!.jobs[0]
  expect(task1AfterRelease.declined).toEqual([firstKey])
  expect(s2.team!.members.find((x) => x.key === firstKey)!.contributed ?? 0).toBe(0)
  expect(task1AfterRelease.worker).toBe(secondKey)

  await secondWorker('sync')
  await secondWorker('release', { id: task1.id })
  const s3 = await h('sync')
  const task1AfterBoth = s3.team!.jobs[0]
  expect(task1AfterBoth.declined).toEqual([firstKey, secondKey])
  expect(task1AfterBoth.stage).toBe('Queued')
  expect(task1AfterBoth.worker).toBeUndefined()
  expect(s3.team!.members.find((x) => x.key === firstKey)!.contributed ?? 0).toBe(0)
  expect(s3.team!.members.find((x) => x.key === secondKey)!.contributed ?? 0).toBe(0)

  // Both workers still have limit: 1 available; submitting a second task offers and increments m.contributed on accept.
  await h('submit', { goal: 'Volunteer accept test', route: 'volunteer' })
  const s4 = await h('sync')
  const task2 = s4.team!.jobs[0]
  const acceptKey = task2.worker!
  const acceptWorker = acceptKey === j1.key ? v1 : v2
  expect(s4.team!.members.find((x) => x.key === acceptKey)!.contributed ?? 0).toBe(0)

  await acceptWorker('sync')
  await acceptWorker('accept', { id: task2.id })
  const s5 = await h('sync')
  expect(s5.team!.jobs.find((j) => j.id === task2.id)!.stage).toBe('Accepted')
  expect(s5.team!.members.find((x) => x.key === acceptKey)!.contributed).toBe(1)

  // Releasing after accept records declined and keeps m.contributed incremented.
  await acceptWorker('sync')
  await acceptWorker('release', { id: task2.id })
  const s6 = await h('sync')
  expect(s6.team!.jobs.find((j) => j.id === task2.id)!.declined).toEqual([acceptKey])
  expect(s6.team!.members.find((x) => x.key === acceptKey)!.contributed).toBe(1)
}, 45000)

it('exposes lastSync epoch ms in view and keeps autoSync opt-in', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const member = client('22')
  const h = (op: string, d?: any) => owner.act('host', op, d)
  const m = (op: string, d?: any) => member.act('member', op, d)

  const created = await h('create', { dir })
  expect(created.autoSync).toBe(false)
  expect(created.lastSync).toBeUndefined()
  expect(owner.syncing('host')).toBe(false)

  const joined = await m('join', { dir, owner: created.key })
  expect(joined.autoSync).toBe(false)
  expect(joined.lastSync).toBeUndefined()
  expect(member.syncing('member')).toBe(false)

  const beforeOwnerSync = Date.now()
  const syncedOwner = await h('sync')
  const afterOwnerSync = Date.now()
  expect(typeof syncedOwner.lastSync).toBe('number')
  expect(Number.isInteger(syncedOwner.lastSync)).toBe(true)
  expect(syncedOwner.lastSync!).toBeGreaterThanOrEqual(beforeOwnerSync)
  expect(syncedOwner.lastSync!).toBeLessThanOrEqual(afterOwnerSync)
  expect(syncedOwner.autoSync).toBe(false)
  expect((await h('get')).lastSync).toBe(syncedOwner.lastSync)

  // Failed member sync must not update lastSync.
  const origRead = member.read.bind(member)
  member.read = async () => {
    throw Error('Corrupt manifest')
  }
  await expect(m('sync')).rejects.toThrow('Corrupt manifest')
  expect((await m('get')).lastSync).toBeUndefined()
  member.read = origRead

  const beforeMemberSync = Date.now()
  const syncedMember = await m('sync')
  const afterMemberSync = Date.now()
  expect(syncedMember.lastSync!).toBeGreaterThanOrEqual(beforeMemberSync)
  expect(syncedMember.lastSync!).toBeLessThanOrEqual(afterMemberSync)
  expect(syncedMember.autoSync).toBe(false)

  // autoSync remains opt-in only.
  const enabled = await m('autoSync', { enabled: true })
  expect(enabled.autoSync).toBe(true)
  expect(member.syncing('member')).toBe(true)
  const disabled = await m('autoSync', { enabled: false })
  expect(disabled.autoSync).toBe(false)
  expect(member.syncing('member')).toBe(false)
}, 30000)
