import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Store } from '../src/store'
import { Workspace } from '../src/team'

const tempDirs: string[] = []
const exe = resolve('team/target/release/medusa-team.exe')
const utcMonth = () => new Date().toISOString().slice(0, 7)

function makeEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'business-'))
  tempDirs.push(dir)
  const client = (
    seed: string,
    keys: { openai?: string; anthropic?: string } = { openai: 'dummy', anthropic: 'dummy' },
  ) => new Workspace(new Store(':memory:'), exe, dir, () => seed.repeat(32), keys)
  return { dir, client }
}

function installMockAssess(owner: Workspace) {
  const native = owner.rpc
  let calls = 0
  owner.rpc = async (v) => {
    if (v.op === 'assess') {
      calls++
      if (String(v.goal).includes('premium')) {
        return {
          answer: 'Baseline: ' + v.goal,
          category: 'coding',
          complexity: 5,
          size: 4,
          reason: 'complex coding change',
          tokens: 50000,
          candidate: 'claude-opus-5-5',
        }
      }
      return {
        answer: 'Done: ' + v.goal,
        category: 'general',
        complexity: 2,
        size: 1,
        reason: 'ok',
        tokens: 50000,
        candidate: '',
      }
    }
    if (v.op === 'premium') {
      calls++
      return { answer: 'Premium: ' + v.goal, tokens: 80000 }
    }
    return native(v)
  }
  return () => calls
}

afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

