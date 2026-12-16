import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  Check,
  CircleAlert,
  Copy,
  GitBranch,
  Layers,
  ListChecks,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react'
import type { Team, Member, Job } from './team'
import type { Offer } from './pool'
import { teamBusy } from './labels'
import './pool.css'
import { useAfter } from './motion'

type Route = NonNullable<Job['route']>
type Info = {
  autoSync?: boolean
  team?: Team
  key: string
  openai: boolean
  anthropic: boolean
  offer?: Offer
  pendingPool?: boolean
  message?: string
}

const DEFAULT_OFFER: Offer = { volunteer: true, model: '', limit: 5, slots: 1, start: 0, end: 0 }
const EMPTY_MEMBER: Member = { key: '', name: '', cap: 3, used: 0, manager: false }
const ROUTES: { id: Route; label: string; hint: string }[] = [
  {
    id: 'auto',
    label: 'Auto',
    hint: 'Uses team compute first, then volunteer helpers, then organization API with approval.',
  },
  {
    id: 'compute',
    label: 'Compute',
    hint: 'Queues for an available compute worker to run automatically on worker sync.',
  },
  {
    id: 'volunteer',
    label: 'Volunteer',
    hint: 'Queues for a volunteer worker to accept locally and return a patch or answer.',
  },
  {
    id: 'api',
    label: 'Org API',
    hint: 'Explicitly requests an organization API call (requires owner/manager approval).',
  },
]
const pad2 = (n: number) => String(Math.trunc(n)).padStart(2, '0')
const clampInt = (raw: string, min: number, max: number) => {
  const n = Math.trunc(Number(raw))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min
}
const stamp = (at: number) =>
  new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const formatUtcWindow = (start: number, end: number) =>
  start === end ? 'All day UTC' : `${pad2(start)}:00–${pad2(end)}:00 UTC`
const inUtcWindow = (start: number, end: number, hour: number) =>
  start === end ? true : start < end ? hour >= start && hour < end : hour >= start || hour < end
const hasActiveOffer = (offer?: Offer) => Boolean(offer && offer.limit > 0 && offer.slots > 0)
const routeLabel = (route?: Route, stage?: string) => {
  if (route) return ROUTES.find((r) => r.id === route)?.label ?? route
  if (stage && ['Queued', 'Offered', 'Accepted'].includes(stage)) return 'Pool'
  return 'Org API'
}

function workerAvailability(
  offer: Offer | undefined,
  teamPaused: boolean | undefined,
  busySlots: number,
  utcHour: number,
): { label: string; tone: 'ok' | 'warn' | 'busy' | 'muted'; available: boolean } {
  if (!offer) return { label: 'No offer', tone: 'muted', available: false }
  if (teamPaused) return { label: 'Team paused', tone: 'warn', available: false }
  if (offer.limit <= 0 || offer.slots <= 0) return { label: 'Paused', tone: 'warn', available: false }
  if (!inUtcWindow(offer.start, offer.end, utcHour))
    return { label: 'Outside UTC', tone: 'muted', available: false }
  if (busySlots >= offer.slots) return { label: 'Busy', tone: 'busy', available: false }
  return { label: 'Available', tone: 'ok', available: true }
}

function isVolunteerOffer(j: Job, worker?: Member, myOffer?: Offer, isMine?: boolean) {
  if (j.route === 'volunteer') return true
  if (j.route === 'compute' || j.route === 'api') return false
  if (worker?.offer) return worker.offer.volunteer
  if (isMine && myOffer) return myOffer.volunteer
  return true
}

function jobProgress(stage: string, route?: Route): { label: string; pct: number; low?: boolean } {
  if (stage === 'Complete') return { label: 'Complete', pct: 100 }
  if (stage === 'Declined' || stage === 'Failed') return { label: stage, pct: 100, low: true }
  if (route && route !== 'api' && ['Queued', 'Offered', 'Accepted'].includes(stage)) {
    const map: Record<string, { label: string; pct: number }> = {
      Queued: { label: 'Step 1 of 4 · Queued for owner sync', pct: 25 },
      Offered: { label: 'Step 2 of 4 · Offered to worker', pct: 50 },
      Accepted: { label: 'Step 3 of 4 · Accepted by worker', pct: 75 },
    }
    return map[stage] ?? { label: stage, pct: 50 }
  }
  const apiMap: Record<string, { label: string; pct: number }> = {
    Approved: { label: 'Approved for next owner sync', pct: 45 },
    Submitted: { label: 'Step 1 of 3 · Awaiting approval or assessment', pct: 33 },
    Processing: { label: 'Step 2 of 3 · Running organization call', pct: 66 },
    'Premium review': { label: 'Step 2 of 3 · Awaiting premium decision', pct: 75 },
    Compare: { label: 'Step 2 of 3 · Comparing responses', pct: 80 },
  }
  return apiMap[stage] ?? { label: stage, pct: 50 }
}

function diffLines(patch: string) {
  const all = patch.replace(/\r\n/g, '\n').split('\n')
  const truncated = all.length > 2000
  const lines = (truncated ? all.slice(0, 2000) : all).map((text) => {
    const kind =
      text.startsWith('diff ') ||
      text.startsWith('index ') ||
      text.startsWith('--- ') ||
      text.startsWith('+++ ')
        ? 'meta'
        : text.startsWith('@@')
          ? 'hunk'
          : text.startsWith('+')
            ? 'add'
            : text.startsWith('-')
              ? 'del'
              : 'ctx'
    return { text, kind }
  })
  return { lines, total: all.length, truncated }
}

// Members can't edit shared settings, so their copy follows each sync; the owner keeps unsaved edits.
export const reloadsSettings = (op: string, next: { team?: { owner?: string }; key: string }) =>
  ['get', 'join', 'create', 'policy'].includes(op) || (op === 'sync' && next.team?.owner !== next.key)

