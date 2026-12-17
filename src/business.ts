import type { Team } from './team'

export type Account = {
  email: string
  allocation: number
  borrowLimit: number
  pledge: number
  reserve: number
  spent: number
  lent: number
  borrowed: number
}

export type Business = {
  domain: string
  month: string
  cap: number
  assessment: number
  premium: number
  accounts: Record<string, Account>
}

type BusinessTeam = Team & { business?: Business }

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9]{2,59})$/
const LOCAL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/

const utcMonth = () => new Date().toISOString().slice(0, 7)
const own = (obj: Record<string, unknown>, key: string) => (Object.hasOwn(obj, key) ? obj[key] : undefined)

function assertPlainObject(v: unknown, label: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error(`Invalid ${label}`)
  for (const k of Object.getOwnPropertyNames(v)) {
    if (FORBIDDEN_KEYS.has(k)) throw Error(`Invalid ${label}`)
  }
  return v as Record<string, unknown>
}

function checkKey(v: unknown): string {
  if (typeof v !== 'string' || !v || v.trim() !== v || FORBIDDEN_KEYS.has(v)) throw Error('Invalid member key')
  return v
}

function checkCents(v: unknown, label: string, min = 0): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min)
    throw Error(`${label} must be an integer >= ${min}`)
  return v === 0 ? 0 : v
}

function normalizeDomain(v: unknown): string {
  if (typeof v !== 'string') throw Error('Invalid business domain')
  const domain = v.trim().toLowerCase()
  if (!domain || domain.length > 253) throw Error('Invalid business domain')
  const labels = domain.split('.')
  if (labels.length < 2 || !labels.every((l) => LABEL_RE.test(l)) || !TLD_RE.test(labels[labels.length - 1]))
    throw Error('Invalid business domain')
  return domain
}

function normalizeEmail(v: unknown, domain: string): string {
  if (typeof v !== 'string') throw Error('Invalid company email')
  const email = v.trim().toLowerCase()
  const at = email.indexOf('@')
  if (at <= 0 || at !== email.lastIndexOf('@')) throw Error('Invalid company email')
  const local = email.slice(0, at)
  const host = email.slice(at + 1)
  if (
    local.length > 64 ||
    !LOCAL_RE.test(local) ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    host !== domain
  )
    throw Error('Company email must match the verified business domain')
  return email
}

function requireTeam(t: BusinessTeam): BusinessTeam {
  assertPlainObject(t, 'team')
  if (!Array.isArray(t.members)) throw Error('Invalid team')
  return t
}

function requireActiveMember(t: BusinessTeam, key: string) {
  const m = t.members.find((x) => x && typeof x === 'object' && x.key === key)
  if (!m || typeof m.cap !== 'number' || !Number.isFinite(m.cap) || m.cap <= 0)
    throw Error('Active membership required')
  return m
}

function readBusiness(raw: unknown): Business {
  const b = assertPlainObject(raw, 'business policy')
  const domain = normalizeDomain(own(b, 'domain'))
  const month = own(b, 'month')
  if (typeof month !== 'string' || !MONTH_RE.test(month)) throw Error('Invalid business month')
  const cap = checkCents(own(b, 'cap'), 'Monthly cap', 0)
  const assessment = checkCents(own(b, 'assessment'), 'Assessment rate', 1)
  const premium = checkCents(own(b, 'premium'), 'Premium rate', 1)
  const rawAccounts = assertPlainObject(own(b, 'accounts'), 'business accounts')
  const accounts: Record<string, Account> = {}
  const seenEmails = new Set<string>()
  for (const k of Object.keys(rawAccounts)) {
    const key = checkKey(k)
    const a = assertPlainObject(rawAccounts[key], 'business account')
    const email = normalizeEmail(own(a, 'email'), domain)
    if (seenEmails.has(email)) throw Error('Duplicate account email')
    seenEmails.add(email)
    accounts[key] = {
      email,
      allocation: checkCents(own(a, 'allocation'), 'Allocation', 0),
      borrowLimit: checkCents(own(a, 'borrowLimit'), 'Borrow limit', 0),
      pledge: checkCents(own(a, 'pledge'), 'Pledge', 0),
      reserve: checkCents(own(a, 'reserve'), 'Reserve', 0),
      spent: checkCents(own(a, 'spent'), 'Spent', 0),
      lent: checkCents(own(a, 'lent'), 'Lent', 0),
      borrowed: checkCents(own(a, 'borrowed'), 'Borrowed', 0),
    }
  }
  return { domain, month, cap, assessment, premium, accounts }
}