it('configures business policy, binds out-of-band emails to signed keys without passwords, and verifies signed pledges', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const alice = client('22')
  const h = (op: string, d?: object) => owner.act('host', op, d)
  const a = (op: string, d?: object) => alice.act('alice', op, d)

  const host = await h('create', { dir })
  const aJoin = await a('join', { dir, owner: host.key })
  await h('policy', { cap: 100, context: 'acme workspace' })
  await h('member', { name: 'Owner', key: host.key, cap: 50 })
  await h('member', { name: 'Alice', key: aJoin.key, cap: 50 })

  // Invalid policy values (domain and non-integer/negative cents) are rejected.
  for (const invalid of [
    { domain: '', cap: 1000, assessment: 100, premium: 250 },
    { domain: 'bad domain', cap: 1000, assessment: 100, premium: 250 },
    { domain: 'user@acme.com', cap: 1000, assessment: 100, premium: 250 },
    { domain: 'acme.com', cap: -1, assessment: 100, premium: 250 },
    { domain: 'acme.com', cap: 1000, assessment: 12.5, premium: 250 },
    { domain: 'acme.com', cap: 1000, assessment: 100, premium: -5 },
  ]) {
    await expect(h('businessPolicy', invalid)).rejects.toThrow()
  }

  const month = utcMonth()
  const configured = await h('businessPolicy', {
    domain: 'acme.com',
    cap: 1000,
    assessment: 100,
    premium: 250,
  })
  expect(configured.team!.business).toEqual({
    domain: 'acme.com',
    month,
    cap: 1000,
    assessment: 100,
    premium: 250,
    accounts: {},
  })

  // Account validation: domain mismatch, unknown key, negative/fractional cents reject.
  for (const invalid of [
    { key: aJoin.key, email: 'alice@other.com', allocation: 400, borrowLimit: 100 },
    { key: aJoin.key, email: 'not-an-email', allocation: 400, borrowLimit: 100 },
    { key: 'ff'.repeat(32), email: 'ghost@acme.com', allocation: 400, borrowLimit: 100 },
    { key: aJoin.key, email: 'alice@acme.com', allocation: -1, borrowLimit: 100 },
    { key: aJoin.key, email: 'alice@acme.com', allocation: 400.5, borrowLimit: 100 },
    { key: aJoin.key, email: 'alice@acme.com', allocation: 400, borrowLimit: -10 },
  ]) {
    await expect(h('businessAccount', invalid)).rejects.toThrow()
  }

  await h('businessAccount', { key: host.key, email: 'owner@acme.com', allocation: 500, borrowLimit: 0 })
  const withAlice = await h('businessAccount', {
    key: aJoin.key,
    email: 'alice@acme.com',
    allocation: 400,
    borrowLimit: 100,
  })
  expect(withAlice.team!.business!.accounts[aJoin.key]).toEqual({
    email: 'alice@acme.com',
    allocation: 400,
    borrowLimit: 100,
    pledge: 0,
    reserve: 0,
    spent: 0,
    lent: 0,
    borrowed: 0,
  })

  // Manifest is signed by owner and stores no API keys or password fields.
  const manifestPath = join(dir, 'medusa-team.json')
  const rawManifest = readFileSync(manifestPath, 'utf8')
  const envelope = JSON.parse(rawManifest)
  expect(envelope.public).toBe(host.key)
  expect(typeof envelope.signature).toBe('string')
  // Sealed for members (src/seal.ts): the shared folder never holds the work email in the clear.
  expect(JSON.parse(envelope.body).v).toBe('medusa-sealed-v1')
  expect(rawManifest).not.toContain('alice@acme.com')
  expect(rawManifest).not.toContain('acme.com')
  expect(rawManifest).not.toContain('dummy')
  expect(rawManifest.toLowerCase()).not.toContain('password')

  await a('sync')

  // Reject invalid share payloads before sending a valid signed pledge.
  for (const invalid of [
    { pledge: -1, reserve: 0, month },
    { pledge: 50.5, reserve: 0, month },
    { pledge: 50, reserve: -1, month },
    { pledge: 500, reserve: 0, month },
    { pledge: 100, reserve: 500, month },
    { pledge: 100, reserve: 100, month: '1999-01' },
  ]) {
    await expect(a('businessShare', invalid)).rejects.toThrow()
  }

  const pending = await a('businessShare', { pledge: 150, reserve: 100, month })
  expect(pending.pendingPool).toBe(true)
  expect(pending.team!.business!.accounts[aJoin.key].pledge).toBe(0)

  const shareFile = readdirSync(dir).find(
    (f) => f.startsWith(aJoin.key) && f.endsWith('.json') && f !== aJoin.key + '.json' && f !== aJoin.key + '.pause.json',
  )
  expect(shareFile).toBeTruthy()
  const shareEnvelope = JSON.parse(readFileSync(join(dir, shareFile!), 'utf8'))
  expect(shareEnvelope.public).toBe(aJoin.key)
  expect(typeof shareEnvelope.signature).toBe('string')
  expect(JSON.parse(shareEnvelope.body).v).toBe('medusa-sealed-v1')
  expect(Object.keys(JSON.parse(shareEnvelope.body).keys)).toEqual([host.key])
  expect(shareEnvelope.body).not.toContain('"pledge"')

  const ownerSynced = await h('sync')
  expect(ownerSynced.team!.business!.accounts[aJoin.key]).toMatchObject({
    email: 'alice@acme.com',
    allocation: 400,
    borrowLimit: 100,
    pledge: 150,
    reserve: 100,
    spent: 0,
    lent: 0,
    borrowed: 0,
  })

  const aliceSynced = await a('sync')
  expect(aliceSynced.pendingPool).toBe(false)
  expect(aliceSynced.team!.business!.accounts[aJoin.key].pledge).toBe(150)

  // Tampering with signed manifest causes signature verification failure on member sync.
  const tampered = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const sealed = JSON.parse(tampered.body)
  sealed.data = (sealed.data[0] === 'A' ? 'B' : 'A') + sealed.data.slice(1)
  tampered.body = JSON.stringify(sealed)
  writeFileSync(manifestPath, JSON.stringify(tampered))
  await expect(a('sync')).rejects.toThrow()
}, 45000)