function CopyButton({
  text,
  ariaLabel = 'Copy public key',
  caption,
}: {
  text: string
  ariaLabel?: string
  caption?: string
}) {
  const [copied, mark] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => mark(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      type="button"
      className={caption ? 'border' : 'round'}
      aria-label={copied ? 'Copied' : ariaLabel}
      onClick={
        () =>
          navigator.clipboard
            .writeText(text)
            .then(() => mark(true))
            .catch(() => {}) // the window lost focus; the text simply isn't marked as copied
      }
    >
      {copied ? <Check /> : <Copy />}
      {caption && (copied ? 'Copied' : caption)}
    </button>
  )
}

function PoolPillars() {
  return (
    <div className="pool-pillars">
      <div className="pool-pillar">
        <strong>
          <ListChecks /> Auto-routed tasks
        </strong>
        <small>
          Default Auto routing schedules team compute first, then volunteers, then organization API calls with
          approval.
        </small>
      </div>
      <div className="pool-pillar">
        <strong>
          <Users /> Opt-in worker offers
        </strong>
        <small>
          Contributors set their own volunteer or compute mode, model, daily cap, slots, and UTC hours. No
          automatic subscription sharing.
        </small>
      </div>
      <div className="pool-pillar">
        <strong>
          <RefreshCw /> Signed local sync
        </strong>
        <small>
          Members sign requests, offers, approvals and patches locally. Owner sync schedules offers and runs
          approved calls.
        </small>
      </div>
    </div>
  )
}

function PoolCallout({
  title,
  body,
  action,
  primary,
  onClick,
  className = 'panel card',
}: {
  title: string
  body: string
  action: string
  primary?: boolean
  onClick: () => void
  className?: string
}) {
  return (
    <section className={className}>
      <div className="pool-head">
        <div className="pool-head-meta">
          <h2>{title}</h2>
          <p>{body}</p>
        </div>
        <div className="pool-head-actions">
          <button type="button" className={primary ? 'primary' : 'border'} onClick={onClick}>
            {action} <ArrowUpRight aria-hidden />
          </button>
        </div>
      </div>
    </section>
  )
}

function PoolOverview({ note }: { note?: string }) {
  return (
    <section className="panel card pool-intro">
      <div className="pool-intro-head">
        <div className="pool-intro-icon" aria-hidden>
          <Layers />
        </div>
        <div>
          <h2>Team Pool overview</h2>
          <p>
            Share signed tasks, opt-in worker capacity, and budgeted organization API calls across a trusted
            project folder.
          </p>
        </div>
      </div>
      <PoolPillars />
      {note && <small>{note}</small>}
    </section>
  )
}