function rollAccountsInPlace(b: Business, month: string) {
  b.month = month
  for (const key of Object.keys(b.accounts)) {
    const acc = b.accounts[key]
    acc.spent = 0
    acc.lent = 0
    acc.borrowed = 0
    acc.pledge = 0
  }
}

export function configureBusiness(t: BusinessTeam, d: any) {
  requireTeam(t)
  const raw = assertPlainObject(d, 'business policy')
  const domain = normalizeDomain(own(raw, 'domain'))
  const cap = checkCents(own(raw, 'cap'), 'Monthly cap', 0)
  const assessment = checkCents(own(raw, 'assessment'), 'Assessment rate', 1)
  const premium = checkCents(own(raw, 'premium'), 'Premium rate', 1)
  const month = utcMonth()

  if (t.business === undefined) {
    t.business = { domain, month, cap, assessment, premium, accounts: {} }
    return
  }

  const parsed = readBusiness(t.business)
  const rolled = parsed.month !== month
  let totalSpent = 0
  for (const acc of Object.values(parsed.accounts)) {
    if (acc.email.slice(acc.email.indexOf('@') + 1) !== domain)
      throw Error('Cannot change business domain while accounts exist')
    if (!rolled) {
      totalSpent += acc.spent + acc.lent
      if (!Number.isSafeInteger(totalSpent)) throw Error('Budget overflow')
    }
  }
  if (cap < totalSpent) throw Error('Monthly cap cannot be lower than current spend')

  if (rolled) rollAccountsInPlace(t.business, month)
  t.business.domain = domain
  t.business.cap = cap
  t.business.assessment = assessment
  t.business.premium = premium
}

export function configureAccount(t: BusinessTeam, d: any) {
  requireTeam(t)
  if (t.business === undefined) throw Error('Business policy not configured')
  const parsed = readBusiness(t.business)
  const raw = assertPlainObject(d, 'business account')
  const key = checkKey(own(raw, 'key'))
  requireActiveMember(t, key)
  const email = normalizeEmail(own(raw, 'email'), parsed.domain)
  const allocation = checkCents(own(raw, 'allocation'), 'Allocation', 0)
  const borrowLimit = checkCents(own(raw, 'borrowLimit'), 'Borrow limit', 0)

  for (const otherKey of Object.keys(parsed.accounts)) {
    if (otherKey !== key && parsed.accounts[otherKey].email === email)
      throw Error('Email is already assigned to another member')
  }

  const month = utcMonth()
  const rolled = parsed.month !== month
  const existing = Object.hasOwn(parsed.accounts, key) ? parsed.accounts[key] : undefined
  if (existing) {
    const spent = rolled ? 0 : existing.spent
    const lent = rolled ? 0 : existing.lent
    const borrowed = rolled ? 0 : existing.borrowed
    const oldPledge = rolled ? 0 : existing.pledge
    if (existing.email !== email && (spent > 0 || lent > 0 || borrowed > 0))
      throw Error('Cannot change account email after spend in the current month')
    if (allocation < spent + lent) throw Error('Allocation cannot be lower than spent and lent')
    if (borrowLimit < borrowed) throw Error('Borrow limit cannot be lower than borrowed')
    const reserve = Math.min(existing.reserve, allocation)
    const pledge = Math.max(0, Math.min(oldPledge, allocation - spent - reserve))

    if (rolled) rollAccountsInPlace(t.business, month)
    const live = t.business.accounts[key]
    live.email = email
    live.allocation = allocation
    live.borrowLimit = borrowLimit
    live.reserve = reserve
    live.pledge = pledge
    return
  }

  if (rolled) rollAccountsInPlace(t.business, month)
  t.business.accounts[key] = {
    email,
    allocation,
    borrowLimit,
    pledge: 0,
    reserve: 0,
    spent: 0,
    lent: 0,
    borrowed: 0,
  }
}