it('enforces fixed internal charges, allocation, reserve, borrow limits, premium fee, and monthly cap', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const alice = client('22')
  const bob = client('33')
  const charlie = client('44')
  const calls = installMockAssess(owner)

  const h = (op: string, d?: object) => owner.act('host', op, d)
  const a = (op: string, d?: object) => alice.act('alice', op, d)
  const b = (op: string, d?: object) => bob.act('bob', op, d)
  const c = (op: string, d?: object) => charlie.act('charlie', op, d)

  const host = await h('create', { dir })
  const [aJoin, bJoin, cJoin] = await Promise.all([
    a('join', { dir, owner: host.key }),
    b('join', { dir, owner: host.key }),
    c('join', { dir, owner: host.key }),
  ])
  await h('policy', { cap: 100, context: 'acme' })
  await h('member', { name: 'Owner', key: host.key, cap: 50 })
  await h('member', { name: 'Alice', key: aJoin.key, cap: 50 })
  await h('member', { name: 'Bob', key: bJoin.key, cap: 50 })
  await h('member', { name: 'Charlie', key: cJoin.key, cap: 50 })

  const month = utcMonth()
  await h('businessPolicy', { domain: 'acme.com', cap: 900, assessment: 100, premium: 250 })
  await h('businessAccount', { key: host.key, email: 'owner@acme.com', allocation: 500, borrowLimit: 0 })
  await h('businessAccount', { key: aJoin.key, email: 'alice@acme.com', allocation: 100, borrowLimit: 200 })
  await h('businessAccount', { key: bJoin.key, email: 'bob@acme.com', allocation: 400, borrowLimit: 0 })
  await h('businessAccount', { key: cJoin.key, email: 'charlie@acme.com', allocation: 150, borrowLimit: 0 })
  await Promise.all([a('sync'), b('sync'), c('sync')])

  // Bob pledges 100 cents with 100 reserve.
  await b('businessShare', { pledge: 100, reserve: 100, month })
  await h('sync')
  await b('sync')

  // 1) Alice spends own 100 allocation (fixed charge regardless of 50k mock tokens).
  await a('submit', { goal: 'own assessment' })
  const ownJobId = (await h('sync')).team!.jobs[0].id
  const afterOwn = await h('assess', { id: ownJobId })
  expect(calls()).toBe(1)
  expect(afterOwn.team!.business!.accounts[aJoin.key]).toMatchObject({ spent: 100, borrowed: 0 })
  expect(afterOwn.team!.business!.accounts[bJoin.key].lent).toBe(0)
  await a('sync')

  // 2) Alice's allocation is exhausted -> borrows 100 from Bob's pledge.
  await a('submit', { goal: 'borrowed assessment' })
  const borrowJobId = (await h('sync')).team!.jobs[0].id
  const afterBorrow = await h('assess', { id: borrowJobId })
  expect(calls()).toBe(2)
  expect(afterBorrow.team!.business!.accounts[aJoin.key]).toMatchObject({ spent: 100, borrowed: 100 })
  expect(afterBorrow.team!.business!.accounts[bJoin.key].lent).toBe(100)
  await a('sync')

  // 3) Exhausting donor pledge blocks borrowing even while Alice has borrowLimit left.
  await a('submit', { goal: 'blocked by pledge or reserve' })
  const blockedId = (await h('sync')).team!.jobs[0].id
  await expect(h('assess', { id: blockedId })).rejects.toThrow()
  expect(calls()).toBe(2)

  // 4) Donor reserve protects remaining donor balance from lending even when pledge increases.
  await b('businessShare', { pledge: 200, reserve: 100, month })
  await h('sync')
  await b('sync')
  for (const goal of ['bob own 1', 'bob own 2']) {
    await b('submit', { goal })
    const id = (await h('sync')).team!.jobs[0].id
    await h('assess', { id })
    await b('sync')
  }
  expect(calls()).toBe(4)
  // Bob had 400 allocation, 100 lent, 200 own spent -> only 100 left, matching reserve=100.
  await expect(h('assess', { id: blockedId })).rejects.toThrow()
  expect(calls()).toBe(4)

  // 5) borrowLimit blocks borrowing even when donor has un-reserved pledge available.
  await h('businessAccount', { key: bJoin.key, email: 'bob@acme.com', allocation: 500, borrowLimit: 0 })
  await h('businessAccount', { key: aJoin.key, email: 'alice@acme.com', allocation: 100, borrowLimit: 100 })
  await expect(h('assess', { id: blockedId })).rejects.toThrow()
  expect(calls()).toBe(4)

  // 6) Charlie has 150 allocation: assessment (100) succeeds, premium (250) is blocked by remaining 50.
  await c('submit', { goal: 'premium budget check' })
  const charlieJobId = (await h('sync')).team!.jobs[0].id
  await h('assess', { id: charlieJobId })
  expect(calls()).toBe(5)
  expect((await h('get')).team!.business!.accounts[cJoin.key].spent).toBe(100)
  await expect(h('premium', { id: charlieJobId })).rejects.toThrow()
  expect(calls()).toBe(5)

  // 7) Owner runs assessment (100) + premium (250) => 350 spent; total workspace spend reaches 850/900.
  await h('submit', { goal: 'premium feature build' })
  const ownerJobId = (await h('sync')).team!.jobs[0].id
  await h('assess', { id: ownerJobId })
  const afterPremium = await h('premium', { id: ownerJobId })
  expect(calls()).toBe(7)
  expect(afterPremium.team!.business!.accounts[host.key].spent).toBe(350)

  // 8) Next assessment (100) exceeds monthly cap (850 + 100 > 900) even though Owner has 150 allocation left.
  await h('submit', { goal: 'over monthly cap' })
  const overCapId = (await h('sync')).team!.jobs[0].id
  await expect(h('assess', { id: overCapId })).rejects.toThrow()
  expect(calls()).toBe(7)
}, 45000)

