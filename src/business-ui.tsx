import { useEffect, useId, useState } from 'react'
import {
  Activity,
  Check,
  CircleAlert,
  Clock,
  Layers,
  Pause,
  ShieldCheck,
  TriangleAlert,
  Users,
} from 'lucide-react'
import type { Team } from './team'
import './business.css'

import type { Account as BusinessAccount, Business } from './business'

export type BusinessPanelProps = {
  team: Team
  act: (op: string, data?: object) => Promise<void>
  pending: boolean
  openai: boolean
  anthropic: boolean
}

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const EMAIL_LOCAL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/

function currentUtcMonth(): string {
  return new Date().toISOString().slice(0, 7)
}

function formatCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.trunc(cents) : 0
  const neg = safe < 0
  const abs = Math.abs(safe)
  const dollars = Math.floor(abs / 100)
  const rem = String(abs % 100).padStart(2, '0')
  return `${neg ? '-' : ''}$${dollars.toLocaleString('en-US')}.${rem}`
}

function centsToInput(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.trunc(cents)) : 0
  return (safe / 100).toFixed(2)
}

function parseUsdToCents(raw: string): number | null {
  const s = raw.trim().replace(/^\$/, '')
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(s)) return null
  const [whole = '0', frac = ''] = s.split('.')
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents >= 0 && cents <= 100_000_000 ? cents : null
}

function normalizeDomain(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase()
}

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

function validateCorporateEmail(email: string, domain: string): string {
  if (!email) return `Enter a teammate @${domain} email address.`
  const parts = email.split('@')
  if (parts.length !== 2 || !parts[0] || !EMAIL_LOCAL_RE.test(parts[0]) || parts[1] !== domain) {
    return `Must be a valid work email ending in @${domain}.`
  }
  return ''
}

function shortKey(key: string): string {
  return key.length > 12 ? `${key.slice(0, 12)}…` : key
}

function BusinessGuide({
  domain,
  viewerKey,
  assessment,
  premium,
}: {
  domain?: string
  viewerKey: string
  assessment: number
  premium: number
}) {
  return (
    <details className="biz-guide">
      <summary>How verification, signed keys, monthly limits &amp; internal rates work</summary>
      <div className="biz-guide-grid">
        <div className="biz-guide-item">
          <strong>
            <Users aria-hidden="true" /> Manual email verification
          </strong>
          <small>
            The owner manually verifies each teammate&apos;s {domain ? `@${domain}` : 'corporate'} email out of
            band and binds it to their project key. Medusa collects no passwords and performs no OAuth or
            external identity verification.
          </small>
        </div>
        <div className="biz-guide-item">
          <strong>
            <ShieldCheck aria-hidden="true" /> Signed project keys
          </strong>
          <small>
            Budget sharing and reserve updates are authorized locally by your signed workspace key (
            <code>{shortKey(viewerKey)}</code>) and require active membership (daily team cap &gt; 0).
          </small>
        </div>
        <div className="biz-guide-item">
          <strong>
            <Clock aria-hidden="true" /> Monthly UTC limits
          </strong>
          <small>
            All budgets use integer USD cents. At 00:00 UTC on the 1st of each month, spent, lent, borrowed,
            and pledge counters reset to $0.00 while emails, allocations, borrow limits, and reserves stay.
          </small>
        </div>
        <div className="biz-guide-item">
          <strong>
            <Activity aria-hidden="true" /> Internal rates vs billing
          </strong>
          <small>
            Fixed rates ({formatCents(assessment)} assessment, {formatCents(premium)} premium) govern internal
            team allocation only. They are not live invoices or actual OpenAI/Anthropic billing.
          </small>
        </div>
      </div>
    </details>
  )
}