export function shareBudget(t: BusinessTeam, key: string, d: any) {
  requireTeam(t)
  if (t.business === undefined) throw Error('Business policy not configured')
  const parsed = readBusiness(t.business)
  const memberKey = checkKey(key)
  requireActiveMember(t, memberKey)
  if (!Object.hasOwn(parsed.accounts, memberKey)) throw Error('Business account not configured')

  const raw = assertPlainObject(d, 'budget share')
  const pledge = checkCents(own(raw, 'pledge'), 'Pledge', 0)
  const reserve = checkCents(own(raw, 'reserve'), 'Reserve', 0)
  const month = own(raw, 'month')
  const currentMonth = utcMonth()
  if (typeof month !== 'string' || !MONTH_RE.test(month) || month !== currentMonth)
    throw Error('Stale or invalid budget share month')

  const acc = parsed.accounts[memberKey]
  const rolled = parsed.month !== currentMonth
  const spent = rolled ? 0 : acc.spent
  const lent = rolled ? 0 : acc.lent
  if (pledge > acc.allocation || reserve > acc.allocation || pledge + reserve > acc.allocation)
    throw Error('Pledge and reserve cannot exceed account allocation')
  // Allow reducing pledge at or below lent to pause future sharing; block new commitments past remaining unreserved balance.
  if (pledge > lent && spent + pledge + reserve > acc.allocation)
    throw Error('Pledge and reserve exceed remaining unspent allocation')

  if (rolled) rollAccountsInPlace(t.business, currentMonth)
  const live = t.business.accounts[memberKey]
  live.pledge = pledge
  live.reserve = reserve
}

export function chargeBudget(t: BusinessTeam, key: string, premium: boolean) {
  requireTeam(t)
  if (t.business === undefined) return
  const parsed = readBusiness(t.business)
  if (typeof premium !== 'boolean') throw Error('Invalid charge tier')
  const borrowerKey = checkKey(key)
  requireActiveMember(t, borrowerKey)
  if (!Object.hasOwn(parsed.accounts, borrowerKey)) throw Error('Business account not configured')

  const currentMonth = utcMonth()
  const rolled = parsed.month !== currentMonth
  const cost = premium ? parsed.premium : parsed.assessment

  let totalSpent = 0
  if (!rolled) {
    for (const acc of Object.values(parsed.accounts)) {
      totalSpent += acc.spent + acc.lent
      if (!Number.isSafeInteger(totalSpent)) throw Error('Budget overflow')
    }
  }
  if (!Number.isSafeInteger(totalSpent + cost) || totalSpent + cost > parsed.cap)
    throw Error('Monthly workspace budget exhausted')

  const bAcc = parsed.accounts[borrowerKey]
  const bSpent = rolled ? 0 : bAcc.spent
  const bLent = rolled ? 0 : bAcc.lent
  const bBorrowed = rolled ? 0 : bAcc.borrowed
  const ownAvailable = Math.max(0, bAcc.allocation - bSpent - bLent)
  const fromOwn = Math.min(cost, ownAvailable)
  const remainder = cost - fromOwn

  const donorTakes: { key: string; take: number }[] = []
  if (remainder > 0) {
    const borrowHeadroom = Math.max(0, bAcc.borrowLimit - bBorrowed)
    if (remainder > borrowHeadroom) throw Error('Monthly borrow limit exceeded')

    const seenMembers = new Set<string>()
    const donors: { key: string; lent: number; available: number }[] = []
    for (const m of t.members) {
      if (!m || typeof m !== 'object') continue
      const k = m.key
      if (typeof k !== 'string' || FORBIDDEN_KEYS.has(k) || seenMembers.has(k)) continue
      seenMembers.add(k)
      if (k === borrowerKey || typeof m.cap !== 'number' || !Number.isFinite(m.cap) || m.cap <= 0) continue
      if (!Object.hasOwn(parsed.accounts, k)) continue
      const dAcc = parsed.accounts[k]
      const dSpent = rolled ? 0 : dAcc.spent
      const dLent = rolled ? 0 : dAcc.lent
      const dPledge = rolled ? 0 : dAcc.pledge
      const pledgeLeft = Math.max(0, dPledge - dLent)
      const unreservedLeft = Math.max(0, dAcc.allocation - dSpent - dLent - dAcc.reserve)
      const available = Math.min(pledgeLeft, unreservedLeft)
      if (available > 0) donors.push({ key: k, lent: dLent, available })
    }

    donors.sort((a, b) => a.lent - b.lent)
    let needed = remainder
    for (const donor of donors) {
      if (needed <= 0) break
      const take = Math.min(needed, donor.available)
      donorTakes.push({ key: donor.key, take })
      needed -= take
    }
    if (needed > 0) throw Error('Insufficient shared teammate budget')
  }

  if (rolled) rollAccountsInPlace(t.business, currentMonth)
  const liveBorrower = t.business.accounts[borrowerKey]
  liveBorrower.spent += fromOwn
  liveBorrower.borrowed += remainder
  for (const { key: dKey, take } of donorTakes) t.business.accounts[dKey].lent += take
}

export function rollBudget(t: BusinessTeam) {
  requireTeam(t)
  if (t.business === undefined) return
  const parsed = readBusiness(t.business)
  const currentMonth = utcMonth()
  if (parsed.month === currentMonth) return
  rollAccountsInPlace(t.business, currentMonth)
}