it('resets spent, lent, borrowed and pledge on UTC month rollover while keeping allocation, borrowLimit and reserve', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-31T23:55:00Z'))

  const { dir, client } = makeEnv()
  const owner = client('11')
  const alice = client('22')
  const bob = client('33')
  const calls = installMockAssess(owner)

  const h = (op: string, d?: object) => owner.act('host', op, d)
  const a = (op: string, d?: object) => alice.act('alice', op, d)
  const b = (op: string, d?: object) => bob.act('bob', op, d)

  const host = await h('create', { dir })
  const [aJoin, bJoin] = await Promise.all([
    a('join', { dir, owner: host.key }),
    b('join', { dir, owner: host.key }),
  ])
  await h('policy', { cap: 100, context: 'acme' })
  await h('member', { name: 'Alice', key: aJoin.key, cap: 50 })
  await h('member', { name: 'Bob', key: bJoin.key, cap: 50 })
  await h('businessPolicy', { domain: 'acme.com', cap: 500, assessment: 100, premium: 250 })
  await h('businessAccount', { key: aJoin.key, email: 'alice@acme.com', allocation: 100, borrowLimit: 100 })
  await h('businessAccount', { key: bJoin.key, email: 'bob@acme.com', allocation: 300, borrowLimit: 0 })
  await Promise.all([a('sync'), b('sync')])

  await b('businessShare', { pledge: 200, reserve: 100, month: '2026-05' })
  await h('sync')
  await b('sync')

  for (const goal of ['may own', 'may borrow']) {
    await a('sync')
    await a('submit', { goal })
    const id = (await h('sync')).team!.jobs[0].id
    await h('assess', { id })
  }
  const mayState = await h('get')
  expect(mayState.team!.business!.month).toBe('2026-05')
  expect(mayState.team!.business!.accounts[aJoin.key]).toMatchObject({ spent: 100, borrowed: 100 })
  expect(mayState.team!.business!.accounts[bJoin.key]).toMatchObject({ lent: 100, pledge: 200, reserve: 100 })

  // Advance across UTC month boundary into June 2026.
  vi.setSystemTime(new Date('2026-06-01T00:05:00Z'))

  await a('sync')
  await a('submit', { goal: 'june own' })
  const juneOwnId = (await h('sync')).team!.jobs[0].id
  const afterRollover = await h('assess', { id: juneOwnId })
  expect(calls()).toBe(3)
  expect(afterRollover.team!.business!.month).toBe('2026-06')
  expect(afterRollover.team!.business!.accounts[aJoin.key]).toMatchObject({
    allocation: 100,
    borrowLimit: 100,
    spent: 100,
    borrowed: 0,
  })
  expect(afterRollover.team!.business!.accounts[bJoin.key]).toMatchObject({
    allocation: 300,
    borrowLimit: 0,
    reserve: 100,
    pledge: 0,
    spent: 0,
    lent: 0,
    borrowed: 0,
  })

  // Stale May pledge was cleared, so Alice cannot borrow until Bob re-pledges for 2026-06.
  await a('sync')
  await a('submit', { goal: 'june borrow' })
  const juneBorrowId = (await h('sync')).team!.jobs[0].id
  await expect(h('assess', { id: juneBorrowId })).rejects.toThrow()
  expect(calls()).toBe(3)

  await b('sync')
  await expect(b('businessShare', { pledge: 100, reserve: 100, month: '2026-05' })).rejects.toThrow()
  await b('businessShare', { pledge: 100, reserve: 100, month: '2026-06' })
  await h('sync')
  await b('sync')

  const afterJuneBorrow = await h('assess', { id: juneBorrowId })
  expect(calls()).toBe(4)
  expect(afterJuneBorrow.team!.business!.accounts[aJoin.key].borrowed).toBe(100)
  expect(afterJuneBorrow.team!.business!.accounts[bJoin.key].lent).toBe(100)
}, 45000)