export function TeamPage({
  root,
  usePlan,
  pool = false,
  navigate = () => {},
}: {
  root: string
  usePlan: (goal: string) => void
  pool?: boolean
  navigate?: (page: 'Team workspace' | 'Team Pool') => void
}) {
  const [info, set] = useState<Info>(),
    [error, warn] = useState(''),
    [busy, wait] = useState(''),
    [dismissedMsg, dismissMsg] = useState(''),
    slow = useAfter(!!busy)
  const [owner, pin] = useState(''),
    [context, write] = useState(''),
    [goal, type] = useState(''),
    [route, setRoute] = useState<Route>('auto'),
    [cap, budget] = useState(10)
  const [member, edit] = useState<Member>(EMPTY_MEMBER)
  const [offerForm, setOfferForm] = useState<Offer>(DEFAULT_OFFER),
    [offerDirty, setOfferDirty] = useState(false)
  const [split, setSplit] = useState(false)
  const [lend, setLend] = useState<number>()
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [jobFilter, setJobFilter] = useState<'all' | 'action' | 'active' | 'done'>('all')
  const [openai, keyA] = useState(''),
    [anthropic, keyB] = useState('')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  const t = info?.team,
    myKey = t?.key || info?.key || '',
    me = t?.members.find((m) => m.key === myKey),
    host = Boolean(t && t.owner === info?.key),
    isManager = Boolean(host || me?.manager)

  async function act(op: string, data: object = {}) {
    wait(op)
    warn('')
    try {
      const next: Info = await window.medusa.send('team', { ...data, op })
      set(next)
      dismissMsg('')
      if (op === 'credentials') {
        keyA('')
        keyB('')
        warn('Organization settings saved locally.')
      }
      if (next.team && reloadsSettings(op, next)) {
        write(next.team.context)
        budget(next.team.cap)
      }
      if (['get', 'join', 'create', 'offer', 'poolPause'].includes(op) || (!offerDirty && op === 'sync')) {
        if (next.offer) {
          setOfferForm(next.offer)
          setOfferDirty(false)
        } else if (op === 'poolPause') {
          setOfferForm((prev) => ({ ...prev, limit: 0, slots: 1 }))
          setOfferDirty(false)
        }
      }
      if (op === 'submit') {
        type('')
        if (!next.message) warn('Signed task sent. The owner must sync to receive it.')
      }
      if (op === 'answer' && 'id' in data && typeof (data as { id?: unknown }).id === 'string') {
        const jobId = (data as { id: string }).id
        setAnswers((prev) => {
          const copy = { ...prev }
          delete copy[jobId]
          return copy
        })
      }
      if (op === 'member') edit(EMPTY_MEMBER)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait('')
    }
  }

  useEffect(() => {
    if (!root) return
    void act('get')
    return window.medusa.listen('pool-change', (error) => {
      if (error) warn(String(error))
      else
        window.medusa
          .send('team', { op: 'get' })
          .then(set)
          .catch((e: Error) => warn(e.message))
    })
  }, [root])

  const keyBox = info && (
    <section className="panel card">
      <h3>Your public project key</h3>
      <div className="row key">
        <code>{info.key}</code>
        <CopyButton text={info.key} />
      </div>
      <p>
        Exchange public keys with the owner over a trusted channel. Keep this project folder private. Everyone
        with folder access can read the shared files.
      </p>
    </section>
  )

  if (!root)
    return (
      <div className="team">
        {pool ? (
          <>
            <PoolOverview note="No repository selected. Select a Git repository above to host, join, or sync a team workspace." />
            <PoolCallout
              className="panel card pool-setup"
              title="Set up Team workspace"
              body="Select a Git repository above, then open Team workspace to create or join a shared folder and enable Team Pool."
              action="Team workspace"
              primary
              onClick={() => navigate('Team workspace')}
            />
          </>
        ) : (
          <PoolCallout
            title="Repository required"
            body="No repository selected. Select a Git repository above to host, join, or sync a team workspace."
            action="Open Team Pool"
            onClick={() => navigate('Team Pool')}
          />
        )}
      </div>
    )

  const utcHour = new Date(now).getUTCHours()
  const memberName = (key: string) => t?.members.find((m) => m.key === key)?.name || 'Former member'
  const activeCountFor = (key: string) =>
    t?.jobs.filter((j) => j.worker === key && ['Offered', 'Accepted'].includes(j.stage)).length ?? 0

  const today = new Date(now).toISOString().slice(0, 10)
  const current = t?.day === today
  const shared =
    t?.members.reduce(
      (sum, m) =>
        sum +
        Math.max(0, Math.min(m.cap - (current ? m.used : 0), (m.lend ?? 0) - (current ? (m.lent ?? 0) : 0))),
      0,
    ) ?? 0
  const orgRemaining = t ? Math.max(0, t.cap - (current ? t.used : 0)) : 0
  const orgPct = t && t.cap > 0 ? Math.min(100, Math.round((orgRemaining / t.cap) * 100)) : 0
  const myRemaining = me ? Math.max(0, me.cap - (current ? me.used : 0)) : 0

  const workerRows =
    t?.members.map((m) => {
      const activeSlots = activeCountFor(m.key)
      const status = workerAvailability(m.offer, t.paused, activeSlots, utcHour)
      if (m.contributionDay === today && m.offer?.limit && (m.contributed ?? 0) >= m.offer.limit) {
        status.available = false
        status.label = 'Daily limit'
        status.tone = 'warn'
      }
      const freeSlots = m.offer && status.available ? Math.max(0, m.offer.slots - activeSlots) : 0
      return { member: m, activeSlots, status, freeSlots }
    }) ?? []
  const offeredWorkers = workerRows.filter((w) => w.member.offer)
  const availableWorkers = offeredWorkers.filter((w) => w.status.available)
  const totalSlots = offeredWorkers.reduce((n, w) => n + (w.member.offer?.slots ?? 0), 0)
  const totalFreeSlots = availableWorkers.reduce((n, w) => n + w.freeSlots, 0)

  const completeJobs = t?.jobs.filter((j) => j.stage === 'Complete').length ?? 0
  const activePoolJobs =
    t?.jobs.filter((j) => ['Offered', 'Accepted', 'Processing'].includes(j.stage)).length ?? 0
  const queuedJobs = t?.jobs.filter((j) => ['Queued', 'Submitted', 'Approved'].includes(j.stage)).length ?? 0

  const localOffer = info?.offer
  const myOfferStatus = workerAvailability(localOffer, t?.paused, activeCountFor(myKey), utcHour)
  const canQuickPause = !!me?.lend || hasActiveOffer(localOffer) || hasActiveOffer(me?.offer)

  const needsMyAction = (j: Job) =>
    (j.worker === myKey && ['Offered', 'Accepted'].includes(j.stage)) ||
    (isManager && j.stage === 'Submitted') ||
    (host && ['Premium review', 'Compare'].includes(j.stage))

  const visibleJobs = (t?.jobs ?? []).filter((j) => {
    if (jobFilter === 'action') return needsMyAction(j)
    if (jobFilter === 'active')
      return [
        'Submitted',
        'Approved',
        'Queued',
        'Offered',
        'Accepted',
        'Processing',
        'Premium review',
        'Compare',
      ].includes(j.stage)
    if (jobFilter === 'done') return ['Complete', 'Declined', 'Failed'].includes(j.stage)
    return true
  })

  const events = [...(t?.events ?? [])].sort((a, b) => b.at - a.at)
  const selectedRoute = ROUTES.find((r) => r.id === route) ?? ROUTES[0]

  const roleLabel = host ? 'Owner' : isManager ? 'Manager' : 'Member'
  const headMeta = t && (
    <div className="pool-head-meta">
      <div className="pool-head-title">
        <h2>{pool ? 'Pool overview' : host ? 'Workspace owner' : isManager ? 'Workspace manager' : 'Team member'}</h2>
        <span className="pill" data-status={t.paused ? 'paused' : 'ready'}>
          <i />
          {t.paused ? 'Pool paused' : 'Pool active'}
        </span>
        {pool && <span className="pill">{roleLabel}</span>}
        {info?.pendingPool && <span className="pill">Awaiting owner sync</span>}
      </div>
      <p>
        {t.dir} · Revision {t.revision}
      </p>
      <p>
        {t.used} / {t.cap} organization calls reserved · {t.day} UTC
      </p>
    </div>
  )

  return (
    <fieldset disabled={!!busy} className="team" aria-busy={!!busy}>
      <p className="team-status" role="status">
        {slow ? teamBusy(busy) : ''}
      </p>
      {error && (
        <button type="button" className="notice" onClick={() => warn('')}>
          {error}
        </button>
      )}
      {info?.message && info.message !== dismissedMsg && (
        <div className="pool-banner" data-tone="info" role="status">
          <div className="pool-banner-body">
            <CircleAlert />
            <span>{info.message}</span>
          </div>
          <button
            type="button"
            className="round"
            aria-label="Dismiss message"
            onClick={() => dismissMsg(info.message || '')}
          >
            <X />
          </button>
        </div>
      )}
      {t && info?.pendingPool && (
        <div className="pool-banner" data-tone="pending" role="status">
          <div className="pool-banner-body">
            <RefreshCw />
            <span>Signed pool action awaiting owner sync to take effect across the team.</span>
          </div>
        </div>
      )}
      {t?.paused && (
        <div className="pool-banner" data-tone="warn" role="status">
          <div className="pool-banner-body">
            <Pause />
            <span>Team pool is paused by the owner. New pool offers are held until resumed.</span>
          </div>
        </div>
      )}
      {!t ? (
        pool ? (
          <>
            <PoolOverview />
            <PoolCallout
              className="panel card pool-setup"
              title="No team workspace connected"
              body="Host a shared workspace folder or join with an owner public key in Team workspace to submit tasks, share worker offers, and lend organization calls."
              action="Team workspace"
              primary
              onClick={() => navigate('Team workspace')}
            />
          </>
        ) : (
          <>
            <PoolCallout
              title="Workspace setup"
              body="Create a shared team folder or join an existing workspace with an owner public key."
              action="Open Team Pool"
              onClick={() => navigate('Team Pool')}
            />
            <div className="pair section">
              <section className="panel card">
                <h2>Host a workspace</h2>
                <p>
                  Choose an empty folder synced across the team, outside your source repository. Only your
                  computer can authorize organization spending.
                </p>
                <button type="button" className="primary" onClick={() => act('create')}>
                  Choose folder and create
                </button>
              </section>
              <section className="panel card">
                <h2>Join a workspace</h2>
                <label>
                  Owner public key
                  <input value={owner} onChange={(e) => pin(e.target.value.trim())} />
                </label>
                <button
                  type="button"
                  className="border"
                  disabled={owner.length !== 64}
                  onClick={() => act('join', { owner })}
                >
                  Choose shared folder and join
                </button>
              </section>
            </div>
            {keyBox}
          </>
        )
      ) : !pool ? (
        <>
          <section className="panel card">
            <div className="pool-head">
              {headMeta}
              <div className="pool-head-actions">
                <button type="button" className="border" onClick={() => act('sync')}>
                  <RefreshCw />
                  Sync workspace
                </button>
                <button type="button" className="primary" onClick={() => navigate('Team Pool')}>
                  Open Team Pool <ArrowUpRight aria-hidden />
                </button>
              </div>
            </div>

            {host && (
              <details>
                <summary>
                  Organization keys · OpenAI {info?.openai ? 'configured' : 'missing'} · Anthropic{' '}
                  {info?.anthropic ? 'configured' : 'missing'}
                </summary>
                <p>
                  Use dedicated organization API keys with provider spending limits. Keys stay encrypted on
                  this Windows profile. Blank fields keep existing keys.
                </p>
                <div className="pair">
                  <label>
                    OpenAI API key
                    <input
                      type="password"
                      autoComplete="off"
                      value={openai}
                      onChange={(e) => keyA(e.target.value)}
                    />
                  </label>
                  <label>
                    Anthropic API key
                    <input
                      type="password"
                      autoComplete="off"
                      value={anthropic}
                      onChange={(e) => keyB(e.target.value)}
                    />
                  </label>
                </div>
                <div className="line">
                  <button
                    type="button"
                    className="danger"
                    onClick={() => act('credentials', { clear: true })}
                  >
                    Clear local keys
                  </button>
                  <button
                    type="button"
                    className="border"
                    disabled={!openai && !anthropic}
                    onClick={() => act('credentials', { openai, anthropic })}
                  >
                    Save on this PC
                  </button>
                </div>
              </details>
            )}

            <label>
              Shared project context
              <textarea
                readOnly={!isManager}
                value={context}
                onChange={(e) => write(e.target.value)}
                placeholder="Project goals, engineering decisions and constraints. Leave out secrets."
              />
            </label>
            {isManager && (
              <div className="line">
                <label>
                  Daily organization calls
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={cap}
                    onChange={(e) => budget(clampInt(e.target.value, 0, 1000))}
                  />
                </label>
                <button type="button" className="border" onClick={() => act('policy', { cap, context })}>
                  Save policy & context
                </button>
              </div>
            )}
          </section>

          <section className="panel card section">
            <div className="pool-section-head">
              <h2>
                <Users /> Members & borrowing limits
              </h2>
              <small>
                {t.members.length} member{t.members.length === 1 ? '' : 's'}
              </small>
            </div>
            <div className="pool-members">
              {t.members.map((m) => (
                <div className="pool-member" key={m.key}>
                  <div className="pool-member-main">
                    <div className="pool-member-title">
                      <b>{m.name}</b>
                      {m.key === t.owner && <span className="pill">Owner</span>}
                      {m.manager && m.key !== t.owner && <span className="pill">Manager</span>}
                      {!m.cap && (
                        <span className="pill" data-avail="muted">
                          Disabled
                        </span>
                      )}
                      <code title={m.key}>{m.key.slice(0, 12)}…</code>
                    </div>
                    <small>
                      {m.used}/{m.cap} org calls · borrow limit {m.borrowLimit ?? 0}/day
                      {current && m.borrowed ? ` (${m.borrowed} borrowed today)` : ''}
                      {m.lend ? ` · lending ${m.lend}/day` : ''}
                    </small>
                  </div>
                  {host && (
                    <div className="pool-member-side">
                      <button
                        type="button"
                        className="border"
                        aria-label={'Edit ' + m.name}
                        onClick={() => edit({ ...m, manager: !!m.manager })}
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {host && (
              <>
                <div className="pair">
                  <label>
                    Member name
                    <input value={member.name} onChange={(e) => edit({ ...member, name: e.target.value })} />
                  </label>
                  <label>
                    Daily calls · 0 disables membership
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={member.cap}
                      onChange={(e) => edit({ ...member, cap: clampInt(e.target.value, 0, 1000) })}
                    />
                  </label>
                </div>
                <label>
                  Extra shared calls allowed per day
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={member.borrowLimit ?? 0}
                    onChange={(e) => edit({ ...member, borrowLimit: clampInt(e.target.value, 0, 1000) })}
                  />
                </label>
                <label>
                  Member public key
                  <input
                    value={member.key}
                    onChange={(e) => edit({ ...member, key: e.target.value.trim() })}
                  />
                </label>
                <label className="pool-check">
                  <input
                    type="checkbox"
                    checked={Boolean(member.manager || member.key === t.owner)}
                    disabled={member.key === t.owner}
                    onChange={(e) => edit({ ...member, manager: e.target.checked })}
                  />
                  <span>Manager (can update policy & approve organization assessments)</span>
                </label>
                <div className="row wrap">
                  <button type="button" className="border" onClick={() => act('member', member)}>
                    Save member
                  </button>
                  {(member.key || member.name) && (
                    <button type="button" onClick={() => edit(EMPTY_MEMBER)}>
                      Cancel edit
                    </button>
                  )}
                </div>
              </>
            )}
          </section>

          <section className="card panel section">
            <h2>
              <ShieldCheck /> Routing policy for organization calls
            </h2>
            <p>
              Applies to organization API calls only (Auto tasks try team compute and volunteer workers
              first).
            </p>
            <p>
              GPT-6.3 Astra Low evaluates every organization assessment. Only tasks scoring at least 4/5 with
              three or more work units qualify. The owner must approve each premium call.
            </p>
            {['coding', 'visual'].map((c, i) => {
              const r = t.records[c]
              return (
                <p key={c}>
                  <b>{i ? 'Visual · Astra Max' : 'Coding · Opus 5.5'}</b> — {r?.wins || 0} wins in{' '}
                  {r?.total || 0} comparisons
                </p>
              )
            })}
            <p>
              Arena snapshots · Dec 12 coding and Dec 13 frontend, 2026. Astra Max ranked ahead of Opus Max in
              both. Opus is a coding challenger, not an assumed winner. A challenger becomes preferred after
              winning at least two thirds of three or more comparisons.
            </p>
          </section>

          {keyBox}
        </>
      ) : (
        <>
          <section className="panel card">
            <div className="pool-head">
              {headMeta}
              <div className="pool-head-actions">
                {host && (
                  <button
                    type="button"
                    className="border"
                    onClick={() => act('pauseAll', { paused: !t.paused })}
                  >
                    {t.paused ? <Play /> : <Pause />}
                    {t.paused ? 'Resume team pool' : 'Pause team pool'}
                  </button>
                )}
                <button type="button" className="border" onClick={() => act('sync')}>
                  <RefreshCw />
                  Sync workspace
                </button>
                <button type="button" className="border" onClick={() => navigate('Team workspace')}>
                  Team workspace <ArrowUpRight aria-hidden />
                </button>
              </div>
            </div>

            <label className="pool-check">
              <input
                type="checkbox"
                checked={!!info?.autoSync}
                onChange={(e) => act('autoSync', { enabled: e.target.checked })}
              />
              Sync every 30 seconds while this project is selected. Runs approved calls and opted-in local
              models.
            </label>
            <div className="pool-stats" aria-label="Team Pool summary">
              <div className="pool-stat">
                <span className="pool-stat-label">Remaining daily org calls</span>
                <b className="pool-stat-value">
                  {orgRemaining} / {t.cap}
                </b>
                <div className="track" aria-hidden>
                  <i className={orgPct <= 20 ? 'low' : ''} style={{ width: orgPct + '%' }} />
                </div>
              </div>
              <div className="pool-stat">
                <span className="pool-stat-label">Your org calls left</span>
                <b className="pool-stat-value">{me ? `${myRemaining} / ${me.cap}` : 'Not added'}</b>
                <small>{me ? `${current ? me.used : 0} used today` : 'Share key with owner'}</small>
              </div>
              <div className="pool-stat">
                <span className="pool-stat-label">Workers available now</span>
                <b className="pool-stat-value">
                  {availableWorkers.length} / {offeredWorkers.length}
                </b>
                <small>
                  {totalFreeSlots} of {totalSlots} slots open · {pad2(utcHour)}:
                  {pad2(new Date(now).getUTCMinutes())} UTC
                </small>
              </div>
              <div className="pool-stat">
                <span className="pool-stat-label">Task progress</span>
                <b className="pool-stat-value">
                  {completeJobs} / {t.jobs.length} done
                </b>
                <small>
                  {activePoolJobs} active · {queuedJobs} queued
                </small>
              </div>
            </div>

            <details className="pool-how">
              <summary>How Team Pool works</summary>
              <PoolPillars />
            </details>
          </section>

          <section className="panel card pool-lend-card">
            <div className="pool-section-head">
              <h2>Shared organization calls · {Math.min(orgRemaining, shared)} available</h2>
              {me ? (
                <span className="pill" data-avail={me.lend ? 'ok' : 'muted'}>
                  {me.lend ? `Lending ${me.lend}/day` : 'Not lending'}
                </span>
              ) : (
                <span className="pill" data-avail="muted">
                  Not added
                </span>
              )}
            </div>
            <p>
              Lend up to your daily allocation. Unused calls can be withdrawn by setting this to zero. The
              workspace limit still applies.
            </p>
            {me ? (
              <>
                <div className="line">
                  <label>
                    Calls to lend per day
                    <input
                      type="number"
                      min={0}
                      max={me.cap}
                      value={lend ?? me.lend ?? 0}
                      onChange={(e) => setLend(clampInt(e.target.value, 0, me.cap))}
                    />
                  </label>
                  <button
                    type="button"
                    className="border"
                    disabled={!me.cap || info?.pendingPool}
                    onClick={() => act('lend', { lend: lend ?? me.lend ?? 0 })}
                  >
                    Save lending limit
                  </button>
                </div>
                <small>
                  Today · {current ? (me.lent ?? 0) : 0} lent · {current ? (me.borrowed ?? 0) : 0} of{' '}
                  {me.borrowLimit ?? 0} borrowed. Eligible requests borrow automatically after your allocation
                  runs out.
                </small>
              </>
            ) : (
              <p className="pool-note">
                Ask the owner in Team workspace to add your public key before lending or borrowing
                organization calls.
              </p>
            )}
          </section>

          <div className="pair section">
            <section className="panel card pool-stretch">
              <div className="pool-section-head">
                <h2>Submit a task</h2>
                <span className="pill">{selectedRoute.label}</span>
              </div>
              <div className="pool-routes" role="radiogroup" aria-label="Task route">
                {ROUTES.map((r) => (
                  <button
                    type="button"
                    key={r.id}
                    role="radio"
                    aria-checked={route === r.id}
                    onClick={() => setRoute(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <small className="pool-route-note">{selectedRoute.hint}</small>
              <label className="pool-check">
                <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
                Queue each line separately (up to 8 independent tasks)
              </label>
              <textarea
                placeholder="Describe the engineering problem. Auto uses team compute, then volunteers, then org calls with approval."
                value={goal}
                onChange={(e) => type(e.target.value)}
              />
              <div className="pool-footer">
                <small>
                  {!me
                    ? 'Ask the owner to add your key to submit.'
                    : route === 'api' && !me.cap
                      ? 'Your daily organization call cap is 0.'
                      : 'One pending submission per person. Sync to see results.'}
                </small>
                <div className="row wrap">
                  <button
                    type="button"
                    className="border"
                    disabled={!goal.trim()}
                    onClick={() => usePlan(goal)}
                  >
                    Open local draft <ArrowUpRight />
                  </button>
                  <button
                    type="button"
                    className="submit"
                    disabled={!goal.trim() || !me?.cap || t.paused}
                    onClick={() => act('submit', { goal, route, split })}
                  >
                    Sign and send to owner
                  </button>
                </div>
              </div>
            </section>

            <section className="panel card pool-stretch">
              <div className="pool-section-head">
                <h2>Your worker offer</h2>
                <span className="pill" data-avail={localOffer ? myOfferStatus.tone : 'muted'}>
                  {localOffer
                    ? `${localOffer.volunteer ? 'Volunteer' : 'Compute'} · ${myOfferStatus.label}`
                    : 'Not shared'}
                </span>
              </div>
              <p className="pool-note">
                Personal subscriptions stay private. Offers stay on your PC until you save them and the owner
                syncs.
              </p>
              <div className="pool-routes" role="radiogroup" aria-label="Worker mode">
                <button
                  type="button"
                  role="radio"
                  aria-checked={offerForm.volunteer}
                  onClick={() => {
                    setOfferForm({ ...offerForm, volunteer: true })
                    setOfferDirty(true)
                  }}
                >
                  Volunteer
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!offerForm.volunteer}
                  onClick={() => {
                    setOfferForm({ ...offerForm, volunteer: false })
                    setOfferDirty(true)
                  }}
                >
                  Compute
                </button>
              </div>
              <small className="pool-route-note">
                {offerForm.volunteer
                  ? 'Volunteer mode asks you to accept offers locally and return a patch or text answer.'
                  : 'Compute mode runs offered tasks automatically when you sync during your UTC window.'}
              </small>
              <div className="pool-offer-grid">
                <label className="pool-offer-model">
                  Installed Ollama model
                  <input
                    value={offerForm.model}
                    disabled={offerForm.volunteer}
                    placeholder={offerForm.volunteer ? 'Volunteer uses own tools' : 'Local model name'}
                    onChange={(e) => {
                      setOfferForm({ ...offerForm, model: e.target.value })
                      setOfferDirty(true)
                    }}
                  />
                </label>
                <label>
                  Daily limit (0 = off)
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={offerForm.limit}
                    onChange={(e) => {
                      setOfferForm({ ...offerForm, limit: clampInt(e.target.value, 0, 1000) })
                      setOfferDirty(true)
                    }}
                  />
                </label>
                <label>
                  Assignment slots
                  <input
                    type="number"
                    min={1}
                    max={4}
                    value={offerForm.slots}
                    onChange={(e) => {
                      setOfferForm({ ...offerForm, slots: clampInt(e.target.value, 1, 4) })
                      setOfferDirty(true)
                    }}
                  />
                </label>
                <label>
                  Start hour (UTC 0–23)
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={offerForm.start}
                    onChange={(e) => {
                      setOfferForm({ ...offerForm, start: clampInt(e.target.value, 0, 23) })
                      setOfferDirty(true)
                    }}
                  />
                </label>
                <label>
                  End hour (UTC 0–23)
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={offerForm.end}
                    onChange={(e) => {
                      setOfferForm({ ...offerForm, end: clampInt(e.target.value, 0, 23) })
                      setOfferDirty(true)
                    }}
                  />
                </label>
              </div>
              <div className="pool-footer">
                <small>
                  Window: {formatUtcWindow(offerForm.start, offerForm.end)} · Equal hours mean all day
                </small>
                <div className="row wrap">
                  <button
                    type="button"
                    className="border"
                    disabled={!canQuickPause}
                    onClick={() => act('poolPause')}
                  >
                    <Pause />
                    Quick pause
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={!!info?.pendingPool || (!offerForm.volunteer && !offerForm.model.trim())}
                    onClick={() =>
                      act('offer', {
                        offer: {
                          volunteer: offerForm.volunteer,
                          model: offerForm.volunteer ? '' : offerForm.model.trim(),
                          limit: offerForm.limit,
                          slots: offerForm.slots,
                          start: offerForm.start,
                          end: offerForm.end,
                        },
                      })
                    }
                  >
                    Save worker offer
                  </button>
                </div>
              </div>
            </section>
          </div>

          <section className="panel card section">
            <div className="pool-section-head">
              <h2>
                <ListChecks /> Task queue ({t.jobs.length})
              </h2>
              {t.jobs.length > 0 && (
                <div className="pool-filters" role="group" aria-label="Filter tasks">
                  {(
                    [
                      ['all', 'All'],
                      ['action', 'Needs action'],
                      ['active', 'In progress'],
                      ['done', 'Finished'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      type="button"
                      key={id}
                      aria-pressed={jobFilter === id}
                      onClick={() => setJobFilter(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {visibleJobs.length === 0 && (
              <p>
                {t.jobs.length === 0
                  ? 'No tasks in the pool yet. Submit a task above or sync to load team requests.'
                  : 'No tasks match this filter.'}
              </p>
            )}
          </section>

          {visibleJobs.map((j) => {
            const assignedWorker = j.worker ? t.members.find((m) => m.key === j.worker) : undefined
            const isMine = Boolean(j.worker && j.worker === myKey)
            const volunteerOffer = isVolunteerOffer(j, assignedWorker, localOffer, isMine)
            const prog = jobProgress(j.stage, j.route)
            const parsedPatch = j.patch && j.patch.trim() ? diffLines(j.patch) : undefined
            const draftAnswer = answers[j.id] ?? ''

            return (
              <section key={j.id} className="panel card section">
                <div className="pool-job-head">
                  <div>
                    <div className="pool-job-who">
                      <b>{memberName(j.author)}</b>
                      <span className="pill">{routeLabel(j.route, j.stage)}</span>
                      {j.worker && (
                        <span className="pill">
                          {memberName(j.worker)}
                          {isMine ? ' (you)' : ''}
                        </span>
                      )}
                    </div>
                    <div className="pool-job-meta">
                      {j.created > 0 && <small>{stamp(j.created)}</small>}
                      {j.base && (
                        <small title={j.base}>
                          · Base <code>{j.base.slice(0, 12)}</code>
                        </small>
                      )}
                    </div>
                  </div>
                  <span key={j.stage} className="pill" data-status={j.stage}>
                    {j.stage === 'Failed' ? <TriangleAlert aria-hidden /> : <i />}
                    {j.stage}
                  </span>
                </div>

                <div className="pool-progress">
                  <div className="pool-progress-head">
                    <span>{prog.label}</span>
                    <span>{prog.pct}%</span>
                  </div>
                  <div className="track" aria-hidden>
                    <i className={prog.low ? 'low' : ''} style={{ width: prog.pct + '%' }} />
                  </div>
                </div>

                <p className="pool-goal">{j.goal}</p>

                <details>
                  <summary>Context for this request</summary>
                  <p>{j.context || 'No context'}</p>
                </details>

                {j.stage === 'Queued' && (
                  <small>Queued in pool. Owner sync schedules an offer to an available worker.</small>
                )}
                {j.stage === 'Offered' && (
                  <small>
                    {volunteerOffer
                      ? isMine
                        ? 'Offered to you as a volunteer. Accept to work locally or release back to the pool.'
                        : `Offered to ${memberName(j.worker || '')} (volunteer). Waiting for acceptance.`
                      : isMine
                        ? 'Offered to your compute worker. It runs automatically on your next sync, or you can release it.'
                        : `Offered to ${memberName(j.worker || '')} (compute). Runs on worker sync.`}
                  </small>
                )}

                {j.category && (
                  <p>
                    {j.category} · complexity {j.complexity}/5 · {j.size} work units · {j.tokens} tokens
                    <br />
                    {j.reason}
                  </p>
                )}
                {j.error && <p className="pool-err">{j.error}</p>}

                {j.stage === 'Premium review' && (
                  <p>
                    Challenger · {j.candidate}.{' '}
                    {j.category &&
                    t.records[j.category]?.total >= 3 &&
                    t.records[j.category].wins / t.records[j.category].total >= 2 / 3
                      ? 'Preferred by this team.'
                      : 'Compare both answers before choosing.'}
                  </p>
                )}

                {j.answer && (
                  <details>
                    <summary>
                      {j.chosen
                        ? `${j.chosen} response`
                        : j.worker
                          ? `${memberName(j.worker)} response`
                          : 'Astra Low response'}
                    </summary>
                    <pre>{j.answer}</pre>
                  </details>
                )}

                {parsedPatch && (
                  <details className="pool-diff-box" open={j.stage === 'Complete'}>
                    <summary>
                      Patch diff · {parsedPatch.total} line{parsedPatch.total === 1 ? '' : 's'}
                      {j.base ? ` · base ${j.base.slice(0, 8)}` : ''}
                    </summary>
                    <div className="pool-diff-head">
                      <small>
                        {parsedPatch.truncated
                          ? `Showing first 2,000 of ${parsedPatch.total} lines. Copy or review in worktree for full diff.`
                          : 'Inspect changes before reviewing in a separate worktree.'}
                      </small>
                      <CopyButton text={j.patch!} ariaLabel="Copy patch diff" caption="Copy patch" />
                    </div>
                    <div className="pool-diff" role="region" aria-label="Patch diff">
                      {parsedPatch.lines.map((line, idx) => (
                        <div key={idx} className="pool-diff-line" data-kind={line.kind}>
                          {line.text || ' '}
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {j.options && (
                  <div className="pair">
                    {j.options.map((v, i) => (
                      <div key={i}>
                        <pre>{v}</pre>
                        {host && (
                          <button
                            type="button"
                            className="border"
                            onClick={() => act('vote', { id: j.id, pick: i })}
                          >
                            Choose answer {i + 1}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {j.stage === 'Accepted' && isMine && volunteerOffer && (
                  <div className="pool-workbox">
                    <div className="pool-workbox-head">
                      <b>Volunteer workspace</b>
                      <small>Open locally, export tracked uncommitted changes, or write an answer.</small>
                    </div>
                    <div className="row wrap">
                      <button
                        type="button"
                        className="border"
                        onClick={() =>
                          usePlan(j.goal + (j.context ? '\n\nShared team context:\n' + j.context : ''))
                        }
                      >
                        Open draft <ArrowUpRight />
                      </button>
                      <button type="button" className="border" onClick={() => act('patch', { id: j.id })}>
                        <GitBranch />
                        Export tracked patch
                      </button>
                      <button type="button" className="border" onClick={() => act('release', { id: j.id })}>
                        Release task
                      </button>
                    </div>
                    <label>
                      Text answer
                      <textarea
                        placeholder="Write your findings or proposed plan for the team..."
                        value={draftAnswer}
                        onChange={(e) => setAnswers((prev) => ({ ...prev, [j.id]: e.target.value }))}
                      />
                    </label>
                    <div className="pool-footer">
                      <small>
                        Export patch reads tracked uncommitted repo changes after desktop confirmation.
                      </small>
                      <button
                        type="button"
                        className="primary"
                        disabled={!draftAnswer.trim()}
                        onClick={() => act('answer', { id: j.id, answer: draftAnswer })}
                      >
                        Send answer
                      </button>
                    </div>
                  </div>
                )}

                <div className="row wrap">
                  {j.stage === 'Offered' && isMine && volunteerOffer && (
                    <button type="button" className="primary" onClick={() => act('accept', { id: j.id })}>
                      Accept task
                    </button>
                  )}
                  {(j.stage === 'Offered' || (j.stage === 'Accepted' && !volunteerOffer)) && isMine && (
                    <button type="button" className="border" onClick={() => act('release', { id: j.id })}>
                      Release task
                    </button>
                  )}
                  {host && j.stage === 'Submitted' && (
                    <button type="button" className="primary" onClick={() => act('assess', { id: j.id })}>
                      Assess with Astra Low
                    </button>
                  )}
                  {!host && isManager && j.stage === 'Submitted' && (
                    <button type="button" className="primary" onClick={() => act('approve', { id: j.id })}>
                      Approve org assessment
                    </button>
                  )}
                  {host && j.stage === 'Premium review' && (
                    <>
                      <button type="button" className="primary" onClick={() => act('premium', { id: j.id })}>
                        Approve premium call
                      </button>
                      <button type="button" className="border" onClick={() => act('baseline', { id: j.id })}>
                        Keep Astra Low
                      </button>
                    </>
                  )}
                  {j.stage === 'Complete' && parsedPatch && (
                    <button type="button" className="primary" onClick={() => act('review', { id: j.id })}>
                      <GitBranch />
                      Review in worktree
                    </button>
                  )}
                  {j.stage === 'Complete' && j.answer && (
                    <button
                      type="button"
                      className="border"
                      onClick={() => usePlan(j.goal + '\n\nProposed plan for human review:\n' + j.answer)}
                    >
                      Open as local draft <ArrowUpRight />
                    </button>
                  )}
                  {host &&
                    (['Complete', 'Declined', 'Failed'].includes(j.stage) ? (
                      <button type="button" onClick={() => act('archive', { id: j.id })}>
                        Archive
                      </button>
                    ) : (
                      <button type="button" onClick={() => act('decline', { id: j.id })}>
                        Decline
                      </button>
                    ))}
                </div>
              </section>
            )
          })}

          <div className="pair section">
            <section className="panel card">
              <div className="pool-section-head">
                <h2>
                  <Users /> Members & worker availability
                </h2>
                <small>
                  {availableWorkers.length} worker{availableWorkers.length === 1 ? '' : 's'} ready ·{' '}
                  {totalFreeSlots}/{totalSlots} open slots
                </small>
              </div>
              <div className="pool-members">
                {workerRows.map(({ member: m, activeSlots, status }) => (
                  <div className="pool-member" key={m.key}>
                    <div className="pool-member-main">
                      <div className="pool-member-title">
                        <b>{m.name}</b>
                        {m.key === t.owner && <span className="pill">Owner</span>}
                        {m.manager && m.key !== t.owner && <span className="pill">Manager</span>}
                        <code title={m.key}>{m.key.slice(0, 12)}…</code>
                      </div>
                      <small>
                        {m.offer
                          ? `${m.offer.volunteer ? 'Volunteer' : 'Compute'} · ${m.offer.model || 'Default model'} · ${activeSlots}/${m.offer.slots} slots · limit ${m.offer.limit}/day · ${formatUtcWindow(m.offer.start, m.offer.end)}`
                          : 'No worker offer shared'}
                        {m.contributed != null ? ` · ${m.contributed} contributed` : ''}
                      </small>
                    </div>
                    <div className="pool-member-side">
                      <span className="pill" data-avail={status.tone}>
                        {status.label}
                      </span>
                      <small>
                        {m.used}/{m.cap} org calls
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="card panel">
              <h2>
                <Activity /> Activity ledger
              </h2>
              {events.length > 0 ? (
                <ol className="pool-ledger" aria-label="Team Pool activity ledger">
                  {events.map((ev, i) => (
                    <li key={`${ev.at}-${i}`} className="pool-ledger-row">
                      <time dateTime={new Date(ev.at).toISOString()}>{stamp(ev.at)}</time>
                      <span>{ev.text}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p>
                  No pool activity recorded yet. Sync the workspace to record tasks, offers, and completions.
                </p>
              )}
            </section>
          </div>
        </>
      )}
    </fieldset>
  )
}
