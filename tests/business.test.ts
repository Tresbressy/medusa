import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  chargeBudget,
  configureAccount,
  configureBusiness,
  rollBudget,
  shareBudget,
  type Business,
} from '../src/business'
import type { Member, Team } from '../src/team'

type TestTeam = Team & { business?: Business }

const currentUtcMonth = () => new Date().toISOString().slice(0, 7)

function member(key: string, cap = 5): Member {
  return { key, name: key, cap, used: 0 }
}

function makeTeam(members: Member[] = [member('owner'), member('alice'), member('bob'), member('carol')]): TestTeam {
  return {
    dir: '',
    key: 'owner',
    owner: 'owner',
    context: '',
    cap: 10,
    used: 0,
    day: '2026-12-17',
    members,
    jobs: [],
    records: {},
    revision: 0,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('business budget module', () => {
  it('treats chargeBudget and rollBudget as no-ops when unconfigured and rejects account/share ops', () => {
    const t = makeTeam()
    const snapshot = structuredClone(t)

    expect(() => chargeBudget(t, 'alice', false)).not.toThrow()
    expect(() => rollBudget(t)).not.toThrow()
    expect(t).toEqual(snapshot)

    expect(() =>
      configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 500, borrowLimit: 0 }),
    ).toThrow(/not configured/i)
    expect(() =>
      shareBudget(t, 'alice', { pledge: 100, reserve: 0, month: currentUtcMonth() }),
    ).toThrow(/not configured/i)
    expect(t).toEqual(snapshot)
  })

  it('configures business policy, enforces positive integer rates, and preserves accounts on updates', () => {
    const t = makeTeam()
    for (const bad of [
      null,
      [],
      { domain: '', cap: 1000, assessment: 10, premium: 50 },
      { domain: 'localhost', cap: 1000, assessment: 10, premium: 50 },
      { domain: '@acme.com', cap: 1000, assessment: 10, premium: 50 },
      { domain: 'https://acme.com', cap: 1000, assessment: 10, premium: 50 },
      { domain: 'acme..com', cap: 1000, assessment: 10, premium: 50 },
      { domain: '127.0.0.1', cap: 1000, assessment: 10, premium: 50 },
      { domain: 'acme.com', cap: -1, assessment: 10, premium: 50 },
      { domain: 'acme.com', cap: 10.5, assessment: 10, premium: 50 },
      { domain: 'acme.com', cap: 1000, assessment: 0, premium: 50 },
      { domain: 'acme.com', cap: 1000, assessment: -5, premium: 50 },
      { domain: 'acme.com', cap: 1000, assessment: 10, premium: 0 },
      { domain: 'acme.com', cap: 1000, assessment: 10.2, premium: 50 },
      { domain: 'acme.com', cap: 1000, assessment: 10, premium: Number.NaN },
      { domain: 'acme.com', cap: 1000, assessment: 10, premium: Number.POSITIVE_INFINITY },
    ]) {
      expect(() => configureBusiness(t, bad)).toThrow()
    }
    expect(t.business).toBeUndefined()

    configureBusiness(t, { domain: ' Acme.COM ', cap: 1000, assessment: 100, premium: 250 })
    const biz = t.business!
    expect(biz).toEqual({
      domain: 'acme.com',
      month: currentUtcMonth(),
      cap: 1000,
      assessment: 100,
      premium: 250,
      accounts: {},
    })

    // Can change domain while no accounts exist.
    configureBusiness(t, { domain: 'corp.acme.io', cap: 1000, assessment: 100, premium: 250 })
    expect(t.business).toBe(biz)
    expect(biz.domain).toBe('corp.acme.io')

    configureAccount(t, { key: 'alice', email: 'Alice@Corp.Acme.IO', allocation: 500, borrowLimit: 0 })
    chargeBudget(t, 'alice', true) // 250 cents spent

    // Cannot change domain with existing accounts or lower cap below current monthly spend.
    const beforeFailedPolicy = structuredClone(t)
    expect(() => configureBusiness(t, { domain: 'other.com', cap: 1000, assessment: 100, premium: 250 })).toThrow()
    expect(() => configureBusiness(t, { domain: 'corp.acme.io', cap: 200, assessment: 100, premium: 250 })).toThrow()
    expect(t).toEqual(beforeFailedPolicy)

    configureBusiness(t, { domain: 'corp.acme.io', cap: 250, assessment: 50, premium: 300 })
    expect(biz.cap).toBe(250)
    expect(biz.assessment).toBe(50)
    expect(biz.accounts.alice.spent).toBe(250)
  })

  it('requires active membership, verifies domain email, blocks duplicate emails, and prevents identity changes with spend', () => {
    const t = makeTeam([member('owner'), member('alice'), member('bob'), member('disabled', 0)])
    configureBusiness(t, { domain: 'acme.com', cap: 2000, assessment: 100, premium: 200 })

    expect(() =>
      configureAccount(t, { key: 'unknown', email: 'u@acme.com', allocation: 100, borrowLimit: 0 }),
    ).toThrow(/Active membership/i)
    expect(() =>
      configureAccount(t, { key: 'disabled', email: 'd@acme.com', allocation: 100, borrowLimit: 0 }),
    ).toThrow(/Active membership/i)

    for (const badEmail of ['alice@other.com', 'alice@sub.acme.com', 'alice@acme.com@evil.com', '.a@acme.com', 'a..b@acme.com', '@acme.com']) {
      expect(() =>
        configureAccount(t, { key: 'alice', email: badEmail, allocation: 100, borrowLimit: 0 }),
      ).toThrow()
    }

    configureAccount(t, {
      key: 'alice',
      email: 'Alice.Dev@Acme.COM',
      allocation: 400,
      borrowLimit: 100,
      password: 'ignored-never-stored',
    })
    expect(t.business!.accounts.alice).toEqual({
      email: 'alice.dev@acme.com',
      allocation: 400,
      borrowLimit: 100,
      pledge: 0,
      reserve: 0,
      spent: 0,
      lent: 0,
      borrowed: 0,
    })
    expect(t.business!.accounts.alice).not.toHaveProperty('password')

    // Rejects duplicate email across members (case-insensitive).
    expect(() =>
      configureAccount(t, { key: 'bob', email: 'ALICE.DEV@acme.com', allocation: 300, borrowLimit: 0 }),
    ).toThrow(/already assigned/i)

    // Allows fixing email before any spend, lent, or borrowed activity.
    configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 400, borrowLimit: 100 })
    expect(t.business!.accounts.alice.email).toBe('alice@acme.com')

    // Blocks email change after direct spend, and also after lending or borrowing.
    configureAccount(t, { key: 'bob', email: 'bob@acme.com', allocation: 400, borrowLimit: 0 })
    shareBudget(t, 'bob', { pledge: 200, reserve: 100, month: currentUtcMonth() })
    chargeBudget(t, 'alice', true) // 200 spent by alice
    chargeBudget(t, 'alice', true) // 200 spent by alice (400 own exhausted)
    chargeBudget(t, 'alice', false) // 100 borrowed from bob

    const snapshot = structuredClone(t)
    expect(() =>
      configureAccount(t, { key: 'alice', email: 'alice2@acme.com', allocation: 400, borrowLimit: 100 }),
    ).toThrow()
    expect(() =>
      configureAccount(t, { key: 'bob', email: 'bob2@acme.com', allocation: 400, borrowLimit: 0 }),
    ).toThrow()
    // Cannot lower allocation below spent + lent or borrowLimit below borrowed.
    expect(() =>
      configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 399, borrowLimit: 100 }),
    ).toThrow()
    expect(() =>
      configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 400, borrowLimit: 99 }),
    ).toThrow()
    expect(t).toEqual(snapshot)

    // Case-only re-save of same identity succeeds, and clamps reserve/pledge when allocation drops safely.
    configureAccount(t, { key: 'bob', email: 'BOB@acme.com', allocation: 250, borrowLimit: 0 })
    expect(t.business!.accounts.bob.reserve).toBe(100)
    expect(t.business!.accounts.bob.pledge).toBe(150)
  })

  it('prevents stale pledges and overcommitment in shareBudget', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-17T12:00:00Z'))

    const t = makeTeam()
    configureBusiness(t, { domain: 'acme.com', cap: 2000, assessment: 100, premium: 200 })
    configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 500, borrowLimit: 0 })
    configureAccount(t, { key: 'bob', email: 'bob@acme.com', allocation: 500, borrowLimit: 500 })

    // Rejects stale or malformed months.
    expect(() => shareBudget(t, 'alice', { pledge: 100, reserve: 100, month: '2026-11' })).toThrow(/month/i)
    expect(() => shareBudget(t, 'alice', { pledge: 100, reserve: 100, month: '2027-01' })).toThrow(/month/i)
    expect(() => shareBudget(t, 'alice', { pledge: 100, reserve: 100, month: '2026-13' })).toThrow(/month/i)

    // Rejects overcommitment against allocation and unspent balance.
    expect(() => shareBudget(t, 'alice', { pledge: 600, reserve: 0, month: '2026-12' })).toThrow()
    expect(() => shareBudget(t, 'alice', { pledge: 0, reserve: 600, month: '2026-12' })).toThrow()
    expect(() => shareBudget(t, 'alice', { pledge: 350, reserve: 200, month: '2026-12' })).toThrow()

    chargeBudget(t, 'alice', true) // alice spent 200, 300 left
    expect(() => shareBudget(t, 'alice', { pledge: 200, reserve: 150, month: '2026-12' })).toThrow()

    shareBudget(t, 'alice', { pledge: 200, reserve: 100, month: '2026-12' })
    chargeBudget(t, 'bob', true) // bob spends 200 own
    chargeBudget(t, 'bob', true) // bob spends 200 own (400 spent, 100 left)
    chargeBudget(t, 'bob', true) // bob uses 100 own + 100 from alice -> alice lent=100

    // Cannot raise pledge past remaining unreserved allocation.
    expect(() => shareBudget(t, 'alice', { pledge: 250, reserve: 100, month: '2026-12' })).toThrow()

    // Can pause sharing (pledge <= lent) even while protecting remaining balance with reserve.
    shareBudget(t, 'alice', { pledge: 0, reserve: 200, month: '2026-12' })
    expect(t.business!.accounts.alice.pledge).toBe(0)
    expect(t.business!.accounts.alice.reserve).toBe(200)
  })

  it('charges borrower own balance first, splits shared remainder across active donors respecting reserve/limits/cap, and is atomic on failure', () => {
    const t = makeTeam()
    configureBusiness(t, { domain: 'acme.com', cap: 800, assessment: 100, premium: 250 })
    configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 150, borrowLimit: 200 })
    configureAccount(t, { key: 'bob', email: 'bob@acme.com', allocation: 400, borrowLimit: 0 })
    configureAccount(t, { key: 'carol', email: 'carol@acme.com', allocation: 300, borrowLimit: 0 })
    configureAccount(t, { key: 'owner', email: 'owner@acme.com', allocation: 300, borrowLimit: 0 })

    const month = currentUtcMonth()
    shareBudget(t, 'bob', { pledge: 200, reserve: 150, month }) // max lendable = min(200, 400-150)=200
    shareBudget(t, 'carol', { pledge: 100, reserve: 150, month }) // max lendable = min(100, 300-150)=100
    shareBudget(t, 'owner', { pledge: 100, reserve: 100, month })

    // Disabling owner membership prevents borrowing from owner even with a pledge.
    t.members[0].cap = 0

    // Bob spends 180 (own balance, Wait: 100 assessment, leaving bob 300 total -> 150 above reserve).
    chargeBudget(t, 'bob', false)
    expect(t.business!.accounts.bob.spent).toBe(100)
    // Bob now has 400 - 100 = 300 left and reserve = 150, so bob can lend at most 150 (not 200).

    // Alice uses own 150 + borrows 100 (from bob or carol, least lent first).
    const aliceRef = t.business!.accounts.alice
    chargeBudget(t, 'alice', true) // 250 = 150 own + 100 borrowed
    expect(aliceRef.spent).toBe(150)
    expect(aliceRef.borrowed).toBe(100)
    expect(t.business!.accounts.bob.lent).toBe(100)
    expect(t.business!.accounts.carol.lent).toBe(0)

    // Next premium call for alice needs 250 -> exceeds borrowLimit (200 - 100 = 100 left) -> atomic failure!
    const beforeLimitFail = structuredClone(t)
    expect(() => chargeBudget(t, 'alice', true)).toThrow(/borrow limit/i)
    expect(t).toEqual(beforeLimitFail)

    // Alice assessment (100) takes from carol (lent 0 < bob lent 100).
    chargeBudget(t, 'alice', false)
    expect(aliceRef.borrowed).toBe(200)
    expect(t.business!.accounts.carol.lent).toBe(100)

    // Check conservation & zero double counting: sum(spent + lent) === sum(spent + borrowed).
    const accounts = Object.values(t.business!.accounts)
    const sumSpentLent = accounts.reduce((s, a) => s + a.spent + a.lent, 0)
    const sumSpentBorrowed = accounts.reduce((s, a) => s + a.spent + a.borrowed, 0)
    expect(sumSpentLent).toBe(450)
    expect(sumSpentBorrowed).toBe(450)

    // Carol tries to spend own 200 remaining down through her own 150 reserve (reserve only protects against lending).
    chargeBudget(t, 'carol', false) // carol has 300 - 100 lent = 200 own left -> succeeds, leaving 100 < reserve 150.
    expect(t.business!.accounts.carol.spent).toBe(100)

    // Bob tries a premium call (250) -> totalSpent (550) + 250 = 800 <= cap (800), bob has 400 - 100 - 100 = 200 own left, needs 50 borrowed, borrowLimit=0 -> atomic fail!
    const beforeZeroBorrow = structuredClone(t)
    expect(() => chargeBudget(t, 'bob', true)).toThrow(/borrow limit/i)
    expect(t).toEqual(beforeZeroBorrow)

    // Give bob borrowLimit=100, remove owner's remaining pledge, and test insufficient shared budget atomicity when bob has 200 own + needs 50 from teammates (bob max lendable excluded, carol lent=100=pledge, owner disabled).
    configureAccount(t, { key: 'bob', email: 'bob@acme.com', allocation: 400, borrowLimit: 100 })
    const beforeInsufficient = structuredClone(t)
    expect(() => chargeBudget(t, 'bob', true)).toThrow(/Insufficient shared/i)
    expect(t).toEqual(beforeInsufficient)

    // Workspace cap enforcement: bob assessment (100) succeeds (total=650), carol assessment (100) succeeds (total=750), carol assessment (100) fails cap (850 > 800) atomically.
    chargeBudget(t, 'bob', false)
    chargeBudget(t, 'carol', false)
    const beforeCapFail = structuredClone(t)
    expect(() => chargeBudget(t, 'carol', false)).toThrow(/workspace budget/i)
    expect(t).toEqual(beforeCapFail)
  })

  it('splits a single charge across borrower own balance and multiple donors, failing atomically if combined pool is short', () => {
    const t = makeTeam()
    configureBusiness(t, { domain: 'acme.com', cap: 2000, assessment: 100, premium: 250 })
    configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 50, borrowLimit: 300 })
    configureAccount(t, { key: 'bob', email: 'bob@acme.com', allocation: 200, borrowLimit: 0 })
    configureAccount(t, { key: 'carol', email: 'carol@acme.com', allocation: 200, borrowLimit: 0 })

    const month = currentUtcMonth()
    shareBudget(t, 'bob', { pledge: 100, reserve: 100, month })
    shareBudget(t, 'carol', { pledge: 90, reserve: 100, month })

    // 50 own + 100 bob + 90 carol = 240 < 250: must fail atomically without spending alice's 50 or bob's 100.
    const beforeShort = structuredClone(t)
    expect(() => chargeBudget(t, 'alice', true)).toThrow(/Insufficient shared/i)
    expect(t).toEqual(beforeShort)

    // Raise carol's pledge to 100: 50 own + 100 bob + 100 carol = 250 succeeds cleanly.
    shareBudget(t, 'carol', { pledge: 100, reserve: 100, month })
    chargeBudget(t, 'alice', true)
    expect(t.business!.accounts.alice).toMatchObject({ spent: 50, borrowed: 200 })
    expect(t.business!.accounts.bob.lent).toBe(100)
    expect(t.business!.accounts.carol.lent).toBe(100)
  })

  it('resets spent, lent, borrowed, and pledge on UTC month rollover while keeping reserve, allocation, and email', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-31T23:59:59Z'))

    const t = makeTeam()
    configureBusiness(t, { domain: 'acme.com', cap: 1000, assessment: 100, premium: 200 })
    configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 200, borrowLimit: 200 })
    configureAccount(t, { key: 'bob', email: 'bob@acme.com', allocation: 500, borrowLimit: 0 })
    shareBudget(t, 'bob', { pledge: 300, reserve: 150, month: '2026-12' })

    chargeBudget(t, 'alice', true) // 200 own
    chargeBudget(t, 'alice', false) // 100 borrowed from bob
    chargeBudget(t, 'bob', false) // 100 bob own

    // Same month rollBudget is a no-op.
    rollBudget(t)
    expect(t.business!.accounts.alice.spent).toBe(200)
    expect(t.business!.accounts.bob.pledge).toBe(300)

    // Cross UTC month boundary -> 2027-01.
    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))

    // Stale 2026-12 share is rejected without mutating 2026-12 balances.
    expect(() => shareBudget(t, 'bob', { pledge: 300, reserve: 150, month: '2026-12' })).toThrow(/month/i)
    expect(t.business!.month).toBe('2026-12')

    rollBudget(t)
    expect(t.business!.month).toBe('2027-01')
    expect(t.business!.accounts.alice).toEqual({
      email: 'alice@acme.com',
      allocation: 200,
      borrowLimit: 200,
      pledge: 0,
      reserve: 0,
      spent: 0,
      lent: 0,
      borrowed: 0,
    })
    expect(t.business!.accounts.bob).toEqual({
      email: 'bob@acme.com',
      allocation: 500,
      borrowLimit: 0,
      pledge: 0,
      reserve: 150,
      spent: 0,
      lent: 0,
      borrowed: 0,
    })

    // Auto-rollover inside chargeBudget also clears stale pledges so bob cannot be tapped in a new month without re-sharing.
    t.business!.month = '2026-12'
    t.business!.accounts.bob.pledge = 300
    t.business!.accounts.alice.spent = 200
    // Alice has 0 own left if not rolled, OR after roll has 200 own left; test cost exceeding own 200:
    t.business!.premium = 250
    const beforeAutoFail = structuredClone(t)
    expect(() => chargeBudget(t, 'alice', true)).toThrow(/Insufficient shared/i)
    expect(t).toEqual(beforeAutoFail)

    // Charge within own allocation auto-rolls the month and wipes stale pledge/counters atomically.
    chargeBudget(t, 'alice', false)
    expect(t.business!.month).toBe('2027-01')
    expect(t.business!.accounts.alice.spent).toBe(100)
    expect(t.business!.accounts.alice.borrowed).toBe(0)
    expect(t.business!.accounts.bob.pledge).toBe(0)
  })

  it('prevents prototype pollution and ignores inherited prototype values', () => {
    const t = makeTeam([member('owner'), member('alice'), member('toString')])
    configureBusiness(t, { domain: 'acme.com', cap: 1000, assessment: 100, premium: 200 })

    // Rejects __proto__, constructor, prototype as keys or own payload properties.
    for (const badKey of ['__proto__', 'constructor', 'prototype']) {
      expect(() =>
        configureAccount(t, { key: badKey, email: 'bad@acme.com', allocation: 100, borrowLimit: 0 }),
      ).toThrow()
      expect(() => shareBudget(t, badKey, { pledge: 0, reserve: 0, month: currentUtcMonth() })).toThrow()
      expect(() => chargeBudget(t, badKey, false)).toThrow()
    }

    const pollutedPolicy = JSON.parse(
      '{"domain":"acme.com","cap":1000,"assessment":100,"premium":200,"__proto__":{"polluted":true}}',
    )
    expect(() => configureBusiness(t, pollutedPolicy)).toThrow()
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const protoInherited = Object.create({
      key: 'alice',
      email: 'alice@acme.com',
      allocation: 500,
      borrowLimit: 100,
    })
    expect(() => configureAccount(t, protoInherited)).toThrow()

    // Does not mistake Object.prototype methods (e.g. 'toString') for an existing configured account.
    expect(() => chargeBudget(t, 'toString', false)).toThrow(/not configured/i)
    expect(() =>
      shareBudget(t, 'toString', { pledge: 0, reserve: 0, month: currentUtcMonth() }),
    ).toThrow(/not configured/i)

    // Deduplicates malformed duplicate members so a donor is never counted twice.
    configureAccount(t, { key: 'alice', email: 'alice@acme.com', allocation: 100, borrowLimit: 200 })
    configureAccount(t, { key: 'owner', email: 'owner@acme.com', allocation: 500, borrowLimit: 0 })
    shareBudget(t, 'owner', { pledge: 100, reserve: 0, month: currentUtcMonth() })
    t.members.push(member('owner'))
    chargeBudget(t, 'alice', true) // 200 = 100 own + 100 from owner once (not 200 from duplicate member)
    expect(t.business!.accounts.owner.lent).toBe(100)
    expect(t.business!.accounts.alice.borrowed).toBe(100)
    expect(() => chargeBudget(t, 'alice', false)).toThrow(/Insufficient shared/i)
  })
})