it('handles duplicate sync idempotently for signed businessShare and approved assessments', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const alice = client('22')
  const bob = client('33')
  const calls = installMockAssess(owner)

  const h = (op: string, d?: object) => owner.act('host', op, d)
  const a = (op: string, d?: object) => alice.act('alice', op, d)
  const b = (op: string, d?: object) => bob.act('bob', op, d)

  const host = await h('create', { dir })
  const [aJoin, bJoin] = await Promise.all([
    a('join', { dir, owner: host.key }),
    b('join', { dir, owner: host.key }),
  ])
  await h('policy', { cap: 100, context: 'acme' })
  await h('member', { name: 'Alice', key: aJoin.key, cap: 50, manager: true })
  await h('member', { name: 'Bob', key: bJoin.key, cap: 50 })
  await h('businessPolicy', { domain: 'acme.com', cap: 500, assessment: 100, premium: 250 })
  await h('businessAccount', { key: aJoin.key, email: 'alice@acme.com', allocation: 300, borrowLimit: 0 })
  await h('businessAccount', { key: bJoin.key, email: 'bob@acme.com', allocation: 300, borrowLimit: 0 })
  await Promise.all([a('sync'), b('sync')])

  // Repeated owner sync while signed businessShare file remains on disk applies it once.
  await b('businessShare', { pledge: 100, reserve: 50, month: utcMonth() })
  await h('sync')
  const secondShareSync = await h('sync')
  expect(secondShareSync.team!.business!.accounts[bJoin.key]).toMatchObject({ pledge: 100, reserve: 50 })
  await b('sync')
  const thirdShareSync = await h('sync')
  expect(thirdShareSync.team!.business!.accounts[bJoin.key]).toMatchObject({ pledge: 100, reserve: 50 })

  // Manager approves Bob's task; repeated owner sync executes and charges exactly once.
  await b('submit', { goal: 'approved once' })
  const jobId = (await h('sync')).team!.jobs[0].id
  await a('sync')
  await a('approve', { id: jobId })
  await h('sync')
  await h('sync')
  const final = await h('sync')
  expect(calls()).toBe(1)
  expect(final.team!.jobs.find((j) => j.id === jobId)!.stage).toBe('Complete')
  expect(final.team!.business!.accounts[bJoin.key].spent).toBe(100)
}, 45000)