function PolicySection({
  business,
  utcMonth,
  busyOp,
  open,
  onToggle,
  onSave,
}: {
  business?: Business
  utcMonth: string
  busyOp: string | null
  open: boolean
  onToggle: () => void
  onSave: (payload: { domain: string; cap: number; assessment: number; premium: number }, done: () => void) => void
}) {
  const panelId = useId()
  const domainMsgId = `${panelId}-domain-msg`
  const capMsgId = `${panelId}-cap-msg`
  const assessMsgId = `${panelId}-assess-msg`
  const premiumMsgId = `${panelId}-premium-msg`

  const [domainInput, setDomainInput] = useState(business?.domain ?? '')
  const [capInput, setCapInput] = useState(centsToInput(business?.cap ?? 10000))
  const [assessInput, setAssessInput] = useState(centsToInput(business?.assessment ?? 5))
  const [premiumInput, setPremiumInput] = useState(centsToInput(business?.premium ?? 25))
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (dirty) return
    setDomainInput(business?.domain ?? '')
    setCapInput(centsToInput(business?.cap ?? 10000))
    setAssessInput(centsToInput(business?.assessment ?? 5))
    setPremiumInput(centsToInput(business?.premium ?? 25))
  }, [business?.domain, business?.cap, business?.assessment, business?.premium, dirty])

  const normalizedDomain = normalizeDomain(domainInput)
  const domainError =
    !normalizedDomain || !DOMAIN_RE.test(normalizedDomain)
      ? 'Enter a valid corporate domain (for example, company.com).'
      : ''
  const capCents = parseUsdToCents(capInput)
  const capError = capCents === null ? 'Enter a USD amount with up to 2 decimal places.' : ''
  const assessCents = parseUsdToCents(assessInput)
  const assessError = assessCents === null ? 'Enter a USD amount with up to 2 decimal places.' : ''
  const premiumCents = parseUsdToCents(premiumInput)
  const premiumError = premiumCents === null ? 'Enter a USD amount with up to 2 decimal places.' : ''
  const valid = !domainError && !capError && !assessError && !premiumError

  const resetDrafts = () => {
    setDomainInput(business?.domain ?? '')
    setCapInput(centsToInput(business?.cap ?? 10000))
    setAssessInput(centsToInput(business?.assessment ?? 5))
    setPremiumInput(centsToInput(business?.premium ?? 25))
    setDirty(false)
  }

  return (
    <div className="biz-section">
      <div className="biz-section-head">
        <div className="biz-section-title">
          <h3>
            <ShieldCheck aria-hidden="true" />{' '}
            {business ? 'Company policy & internal rates' : 'Owner setup'}
          </h3>
          {business && (
            <span className="pill biz-pill" data-tone="muted">
              @{business.domain} · {formatCents(business.cap)}/mo
            </span>
          )}
        </div>
        <button
          type="button"
          className="border"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          {open
            ? business
              ? 'Hide policy'
              : 'Hide setup'
            : business
              ? 'Edit company policy'
              : 'Set up business budget'}
          <span className="biz-chevron" aria-hidden="true" />
        </button>
      </div>

      {!business && !open && (
        <small>
          Configure your corporate domain, monthly company cap ({utcMonth} UTC), and fixed internal rates
          before binding teammate emails.
        </small>
      )}

      <div id={panelId} className="biz-disclosure" hidden={!open}>
        <div className="biz-grid">
          <div className="biz-field">
            <label>
              Corporate email domain
              <input
                type="text"
                value={domainInput}
                placeholder="company.com"
                disabled={busyOp !== null}
                aria-invalid={Boolean(domainInput && domainError)}
                aria-describedby={domainMsgId}
                onChange={(e) => {
                  setDomainInput(e.target.value)
                  setDirty(true)
                }}
              />
            </label>
            {domainInput && domainError ? (
              <small id={domainMsgId} className="biz-field-err">
                {domainError}
              </small>
            ) : (
              <small id={domainMsgId} className="biz-field-hint">
                Emails you bind manually must belong to @{normalizedDomain || 'company.com'}.
              </small>
            )}
          </div>

          <div className="biz-field">
            <label>
              Monthly company cap (USD)
              <input
                type="text"
                inputMode="decimal"
                value={capInput}
                placeholder="100.00"
                disabled={busyOp !== null}
                aria-invalid={Boolean(capError)}
                aria-describedby={capMsgId}
                onChange={(e) => {
                  setCapInput(e.target.value)
                  setDirty(true)
                }}
              />
            </label>
            {capError ? (
              <small id={capMsgId} className="biz-field-err">
                {capError}
              </small>
            ) : (
              <small id={capMsgId} className="biz-field-hint">
                {capCents} integer USD cents · resets monthly at 00:00 UTC.
              </small>
            )}
          </div>

          <div className="biz-field">
            <label>
              Internal assessment rate (USD)
              <input
                type="text"
                inputMode="decimal"
                value={assessInput}
                placeholder="0.05"
                disabled={busyOp !== null}
                aria-invalid={Boolean(assessError)}
                aria-describedby={assessMsgId}
                onChange={(e) => {
                  setAssessInput(e.target.value)
                  setDirty(true)
                }}
              />
            </label>
            {assessError ? (
              <small id={assessMsgId} className="biz-field-err">
                {assessError}
              </small>
            ) : (
              <small id={assessMsgId} className="biz-field-hint">
                Fixed charge per assessment call ({assessCents} cents).
              </small>
            )}
          </div>

          <div className="biz-field">
            <label>
              Internal premium rate (USD)
              <input
                type="text"
                inputMode="decimal"
                value={premiumInput}
                placeholder="0.25"
                disabled={busyOp !== null}
                aria-invalid={Boolean(premiumError)}
                aria-describedby={premiumMsgId}
                onChange={(e) => {
                  setPremiumInput(e.target.value)
                  setDirty(true)
                }}
              />
            </label>
            {premiumError ? (
              <small id={premiumMsgId} className="biz-field-err">
                {premiumError}
              </small>
            ) : (
              <small id={premiumMsgId} className="biz-field-hint">
                Fixed charge per premium call ({premiumCents} cents).
              </small>
            )}
          </div>
        </div>

        <div className="biz-actions-bar">
          <small>
            Fixed internal rates apply to organization API calls for budget tracking only; provider billing
            remains separate on your OpenAI and Anthropic accounts.
          </small>
          <div className="biz-section-actions">
            {business && dirty && (
              <button
                type="button"
                className="border"
                disabled={busyOp !== null}
                onClick={resetDrafts}
              >
                Discard edits
              </button>
            )}
            <button
              type="button"
              className={business ? 'primary' : 'submit'}
              disabled={!valid || busyOp !== null}
              onClick={() =>
                onSave(
                  {
                    domain: normalizedDomain,
                    cap: capCents!,
                    assessment: assessCents!,
                    premium: premiumCents!,
                  },
                  () => setDirty(false),
                )
              }
            >
              {busyOp === 'businessPolicy'
                ? 'Saving policy…'
                : business
                  ? 'Save company policy'
                  : 'Enable business budget'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function BusinessPanel({ team, act, pending, openai, anthropic }: BusinessPanelProps) {
  const business: Business | undefined = team.business
  const isOwner = team.key === team.owner
  const utcMonth = currentUtcMonth()
  const isCurrentMonth = business?.month === utcMonth
  const myMember = team.members.find((m) => m.key === team.key)
  const myActive = Boolean(myMember && myMember.cap > 0)
  const ownerMember = team.members.find((m) => m.key === team.owner)
  const myAccount = business?.accounts[team.key]

  const baseId = useId()
  const sharePanelId = `${baseId}-share`
  const analyticsPanelId = `${baseId}-analytics`
  const accountsPanelId = `${baseId}-accounts`
  const accountEmailId = `${baseId}-acct-email`
  const accountEmailMsgId = `${baseId}-acct-email-msg`
  const accountAllocMsgId = `${baseId}-acct-alloc-msg`
  const accountBorrowMsgId = `${baseId}-acct-borrow-msg`
  const pledgeMsgId = `${baseId}-pledge-msg`
  const reserveMsgId = `${baseId}-reserve-msg`

  const [busyOp, setBusyOp] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

  // Progressive disclosure toggles
  const [shareOpen, setShareOpen] = useState(false)
  const [analyticsOpen, setAnalyticsOpen] = useState(false)
  const [accountsOpen, setAccountsOpen] = useState(false)
  const [policyOpen, setPolicyOpen] = useState(false)

  // Member account binding drafts
  const defaultMemberKey =
    team.members.find((m) => business && !business.accounts[m.key])?.key ??
    team.members[0]?.key ??
    team.owner
  const [selectedKey, setSelectedKey] = useState(defaultMemberKey)
  const selectedAccount = business?.accounts[selectedKey]
  const [acctEmailInput, setAcctEmailInput] = useState(selectedAccount?.email ?? '')
  const [acctAllocInput, setAcctAllocInput] = useState(centsToInput(selectedAccount?.allocation ?? 0))
  const [acctBorrowInput, setAcctBorrowInput] = useState(centsToInput(selectedAccount?.borrowLimit ?? 0))
  const [acctDirty, setAcctDirty] = useState(false)

  // Personal share & reserve drafts
  const savedPledge = myAccount ? (isCurrentMonth ? myAccount.pledge : 0) : 0
  const savedReserve = myAccount?.reserve ?? 0
  const [pledgeInput, setPledgeInput] = useState(centsToInput(savedPledge))
  const [reserveInput, setReserveInput] = useState(centsToInput(savedReserve))
  const [shareDirty, setShareDirty] = useState(false)

  useEffect(() => {
    const validTarget = team.members.some((m) => m.key === selectedKey) ? selectedKey : defaultMemberKey
    if (validTarget !== selectedKey) setSelectedKey(validTarget)
    if (acctDirty) return
    const acc = business?.accounts[validTarget]
    setAcctEmailInput(acc?.email ?? '')
    setAcctAllocInput(centsToInput(acc?.allocation ?? 0))
    setAcctBorrowInput(centsToInput(acc?.borrowLimit ?? 0))
  }, [
    selectedKey,
    defaultMemberKey,
    team.members,
    business?.accounts,
    selectedAccount?.email,
    selectedAccount?.allocation,
    selectedAccount?.borrowLimit,
    acctDirty,
  ])

  useEffect(() => {
    if (shareDirty) return
    setPledgeInput(centsToInput(savedPledge))
    setReserveInput(centsToInput(savedReserve))
  }, [savedPledge, savedReserve, shareDirty])

  const runOp = async (op: string, payload: object, onSuccess?: () => void) => {
    setActionError('')
    setBusyOp(op)
    try {
      await act(op, payload)
      onSuccess?.()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const providerPills = team.key !== team.owner ? <small>Provider keys are managed on the owner’s PC.</small> : (
    <div className="biz-readiness-pills" aria-label="Organization provider key readiness">
      <span className="pill biz-pill" data-tone={openai ? 'ok' : 'warn'}>
        {openai ? <Check aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
        OpenAI · {openai ? 'Ready on owner PC' : 'Key missing'}
      </span>
      <span className="pill biz-pill" data-tone={anthropic ? 'ok' : 'muted'}>
        {anthropic ? <Check aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
        Anthropic · {anthropic ? 'Ready on owner PC' : 'Key missing'}
      </span>
    </div>
  )

  if (!business) {
    return (
      <section className="panel card biz-dashboard" aria-label="Organization business budget">
        <div className="biz-head">
          <div className="biz-head-copy">
            <div className="biz-title-row">
              <h2>
                <Layers aria-hidden="true" /> Business budget &amp; accounts
              </h2>
              <span className="pill biz-pill" data-tone="muted">
                Not configured
              </span>
            </div>
            <p>
              Add a monthly USD-cent budget, fixed internal rates, and owner-verified corporate emails bound to
              teammate project keys.
            </p>
          </div>
          <div className="biz-head-pills">
            <span className="pill biz-pill" data-tone="muted">
              {isOwner ? 'Owner' : myActive ? 'Active member' : 'Membership inactive'}
            </span>
          </div>
        </div>

        {actionError && (
          <div className="biz-banner" data-tone="warn" role="alert">
            <div className="biz-banner-body">
              <TriangleAlert aria-hidden="true" />
              <span>{actionError}</span>
            </div>
            <button type="button" className="border" onClick={() => setActionError('')}>
              Dismiss
            </button>
          </div>
        )}

        <div className="biz-readiness">
          {providerPills}
          <small>
            Provider keys stay private on the owner PC. Business budget rates track internal usage only and
            never reflect actual OpenAI or Anthropic billing.
          </small>
        </div>

        {isOwner ? (
          <PolicySection
            utcMonth={utcMonth}
            busyOp={busyOp}
            open={policyOpen}
            onToggle={() => setPolicyOpen((v) => !v)}
            onSave={(payload, done) =>
              runOp('businessPolicy', payload, () => {
                done()
                setPolicyOpen(false)
              })
            }
          />
        ) : (
          <div className="biz-note">
            Business budget controls are not enabled yet. Ask the workspace owner (
            {ownerMember?.name ?? shortKey(team.owner)}) to configure the corporate domain, monthly cap, and
            internal rates.
          </div>
        )}

        <BusinessGuide viewerKey={team.key} assessment={5} premium={25} />
      </section>
    )
  }

  // Configured business metrics (respecting UTC monthly reset for spent, lent, borrowed, pledge)
  const memberByKey = new Map(team.members.map((m) => [m.key, m]))
  const accountEntries = Object.entries(business.accounts)
  const activeAccounts = accountEntries.filter(([k]) => (memberByKey.get(k)?.cap ?? 0) > 0)

  const acctSpent = (a: BusinessAccount) => (isCurrentMonth ? a.spent : 0)
  const acctLent = (a: BusinessAccount) => (isCurrentMonth ? a.lent : 0)
  const acctBorrowed = (a: BusinessAccount) => (isCurrentMonth ? a.borrowed : 0)
  const acctPledge = (a: BusinessAccount, isActive: boolean) =>
    isCurrentMonth && isActive ? a.pledge : 0

  const totalSpent = accountEntries.reduce((sum, [, a]) => sum + acctSpent(a) + acctLent(a), 0)
  const totalLent = accountEntries.reduce((sum, [, a]) => sum + acctLent(a), 0)
  const totalBorrowed = accountEntries.reduce((sum, [, a]) => sum + acctBorrowed(a), 0)
  const totalAllocated = activeAccounts.reduce((sum, [, a]) => sum + a.allocation, 0)
  const totalPledge = activeAccounts.reduce((sum, [, a]) => sum + acctPledge(a, true), 0)

  const companyRemaining = Math.max(0, business.cap - totalSpent)
  const companySpentPct = business.cap > 0 ? Math.min(100, Math.round((totalSpent / business.cap) * 100)) : 100
  const companyLow = business.cap > 0 && companyRemaining <= business.cap * 0.2

  const accountLendableNow = (a: BusinessAccount, isActive: boolean) => {
    if (!isActive) return 0
    const spent = acctSpent(a)
    const lent = acctLent(a)
    const pledge = acctPledge(a, true)
    return Math.max(0, Math.min(pledge - lent, a.allocation - spent - lent - a.reserve))
  }

  const sharedPoolAvailable = Math.min(
    companyRemaining,
    activeAccounts.reduce((sum, [, a]) => sum + accountLendableNow(a, true), 0),
  )

  // Viewer metrics
  const mySpent = myAccount ? acctSpent(myAccount) : 0
  const myLent = myAccount ? acctLent(myAccount) : 0
  const myBorrowed = myAccount ? acctBorrowed(myAccount) : 0
  const myPledge = myAccount ? acctPledge(myAccount, myActive) : 0
  const myOwnRemaining = myAccount ? Math.max(0, myAccount.allocation - mySpent - myLent) : 0
  const myBorrowRemaining = myAccount ? Math.max(0, myAccount.borrowLimit - myBorrowed) : 0
  const myLendableNow = myAccount ? accountLendableNow(myAccount, myActive) : 0

  // Share validation
  const draftPledgeCents = parseUsdToCents(pledgeInput)
  const draftReserveCents = parseUsdToCents(reserveInput)
  const pledgeError =
    draftPledgeCents === null
      ? 'Enter a USD amount with up to 2 decimal places.'
      : myAccount && draftPledgeCents > myAccount.allocation
        ? `Cannot exceed your monthly allocation (${formatCents(myAccount.allocation)}).`
        : ''
  const reserveError =
    draftReserveCents === null
      ? 'Enter a USD amount with up to 2 decimal places.'
      : myAccount && draftReserveCents > myAccount.allocation
        ? `Cannot exceed your monthly allocation (${formatCents(myAccount.allocation)}).`
        : ''
  const exceedsBalance = !!myAccount && draftPledgeCents !== null && draftReserveCents !== null &&
    (draftPledgeCents + draftReserveCents > myAccount.allocation ||
      (draftPledgeCents > myLent && draftPledgeCents + draftReserveCents + mySpent > myAccount.allocation))
  const shareValid = Boolean(myAccount && myActive && !pledgeError && !reserveError && !exceedsBalance)
  const draftLendablePreview =
    myAccount && myActive && draftPledgeCents !== null && draftReserveCents !== null
      ? Math.max(
          0,
          Math.min(
            draftPledgeCents - myLent,
            myAccount.allocation - mySpent - myLent - draftReserveCents,
          ),
        )
      : 0

  // Selected member account validation
  const selectedMember = memberByKey.get(selectedKey)
  const normalizedAcctEmail = normalizeEmail(acctEmailInput)
  const acctEmailError = validateCorporateEmail(normalizedAcctEmail, business.domain)
  const duplicateEmailOwner = accountEntries.find(
    ([k, acc]) => k !== selectedKey && acc.email.toLowerCase() === normalizedAcctEmail,
  )
  const acctAllocCents = parseUsdToCents(acctAllocInput)
  const acctAllocError = acctAllocCents === null ? 'Enter a USD amount with up to 2 decimal places.' : ''
  const acctBorrowCents = parseUsdToCents(acctBorrowInput)
  const acctBorrowError = acctBorrowCents === null ? 'Enter a USD amount with up to 2 decimal places.' : ''
  const acctValid = !acctEmailError && !acctAllocError && !acctBorrowError && Boolean(selectedMember)

  const projectedTotalAllocated =
    totalAllocated -
    (selectedAccount && (selectedMember?.cap ?? 0) > 0 ? selectedAccount.allocation : 0) +
    ((selectedMember?.cap ?? 0) > 0 && acctAllocCents !== null ? acctAllocCents : 0)

  const boundCount = team.members.filter((m) => Boolean(business.accounts[m.key])).length
  const extraAccountKeys = accountEntries.filter(([k]) => !memberByKey.has(k))

  const rateSummaryParts = [
    business.assessment > 0
      ? `${Math.floor(companyRemaining / business.assessment).toLocaleString('en-US')} assessment calls (${formatCents(business.assessment)} each)`
      : 'unlimited assessment calls ($0.00 rate)',
    business.premium > 0
      ? `${Math.floor(companyRemaining / business.premium).toLocaleString('en-US')} premium calls (${formatCents(business.premium)} each)`
      : 'unlimited premium calls ($0.00 rate)',
  ]

  return (
    <section className="panel card biz-dashboard" aria-label="Organization business budget">
      <div className="biz-head">
        <div className="biz-head-copy">
          <div className="biz-title-row">
            <h2>
              <Layers aria-hidden="true" /> Business budget &amp; accounts
            </h2>
            <span className="pill biz-pill" data-tone="mint">
              @{business.domain}
            </span>
            <span className="pill biz-pill" data-tone={isCurrentMonth ? 'ok' : 'warn'}>
              <Clock aria-hidden="true" />
              {isCurrentMonth ? `${utcMonth} UTC` : `New UTC month · ${utcMonth}`}
            </span>
          </div>
          <p>
            Monthly organization USD-cent limits, owner-bound corporate emails, personal reserve rules, and
            fixed internal rates per organization call.
          </p>
        </div>
        <div className="biz-head-pills">
          <span className="pill biz-pill" data-tone={myActive ? 'ok' : 'muted'}>
            {isOwner ? 'Owner' : myActive ? 'Active member' : 'Membership disabled (cap 0)'}
          </span>
        </div>
      </div>

      {!isCurrentMonth && (
        <div className="biz-banner" data-tone="warn" role="status">
          <div className="biz-banner-body">
            <Clock aria-hidden="true" />
            <span>
              UTC month changed from {business.month} to {utcMonth}. Spent, lent, borrowed, and pledge
              counters show the {utcMonth} UTC reset ($0.00) and persist on the next owner sync.
            </span>
          </div>
        </div>
      )}

      {actionError && (
        <div className="biz-banner" data-tone="warn" role="alert">
          <div className="biz-banner-body">
            <TriangleAlert aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button type="button" className="border" onClick={() => setActionError('')}>
            Dismiss
          </button>
        </div>
      )}

      <div className="biz-stats" aria-label="Business budget summary">
        <div className="biz-stat">
          <span className="biz-stat-label">Company monthly remaining</span>
          <b className="biz-stat-value">
            {formatCents(companyRemaining)} / {formatCents(business.cap)}
            {companyLow && <span className="biz-low-tag">Low</span>}
          </b>
          <div className="track" aria-hidden="true">
            <i style={{ width: `${companySpentPct}%` }} />
          </div>
          <small>
            {formatCents(totalSpent)} spent ({companySpentPct}%) · {formatCents(totalAllocated)} allocated
          </small>
        </div>

        <div className="biz-stat">
          <span className="biz-stat-label">Your monthly allocation</span>
          <b className="biz-stat-value">
            {myAccount ? `${formatCents(myOwnRemaining)} / ${formatCents(myAccount.allocation)}` : 'Not bound'}
          </b>
          <small>
            {myAccount
              ? `${myAccount.email} · ${formatCents(mySpent)} spent · borrow ${formatCents(myBorrowed)}/${formatCents(myAccount.borrowLimit)}`
              : `Ask owner to bind @${business.domain} email to ${shortKey(team.key)}`}
          </small>
        </div>

        <div className="biz-stat">
          <span className="biz-stat-label">Shared monthly pool</span>
          <b className="biz-stat-value">{formatCents(sharedPoolAvailable)} available</b>
          <small>
            {formatCents(totalPledge)} pledged · {formatCents(totalLent)} lent · {formatCents(totalBorrowed)}{' '}
            borrowed
          </small>
        </div>

        <div className="biz-stat">
          <span className="biz-stat-label">Fixed internal rates</span>
          <b className="biz-stat-value">
            {formatCents(business.assessment)} / {formatCents(business.premium)}
          </b>
          <small>
            Assessment / Premium · {boundCount} of {team.members.length} bound
          </small>
        </div>
      </div>

      <div className="biz-readiness">
        {providerPills}
        <small>
          {!openai
            ? 'OpenAI key missing on owner PC — organization assessment calls are blocked until configured.'
            : !anthropic
              ? 'OpenAI ready for assessments. Add an Anthropic key on the owner PC for coding premium calls.'
              : 'Both provider keys are configured on the owner PC. Fixed internal rates govern team limits, not provider billing.'}
        </small>
      </div>

      {/* Personal Contribution, Reserve & Opt-Out */}
      <div className="biz-section">
        <div className="biz-section-head">
          <div className="biz-section-title">
            <h3>
              <ShieldCheck aria-hidden="true" /> Your sharing &amp; personal reserve
            </h3>
            <span
              className="pill biz-pill"
              data-tone={!myActive || !myAccount ? 'muted' : myPledge > 0 ? 'ok' : 'muted'}
            >
              {!myActive
                ? 'Active membership required'
                : !myAccount
                  ? 'Account unbound'
                  : myPledge > 0
                    ? `Pledging ${formatCents(myPledge)}/mo`
                    : 'Opted out'}
            </span>
          </div>
          {myAccount && myActive && (
            <div className="biz-section-actions">
              {myPledge > 0 && (
                <button
                  type="button"
                  className="border"
                  disabled={pending || busyOp !== null}
                  onClick={() =>
                    runOp(
                      'businessShare',
                      { pledge: 0, reserve: myAccount.reserve, month: utcMonth },
                      () => {
                        setPledgeInput('0.00')
                        setReserveInput(centsToInput(myAccount.reserve))
                        setShareDirty(false)
                      },
                    )
                  }
                >
                  <Pause aria-hidden="true" />
                  Opt out
                </button>
              )}
              <button
                type="button"
                className="border"
                aria-expanded={shareOpen}
                aria-controls={sharePanelId}
                onClick={() => setShareOpen((v) => !v)}
              >
                {shareOpen ? 'Hide controls' : 'Configure reserve & sharing'}
                <span className="biz-chevron" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {pending && (
          <div className="biz-banner" role="status">
            <div className="biz-banner-body">
              <Clock aria-hidden="true" />
              <span>
                Your previous signed pool update is awaiting owner sync and your confirmation sync. Sharing
                controls unlock once synced.
              </span>
            </div>
          </div>
        )}

        {!myActive ? (
          <div className="biz-note">
            Active membership required: your daily team call cap is 0, so you cannot spend, borrow, pledge, or
            opt into monthly business sharing until the owner sets a positive daily cap.
          </div>
        ) : !myAccount ? (
          <div className="biz-note">
            No corporate account is bound to your signed key <code>{shortKey(team.key)}</code> yet. Ask the
            owner to bind your verified @{business.domain} email and assign your monthly allocation.
          </div>
        ) : (
          <>
            <div className="biz-summary-strip">
              <div className="biz-kv">
                <small>Own balance left</small>
                <b>{formatCents(myOwnRemaining)}</b>
              </div>
              <div className="biz-kv">
                <small>Protected reserve</small>
                <b>{formatCents(myAccount.reserve)}</b>
              </div>
              <div className="biz-kv">
                <small>Lendable right now</small>
                <b>{formatCents(myLendableNow)}</b>
              </div>
              <div className="biz-kv">
                <small>Borrowing capacity left</small>
                <b>{formatCents(myBorrowRemaining)}</b>
              </div>
            </div>

            <div id={sharePanelId} className="biz-disclosure" hidden={!shareOpen}>
              <div className="biz-presets" role="group" aria-label="Quick pledge presets">
                <button
                  type="button"
                  disabled={pending || busyOp !== null}
                  onClick={() => {
                    setPledgeInput('0.00')
                    setShareDirty(true)
                  }}
                >
                  Opt out ($0.00)
                </button>
                {[25, 50].map((pct) => {
                  const val = Math.floor((myAccount.allocation * pct) / 100)
                  return (
                    <button
                      key={pct}
                      type="button"
                      disabled={pending || busyOp !== null || myAccount.allocation === 0}
                      onClick={() => {
                        setPledgeInput(centsToInput(val))
                        setShareDirty(true)
                      }}
                    >
                      {pct}% ({formatCents(val)})
                    </button>
                  )
                })}
                <button
                  type="button"
                  disabled={pending || busyOp !== null || myAccount.allocation === 0}
                  onClick={() => {
                    const res = draftReserveCents ?? myAccount.reserve
                    const maxAfterReserve = Math.max(0, myAccount.allocation - mySpent - res)
                    setPledgeInput(centsToInput(maxAfterReserve))
                    setShareDirty(true)
                  }}
                >
                  Max after reserve
                </button>
              </div>

              <div className="biz-grid">
                <div className="biz-field">
                  <label>
                    Monthly lending pledge (USD)
                    <input
                      type="text"
                      inputMode="decimal"
                      value={pledgeInput}
                      disabled={pending || busyOp !== null}
                      aria-invalid={Boolean(pledgeError)}
                      aria-describedby={pledgeMsgId}
                      onChange={(e) => {
                        setPledgeInput(e.target.value)
                        setShareDirty(true)
                      }}
                    />
                  </label>
                  {pledgeError ? (
                    <small id={pledgeMsgId} className="biz-field-err">
                      {pledgeError}
                    </small>
                  ) : (
                    <small id={pledgeMsgId} className="biz-field-hint">
                      Max cap teammates may borrow from you in {utcMonth} UTC (0 opts out).
                    </small>
                  )}
                </div>

                <div className="biz-field">
                  <label>
                    Personal reserve (USD)
                    <input
                      type="text"
                      inputMode="decimal"
                      value={reserveInput}
                      disabled={pending || busyOp !== null}
                      aria-invalid={Boolean(reserveError)}
                      aria-describedby={reserveMsgId}
                      onChange={(e) => {
                        setReserveInput(e.target.value)
                        setShareDirty(true)
                      }}
                    />
                  </label>
                  {reserveError ? (
                    <small id={reserveMsgId} className="biz-field-err">
                      {reserveError}
                    </small>
                  ) : (
                    <small id={reserveMsgId} className="biz-field-hint">
                      Protected portion of your {formatCents(myAccount.allocation)} allocation never lent out.
                    </small>
                  )}
                </div>
              </div>

              {exceedsBalance && (
                <small className="biz-field-err" role="alert">
                  Reduce your pledge or reserve. You have {formatCents(myOwnRemaining)} left and have lent {formatCents(myLent)} this month.
                </small>
              )}

              <div className="biz-actions-bar">
                <small>
                  Signed with project key <code>{shortKey(team.key)}</code> for {utcMonth} UTC · preview
                  lendable now: {formatCents(draftLendablePreview)}.
                </small>
                <div className="biz-section-actions">
                  {shareDirty && (
                    <button
                      type="button"
                      className="border"
                      disabled={busyOp !== null}
                      onClick={() => {
                        setPledgeInput(centsToInput(savedPledge))
                        setReserveInput(centsToInput(savedReserve))
                        setShareDirty(false)
                      }}
                    >
                      Reset
                    </button>
                  )}
                  <button
                    type="button"
                    className="border"
                    disabled={pending || busyOp !== null || (myAccount.pledge === 0 && !shareDirty)}
                    onClick={() =>
                      runOp(
                        'businessShare',
                        { pledge: 0, reserve: myAccount.reserve, month: utcMonth },
                        () => {
                          setPledgeInput('0.00')
                          setReserveInput(centsToInput(myAccount.reserve))
                          setShareDirty(false)
                        },
                      )
                    }
                  >
                    Opt out ($0)
                  </button>
                  <button
                    type="button"
                    className="submit"
                    disabled={!shareValid || pending || busyOp !== null}
                    onClick={() =>
                      runOp(
                        'businessShare',
                        {
                          pledge: draftPledgeCents!,
                          reserve: draftReserveCents!,
                          month: utcMonth,
                        },
                        () => setShareDirty(false),
                      )
                    }
                  >
                    {busyOp === 'businessShare' ? 'Signing update…' : 'Save signed share'}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Progressive Disclosure: Usage Analytics */}
      <div className="biz-section">
        <div className="biz-section-head">
          <div className="biz-section-title">
            <h3>
              <Activity aria-hidden="true" /> Usage analytics
            </h3>
            <span className="pill biz-pill" data-tone="muted">
              {formatCents(totalSpent)} spent · {companySpentPct}% of cap
            </span>
          </div>
          <button
            type="button"
            className="border"
            aria-expanded={analyticsOpen}
            aria-controls={analyticsPanelId}
            onClick={() => setAnalyticsOpen((v) => !v)}
          >
            {analyticsOpen ? 'Hide analytics' : 'Inspect breakdown'}
            <span className="biz-chevron" aria-hidden="true" />
          </button>
        </div>

        <div id={analyticsPanelId} className="biz-disclosure" hidden={!analyticsOpen}>
          <div className="biz-analytics-bars">
            <div className="biz-bar-meta">
              <span>
                Company spend: {formatCents(totalSpent)} of {formatCents(business.cap)}
              </span>
              <span>Remaining: {formatCents(companyRemaining)}</span>
            </div>
            <div className="biz-stack-track" aria-hidden="true">
              <div className="biz-stack-spent" style={{ width: `${companySpentPct}%` }} />
            </div>
            <small>
              At fixed internal rates, remaining company budget covers up to {rateSummaryParts[0]} or{' '}
              {rateSummaryParts[1]}.{' '}
              {totalAllocated > business.cap
                ? `Note: active member allocations (${formatCents(totalAllocated)}) exceed the company cap (${formatCents(business.cap)}), so the company cap stops spend first.`
                : `Unallocated headroom: ${formatCents(Math.max(0, business.cap - totalAllocated))}.`}
            </small>
          </div>

          <div className="biz-members-list" aria-label="Per-member monthly usage">
            {team.members.map((m) => {
              const acc = business.accounts[m.key]
              const mSpent = acc ? acctSpent(acc) : 0
              const mLent = acc ? acctLent(acc) : 0
              const mBorrowed = acc ? acctBorrowed(acc) : 0
              const mPledge = acc ? acctPledge(acc, m.cap > 0) : 0
              const utilPct =
                acc && acc.allocation > 0
                  ? Math.min(100, Math.round(((mSpent + mLent) / acc.allocation) * 100))
                  : 0
              return (
                <div className="biz-member-row" key={m.key}>
                  <div className="biz-member-main">
                    <div className="biz-member-head">
                      <b>{m.name}</b>
                      {m.key === team.owner && <span className="pill biz-pill">Owner</span>}
                      {!m.cap && (
                        <span className="pill biz-pill" data-tone="muted">
                          Inactive (cap 0)
                        </span>
                      )}
                      <code>{shortKey(m.key)}</code>
                    </div>
                    <small>
                      {acc
                        ? `${acc.email} · Spent ${formatCents(mSpent)} · Lent ${formatCents(mLent)} / ${formatCents(mPledge)} · Borrowed ${formatCents(mBorrowed)} / ${formatCents(acc.borrowLimit)} · Reserve ${formatCents(acc.reserve)}`
                        : 'No corporate email or monthly budget bound'}
                    </small>
                  </div>
                  <div className="biz-member-side">
                    {acc ? (
                      <div className="biz-member-meter">
                        <div className="biz-bar-meta">
                          <span>{formatCents(mSpent + mLent)}</span>
                          <span>{formatCents(acc.allocation)}</span>
                        </div>
                        <div className="track" aria-hidden="true">
                          <i style={{ width: `${utilPct}%` }} />
                        </div>
                      </div>
                    ) : (
                      <span className="pill biz-pill" data-tone="muted">
                        Unbound
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
            {extraAccountKeys.map(([k, acc]) => {
              const mSpent = acctSpent(acc)
              return (
                <div className="biz-member-row" key={k}>
                  <div className="biz-member-main">
                    <div className="biz-member-head">
                      <b>Former member</b>
                      <span className="pill biz-pill" data-tone="muted">
                        Not in team roster
                      </span>
                      <code>{shortKey(k)}</code>
                    </div>
                    <small>
                      {acc.email} · Spent {formatCents(mSpent)} · Allocation {formatCents(acc.allocation)}
                    </small>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Progressive Disclosure: Member Allocation & Corporate Email Binding */}
      <div className="biz-section">
        <div className="biz-section-head">
          <div className="biz-section-title">
            <h3>
              <Users aria-hidden="true" /> Member allocations &amp; corporate email binding
            </h3>
            <span className="pill biz-pill" data-tone="muted">
              {boundCount} / {team.members.length} bound
            </span>
          </div>
          <button
            type="button"
            className="border"
            aria-expanded={accountsOpen}
            aria-controls={accountsPanelId}
            onClick={() => setAccountsOpen((v) => !v)}
          >
            {accountsOpen
              ? isOwner
                ? 'Hide directory'
                : 'Hide accounts'
              : isOwner
                ? 'Manage member accounts'
                : 'View email bindings'}
            <span className="biz-chevron" aria-hidden="true" />
          </button>
        </div>

        <div id={accountsPanelId} className="biz-disclosure" hidden={!accountsOpen}>
          <div className="biz-members-list">
            {team.members.map((m) => {
              const acc = business.accounts[m.key]
              return (
                <div className="biz-member-row" key={m.key}>
                  <div className="biz-member-main">
                    <div className="biz-member-head">
                      <b>{m.name}</b>
                      {m.key === team.owner && <span className="pill biz-pill">Owner</span>}
                      {m.key === team.key && (
                        <span className="pill biz-pill" data-tone="ok">
                          You
                        </span>
                      )}
                      {!m.cap && (
                        <span className="pill biz-pill" data-tone="muted">
                          Inactive (cap 0)
                        </span>
                      )}
                      <code>{shortKey(m.key)}</code>
                    </div>
                    <small>
                      {acc
                        ? `${acc.email} · Allocation ${formatCents(acc.allocation)}/mo · Borrow limit ${formatCents(acc.borrowLimit)}/mo`
                        : `Unbound · requires manual @${business.domain} verification by owner`}
                    </small>
                  </div>
                  {isOwner && (
                    <div className="biz-member-side">
                      <button
                        type="button"
                        className="border"
                        aria-label={`Edit business account for ${m.name}`}
                        onClick={() => {
                          const targetAcc = business.accounts[m.key]
                          setSelectedKey(m.key)
                          setAcctEmailInput(targetAcc?.email ?? '')
                          setAcctAllocInput(centsToInput(targetAcc?.allocation ?? 0))
                          setAcctBorrowInput(centsToInput(targetAcc?.borrowLimit ?? 0))
                          setAcctDirty(false)
                          requestAnimationFrame(() => document.getElementById(accountEmailId)?.focus())
                        }}
                      >
                        {acc ? 'Edit' : 'Bind email'}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {isOwner ? (
            <div className="biz-editor-box">
              <div className="biz-note">
                Owner verification: confirm out of band that the teammate owns both the @{business.domain}{' '}
                email and the selected signed project key. Medusa stores no passwords and does not verify emails
                externally.
              </div>

              <div className="biz-grid">
                <div className="biz-field">
                  <label>
                    Team member (signed project key)
                    <select
                      value={selectedKey}
                      disabled={busyOp !== null}
                      onChange={(e) => {
                        const nextKey = e.target.value
                        const nextAcc = business.accounts[nextKey]
                        setSelectedKey(nextKey)
                        setAcctEmailInput(nextAcc?.email ?? '')
                        setAcctAllocInput(centsToInput(nextAcc?.allocation ?? 0))
                        setAcctBorrowInput(centsToInput(nextAcc?.borrowLimit ?? 0))
                        setAcctDirty(false)
                      }}
                    >
                      {team.members.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.name} ({shortKey(m.key)}){m.cap ? '' : ' — inactive'}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedMember && !selectedMember.cap && (
                    <small className="biz-field-hint">
                      Active membership required: set a daily team cap &gt; 0 in Team settings before this
                      member can spend or share.
                    </small>
                  )}
                </div>

                <div className="biz-field">
                  <label htmlFor={accountEmailId}>Corporate email (@{business.domain})</label>
                  <input
                    id={accountEmailId}
                    type="email"
                    value={acctEmailInput}
                    placeholder={`teammate@${business.domain}`}
                    disabled={busyOp !== null}
                    aria-invalid={Boolean(acctEmailInput && acctEmailError)}
                    aria-describedby={accountEmailMsgId}
                    onChange={(e) => {
                      setAcctEmailInput(e.target.value)
                      setAcctDirty(true)
                    }}
                  />
                  {acctEmailInput && acctEmailError ? (
                    <small id={accountEmailMsgId} className="biz-field-err">
                      {acctEmailError}
                    </small>
                  ) : duplicateEmailOwner ? (
                    <small id={accountEmailMsgId} className="biz-field-hint">
                      Note: this address is currently assigned to{' '}
                      {memberByKey.get(duplicateEmailOwner[0])?.name ?? shortKey(duplicateEmailOwner[0])}.
                    </small>
                  ) : (
                    <small id={accountEmailMsgId} className="biz-field-hint">
                      Bound to signed key <code>{shortKey(selectedKey)}</code>.
                    </small>
                  )}
                </div>

                <div className="biz-field">
                  <label>
                    Monthly allocation (USD)
                    <input
                      type="text"
                      inputMode="decimal"
                      value={acctAllocInput}
                      placeholder="25.00"
                      disabled={busyOp !== null}
                      aria-invalid={Boolean(acctAllocError)}
                      aria-describedby={accountAllocMsgId}
                      onChange={(e) => {
                        setAcctAllocInput(e.target.value)
                        setAcctDirty(true)
                      }}
                    />
                  </label>
                  {acctAllocError ? (
                    <small id={accountAllocMsgId} className="biz-field-err">
                      {acctAllocError}
                    </small>
                  ) : (
                    <small id={accountAllocMsgId} className="biz-field-hint">
                      {acctAllocCents} integer cents · projected active total:{' '}
                      {formatCents(projectedTotalAllocated)}.
                    </small>
                  )}
                </div>

                <div className="biz-field">
                  <label>
                    Monthly borrow limit (USD)
                    <input
                      type="text"
                      inputMode="decimal"
                      value={acctBorrowInput}
                      placeholder="10.00"
                      disabled={busyOp !== null}
                      aria-invalid={Boolean(acctBorrowError)}
                      aria-describedby={accountBorrowMsgId}
                      onChange={(e) => {
                        setAcctBorrowInput(e.target.value)
                        setAcctDirty(true)
                      }}
                    />
                  </label>
                  {acctBorrowError ? (
                    <small id={accountBorrowMsgId} className="biz-field-err">
                      {acctBorrowError}
                    </small>
                  ) : (
                    <small id={accountBorrowMsgId} className="biz-field-hint">
                      Max extra shared pool cents this teammate may borrow in {utcMonth} UTC.
                    </small>
                  )}
                </div>
              </div>

              <div className="biz-actions-bar">
                <small>
                  {projectedTotalAllocated > business.cap
                    ? `Active allocations (${formatCents(projectedTotalAllocated)}) exceed the ${formatCents(business.cap)} company cap; the company cap remains the hard ceiling.`
                    : `Company monthly cap ceiling: ${formatCents(business.cap)}.`}
                </small>
                <div className="biz-section-actions">
                  {acctDirty && (
                    <button
                      type="button"
                      className="border"
                      disabled={busyOp !== null}
                      onClick={() => {
                        setAcctEmailInput(selectedAccount?.email ?? '')
                        setAcctAllocInput(centsToInput(selectedAccount?.allocation ?? 0))
                        setAcctBorrowInput(centsToInput(selectedAccount?.borrowLimit ?? 0))
                        setAcctDirty(false)
                      }}
                    >
                      Reset
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary"
                    disabled={!acctValid || busyOp !== null}
                    onClick={() =>
                      runOp(
                        'businessAccount',
                        {
                          key: selectedKey,
                          email: normalizedAcctEmail,
                          allocation: acctAllocCents!,
                          borrowLimit: acctBorrowCents!,
                        },
                        () => setAcctDirty(false),
                      )
                    }
                  >
                    {busyOp === 'businessAccount' ? 'Saving account…' : 'Save member account'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <small>
              Only the workspace owner can bind @{business.domain} corporate emails or adjust monthly member
              allocations and borrow limits.
            </small>
          )}
        </div>
      </div>

      {/* Progressive Disclosure: Owner Policy & Internal Rates */}
      {isOwner && (
        <PolicySection
          business={business}
          utcMonth={utcMonth}
          busyOp={busyOp}
          open={policyOpen}
          onToggle={() => setPolicyOpen((v) => !v)}
          onSave={(payload, done) => runOp('businessPolicy', payload, done)}
        />
      )}

      <BusinessGuide
        domain={business.domain}
        viewerKey={team.key}
        assessment={business.assessment}
        premium={business.premium}
      />
    </section>
  )
}