it('rejects unauthorized roles for business policy, accounts, sharing, approvals and tampered shares', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const manager = client('22')
  const member = client('33')
  const outsider = client('44')
  const calls = installMockAssess(owner)

  const h = (op: string, d?: object) => owner.act('host', op, d)
  const mgr = (op: string, d?: object) => manager.act('mgr', op, d)
  const mem = (op: string, d?: object) => member.act('mem', op, d)
  const out = (op: string, d?: object) => outsider.act('out', op, d)

  const host = await h('create', { dir })
  const [mgrJoin, memJoin] = await Promise.all([
    mgr('join', { dir, owner: host.key }),
    mem('join', { dir, owner: host.key }),
    out('join', { dir, owner: host.key }),
  ])
  await h('member', { name: 'Manager', key: mgrJoin.key, cap: 50, manager: true })
  await h('member', { name: 'Member', key: memJoin.key, cap: 50 })
  await h('businessPolicy', { domain: 'acme.com', cap: 500, assessment: 100, premium: 250 })
  await h('businessAccount', { key: mgrJoin.key, email: 'manager@acme.com', allocation: 300, borrowLimit: 0 })
  await Promise.all([mgr('sync'), mem('sync'), out('sync')])

  const month = utcMonth()
  // Neither manager nor regular member may edit businessPolicy or businessAccount.
  for (const actor of [mgr, mem]) {
    await expect(
      actor('businessPolicy', { domain: 'evil.com', cap: 9999, assessment: 1, premium: 1 }),
    ).rejects.toThrow()
    await expect(
      actor('businessAccount', { key: memJoin.key, email: 'mem@acme.com', allocation: 500, borrowLimit: 500 }),
    ).rejects.toThrow()
  }

  // Outsider (not an active member) cannot share, and regular member cannot approve or assess.
  await expect(out('businessShare', { pledge: 50, reserve: 0, month })).rejects.toThrow()
  await mem('submit', { goal: 'role check' })
  const jobId = (await h('sync')).team!.jobs[0].id
  await mem('sync')
  await expect(mem('approve', { id: jobId })).rejects.toThrow()
  await expect(mgr('assess', { id: jobId })).rejects.toThrow()
  await expect(mgr('premium', { id: jobId })).rejects.toThrow()
  expect(calls()).toBe(0)

  // Tampering with signed share file prevents applying the forged pledge.
  await mgr('businessShare', { pledge: 100, reserve: 50, month })
  const shareFile = readdirSync(dir).find(
    (f) => f.startsWith(mgrJoin.key) && f.endsWith('.json') && f !== mgrJoin.key + '.json' && f !== mgrJoin.key + '.pause.json',
  )
  expect(shareFile).toBeTruthy()
  const shareEnvelope = JSON.parse(readFileSync(join(dir, shareFile!), 'utf8'))
  const sealedShare = JSON.parse(shareEnvelope.body)
  sealedShare.data = (sealedShare.data[0] === 'A' ? 'B' : 'A') + sealedShare.data.slice(1)
  shareEnvelope.body = JSON.stringify(sealedShare)
  writeFileSync(join(dir, shareFile!), JSON.stringify(shareEnvelope))
  const afterTamper = await h('sync').catch(() => h('get'))
  expect(afterTamper.team!.business!.accounts[mgrJoin.key].pledge).toBe(0)
  expect(afterTamper.team!.business!.domain).toBe('acme.com')
  expect(afterTamper.team!.business!.accounts[memJoin.key]).toBeUndefined()
}, 45000)

it('clears member pledge on poolPause while preserving spent, lent, borrowed and reserve', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const alice = client('22')
  const bob = client('33')
  const calls = installMockAssess(owner)

  const h = (op: string, d?: object) => owner.act('host', op, d)
  const a = (op: string, d?: object) => alice.act('alice', op, d)
  const b = (op: string, d?: object) => bob.act('bob', op, d)

  const host = await h('create', { dir })
  const [aJoin, bJoin] = await Promise.all([
    a('join', { dir, owner: host.key }),
    b('join', { dir, owner: host.key }),
  ])
  await h('policy', { cap: 100, context: 'acme' })
  await h('member', { name: 'Alice', key: aJoin.key, cap: 50 })
  await h('member', { name: 'Bob', key: bJoin.key, cap: 50 })
  await h('businessPolicy', { domain: 'acme.com', cap: 600, assessment: 100, premium: 250 })
  await h('businessAccount', { key: aJoin.key, email: 'alice@acme.com', allocation: 0, borrowLimit: 200 })
  await h('businessAccount', { key: bJoin.key, email: 'bob@acme.com', allocation: 400, borrowLimit: 0 })
  await Promise.all([a('sync'), b('sync')])

  const month = utcMonth()
  await b('businessShare', { pledge: 200, reserve: 100, month })
  await h('sync')
  await b('sync')

  // Alice borrows 100 from Bob before Bob pauses sharing.
  await a('submit', { goal: 'borrow before pause' })
  const firstId = (await h('sync')).team!.jobs[0].id
  await h('assess', { id: firstId })
  expect(calls()).toBe(1)

  await b('poolPause')
  const afterPause = await h('sync')
  expect(afterPause.team!.business!.accounts[bJoin.key]).toMatchObject({
    pledge: 0,
    reserve: 100,
    lent: 100,
    spent: 0,
    borrowed: 0,
  })
  expect(afterPause.team!.business!.accounts[aJoin.key].borrowed).toBe(100)
  await b('sync')

  // Remaining pledge was cleared, so Alice cannot borrow again.
  await a('sync')
  await a('submit', { goal: 'borrow after pause' })
  const secondId = (await h('sync')).team!.jobs[0].id
  await expect(h('assess', { id: secondId })).rejects.toThrow()
  expect(calls()).toBe(1)

  // Urgent pause right after a pending businessShare supersedes it and leaves pledge at 0.
  await b('businessShare', { pledge: 150, reserve: 100, month })
  await b('poolPause')
  expect((await h('sync')).team!.business!.accounts[bJoin.key].pledge).toBe(0)
  await b('sync')

  // The monthly pledge includes the 100 cents already lent.
  await b('businessShare', { pledge: 200, reserve: 100, month })
  await h('sync')
  await b('sync')
  await h('assess', { id: secondId })
  expect(calls()).toBe(2)
  expect((await h('get')).team!.business!.accounts[bJoin.key].lent).toBe(200)
}, 45000)

it('blocks organization calls and sharing without a business account without stalling eligible members', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const alice = client('22')
  const bob = client('33')
  const calls = installMockAssess(owner)

  const h = (op: string, d?: object) => owner.act('host', op, d)
  const a = (op: string, d?: object) => alice.act('alice', op, d)
  const b = (op: string, d?: object) => bob.act('bob', op, d)

  const host = await h('create', { dir })
  const [aJoin, bJoin] = await Promise.all([
    a('join', { dir, owner: host.key }),
    b('join', { dir, owner: host.key }),
  ])
  await h('policy', { cap: 100, context: 'acme' })
  await h('member', { name: 'Alice', key: aJoin.key, cap: 50 })
  await h('member', { name: 'Bob', key: bJoin.key, cap: 50 })
  await h('businessPolicy', { domain: 'acme.com', cap: 500, assessment: 100, premium: 250 })
  await h('businessAccount', { key: aJoin.key, email: 'alice@acme.com', allocation: 200, borrowLimit: 0 })
  await Promise.all([a('sync'), b('sync')])

  // Bob is an active member without a business account: cannot pledge or run org calls.
  await expect(b('businessShare', { pledge: 50, reserve: 0, month: utcMonth() })).rejects.toThrow()

  await b('submit', { goal: 'bob without account' })
  const bobJobId = (await h('sync')).team!.jobs[0].id
  await expect(h('assess', { id: bobJobId })).rejects.toThrow()
  expect(calls()).toBe(0)

  // Owner without a business account cannot assess own task either.
  await h('submit', { goal: 'owner without account' })
  const ownerJobId = (await h('sync')).team!.jobs[0].id
  await expect(h('assess', { id: ownerJobId })).rejects.toThrow()
  expect(calls()).toBe(0)

  // Bob's approved job must not block Alice's eligible approved job during owner sync.
  await a('submit', { goal: 'alice eligible' })
  const aliceJobId = (await h('sync')).team!.jobs[0].id
  await h('approve', { id: bobJobId })
  await h('approve', { id: aliceJobId })

  const afterSync = await h('sync')
  expect(calls()).toBe(1)
  expect(afterSync.team!.jobs.find((j) => j.id === aliceJobId)!.stage).toBe('Complete')
  expect(afterSync.team!.jobs.find((j) => j.id === bobJobId)!.stage).toBe('Approved')
  expect(afterSync.team!.business!.accounts[aJoin.key].spent).toBe(100)

  // Once Bob receives a businessAccount, his approved job runs on sync.
  await h('businessAccount', { key: bJoin.key, email: 'bob@acme.com', allocation: 100, borrowLimit: 0 })
  const afterAccount = await h('sync')
  expect(calls()).toBe(2)
  expect(afterAccount.team!.jobs.find((j) => j.id === bobJobId)!.stage).toBe('Complete')
  expect(afterAccount.team!.business!.accounts[bJoin.key].spent).toBe(100)
}, 45000)

it('blocks disabled member from submitting, sharing, assessing, borrowing, or lending', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const carol = client('22')
  const dave = client('33')
  const calls = installMockAssess(owner)

  const h = (op: string, d?: object) => owner.act('host', op, d)
  const c = (op: string, d?: object) => carol.act('carol', op, d)
  const d = (op: string, d?: object) => dave.act('dave', op, d)

  const host = await h('create', { dir })
  const [cJoin, dJoin] = await Promise.all([
    c('join', { dir, owner: host.key }),
    d('join', { dir, owner: host.key }),
  ])
  await h('policy', { cap: 100, context: 'acme' })
  await h('member', { name: 'Carol', key: cJoin.key, cap: 50 })
  await h('member', { name: 'Dave', key: dJoin.key, cap: 50 })
  await h('businessPolicy', { domain: 'acme.com', cap: 500, assessment: 100, premium: 250 })
  await h('businessAccount', { key: cJoin.key, email: 'carol@acme.com', allocation: 300, borrowLimit: 100 })
  await h('businessAccount', { key: dJoin.key, email: 'dave@acme.com', allocation: 0, borrowLimit: 200 })
  await Promise.all([c('sync'), d('sync')])

  const month = utcMonth()
  await c('businessShare', { pledge: 200, reserve: 50, month })
  await h('sync')
  await c('sync')

  // Carol submits two tasks (one left Submitted, one Approved) before being disabled.
  await c('submit', { goal: 'carol submitted' })
  const submittedId = (await h('sync')).team!.jobs[0].id
  await c('sync')
  await c('submit', { goal: 'carol approved' })
  const approvedId = (await h('sync')).team!.jobs[0].id
  await h('approve', { id: approvedId })

  // Disable Carol's membership.
  await h('member', { name: 'Carol', key: cJoin.key, cap: 0 })
  const afterDisableSync = await h('sync')
  expect(afterDisableSync.team!.jobs.find((j) => j.id === approvedId)!.stage).not.toBe('Complete')
  await c('sync')

  await expect(
    h('businessAccount', { key: cJoin.key, email: 'carol@acme.com', allocation: 400, borrowLimit: 0 }),
  ).rejects.toThrow()
  await expect(c('submit', { goal: 'disabled submit' })).rejects.toThrow()
  await expect(c('businessShare', { pledge: 100, reserve: 50, month })).rejects.toThrow()
  await expect(h('assess', { id: submittedId })).rejects.toThrow()

  // Disabled Carol cannot lend to Dave either.
  await d('submit', { goal: 'dave tries borrowing disabled carol' })
  const daveJobId = (await h('sync')).team!.jobs[0].id
  await expect(h('assess', { id: daveJobId })).rejects.toThrow()
  expect(calls()).toBe(0)
}, 45000)

it('keeps existing non-business workspaces working unchanged', async () => {
  const { dir, client } = makeEnv()
  const owner = client('11')
  const sam = client('22')
  const native = owner.rpc
  let calls = 0
  owner.rpc = async (v) => {
    if (v.op === 'assess' || v.op === 'premium') {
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

  const h = (op: string, d?: object) => owner.act('host', op, d)
  const s = (op: string, d?: object) => sam.act('sam', op, d)

  const host = await h('create', { dir })
  const sJoin = await s('join', { dir, owner: host.key })
  expect(host.team!.business).toBeUndefined()

  await h('member', { name: 'Sam', key: sJoin.key, cap: 1, borrowLimit: 2 })
  await expect(
    h('businessAccount', { key: sJoin.key, email: 'sam@acme.com', allocation: 100, borrowLimit: 0 }),
  ).rejects.toThrow()
  await s('sync')
  await expect(s('businessShare', { pledge: 50, reserve: 0, month: utcMonth() })).rejects.toThrow()

  await h('lend', { lend: 2 })
  await s('submit', { goal: 'non-business own' })
  const ownId = (await h('sync')).team!.jobs[0].id
  const assessed = await h('assess', { id: ownId })
  expect(assessed.team!.jobs[0].stage).toBe('Premium review')
  expect(assessed.team!.used).toBe(1)

  await s('sync')
  await s('submit', { goal: 'non-business borrow' })
  const borrowId = (await h('sync')).team!.jobs[0].id
  const borrowed = await h('assess', { id: borrowId })
  expect(borrowed.team!.used).toBe(2)
  expect(borrowed.team!.members[0].lent).toBe(1)
  expect(borrowed.team!.members[1].borrowed).toBe(1)

  const compared = await h('premium', { id: ownId })
  const final = await h('vote', { id: ownId, pick: compared.team!.jobs.find(j => j.id === ownId)!.options!.indexOf('Premium') })
  expect(calls).toBe(3)
  expect(final.team!.records.coding.wins).toBe(1)
  expect(final.team!.business).toBeUndefined()
  expect(final.team!.used).toBe(3)
  expect(final.team!.members[0].lent).toBe(2)
  expect(final.team!.members[1].borrowed).toBe(2)
}, 45000)
