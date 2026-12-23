import { BusinessPanel } from './business-ui'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  Activity,
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock,
  Copy,
  FolderOpen,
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
import { poolLoad } from './pool-capacity'
import { teamBusy } from './labels'
import './pool.css'
import { useAfter } from './motion'

type Route = NonNullable<Job['route']>
type TeamJob = Job & { target?: string }
type Info = {
  invitation?: { code: string; email: string }
  autoSync?: boolean
  lastSync?: number
  team?: Team
  key: string
  openai: boolean
  anthropic: boolean
  offer?: Offer
  pendingPool?: boolean
  message?: string
}
type Availability = {
  label: string
  tone: 'ok' | 'warn' | 'busy' | 'muted'
  available: boolean
}

const DEFAULT_OFFER: Offer = { volunteer: true, model: '', limit: 5, slots: 1, start: 0, end: 0 }
const EMPTY_MEMBER: Member = { key: '', name: '', cap: 3, used: 0, borrowLimit: 0, manager: false }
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
    hint: 'Queues for any volunteer worker or a specific targeted teammate to accept locally.',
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
const syncStamp = (at?: number) => (typeof at === 'number' && at > 0 ? stamp(at) : 'Not synced yet')
const isHexKey = (s: string) => /^[0-9a-f]{64}$/.test(s)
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
const jumpTo = (id: string) => {
  const el = document.getElementById(id)
  if (!el) return
  const smooth = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: no-preference)').matches
  el.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' })
  el.focus({ preventScroll: true })
}

function workerAvailability(
  offer: Offer | undefined,
  teamPaused: boolean | undefined,
  busySlots: number,
  utcHour: number,
  memberCap = 1,
  contributedToday = 0,
): Availability {
  if (!memberCap) return { label: 'Membership off', tone: 'muted', available: false }
  if (!offer || (!offer.volunteer && !offer.model)) return { label: 'No offer', tone: 'muted', available: false }
  if (teamPaused) return { label: 'Team paused', tone: 'warn', available: false }
  if (offer.limit <= 0 || offer.slots <= 0) return { label: 'Paused', tone: 'warn', available: false }
  if (contributedToday >= offer.limit) return { label: 'Daily limit', tone: 'warn', available: false }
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

function syncGuidance(
  j: TeamJob,
  isMine: boolean,
  volunteerOffer: boolean,
  host: boolean,
  isManager: boolean,
  name: (key: string) => string,
  pendingAccept: boolean,
) {
  if (j.stage === 'Queued') {
    if (j.target) {
      const targetWho = name(j.target)
      return host
        ? `Targeted to ${targetWho}. Sync workspace when their volunteer offer is available.`
        : `Targeted to ${targetWho}. Owner sync offers it once their volunteer slot is open.`
    }
    return host
      ? 'Queued locally. Sync workspace to schedule an offer to an available worker.'
      : 'Queued in pool. Waiting for owner sync to schedule an offer.'
  }
  if (j.stage === 'Offered') {
    if (pendingAccept && isMine)
      return 'Acceptance signed. Next: owner clicks Sync workspace, then you click Sync workspace to unlock patch export & answer.'
    if (volunteerOffer)
      return isMine
        ? host
          ? 'Offered to you as a volunteer. Accept to work locally or release back to the pool.'
          : 'Offered to you as a volunteer. Accept to open a draft; owner sync then your sync unlocks patch export & answer.'
        : `Offered to ${name(j.worker || '')} (volunteer). Waiting for their acceptance and sync.`
    return isMine
      ? 'Offered to your compute worker. Runs automatically on your next sync during your UTC window, or release it.'
      : `Offered to ${name(j.worker || '')} (compute). Waiting for worker sync.`
  }
  if (j.stage === 'Accepted')
    return isMine
      ? 'Accepted by you. Open a local draft, export tracked uncommitted changes, or send a text answer.'
      : `Accepted by ${name(j.worker || '')}. Waiting for them to send a result and sync.`
  if (j.stage === 'Submitted')
    return host
      ? 'Needs assessment. Authorize Astra Low below, or wait for a manager to approve.'
      : isManager
        ? 'Needs manager approval. Approve here, then owner sync runs the organization call.'
        : 'Waiting for owner or manager approval before owner sync runs this call.'
  if (j.stage === 'Approved')
    return host
      ? 'Approved. Click Sync workspace to run the organization assessment.'
      : 'Approved by manager. Waiting for owner sync to run the organization call.'
  if (j.stage === 'Premium review')
    return host
      ? 'Eligible for premium comparison. Approve premium call or keep Astra Low.'
      : 'Waiting for owner decision on premium comparison.'
  if (j.stage === 'Compare')
    return host ? 'Pick answer 1 or 2 below to finish.' : 'Waiting for owner to choose the winning answer.'
  return ''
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
      aria-label={caption ? undefined : copied ? 'Copied' : ariaLabel}
      title={caption ? undefined : ariaLabel}
      onClick={() =>
        navigator.clipboard
          .writeText(text)
          .then(() => mark(true))
          .catch(() => {}) // the window lost focus; the text simply isn't marked as copied
      }
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {caption && (copied ? 'Copied' : caption)}
    </button>
  )
}

function RadioGroup<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly { id: T; label: string }[]
  onChange: (next: T) => void
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % options.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (index - 1 + options.length) % options.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = options.length - 1
    if (next < 0) return
    e.preventDefault()
    onChange(options[next].id)
    const buttons = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    buttons?.[next]?.focus()
  }
  return (
    <div className="pool-routes" role="radiogroup" aria-label={label}>
      {options.map((opt, index) => {
        const checked = value === opt.id
        return (
          <button
            type="button"
            key={opt.id}
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(opt.id)}
            onKeyDown={(e) => onKeyDown(e, index)}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

function SectionJumps({ items }: { items: { id: string; label: string; count?: number }[] }) {
  return (
    <nav className="pool-jumps" aria-label="Workspace sections">
      {items.map((item) => (
        <button key={item.id} type="button" onClick={() => jumpTo(item.id)}>
          <span>{item.label}</span>
          {item.count !== undefined && <span className="pool-jump-count">{item.count}</span>}
        </button>
      ))}
    </nav>
  )
}

function PoolPillars() {
  return (
    <div className="pool-pillars">
      <div className="pool-pillar">
        <strong>
          <ListChecks /> Auto-routed & targeted tasks
        </strong>
        <small>
          Tasks default to review by the owner or a manager. Choose Auto to try compute and volunteers first,
          or choose Volunteer to assign a teammate directly.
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
          approved calls. Opt-in 30s auto-sync pauses automatically offline.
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
          <h2>Team workspace overview</h2>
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

function SetupSteps() {
  return (
    <section className="panel card section">
      <h2>
        <FolderOpen /> Guided folder & invitation setup
      </h2>
      <p>
        Medusa syncs through a private shared folder instead of a cloud server. Every file in it is encrypted
        for the owner and active members, so the folder's host can't read tasks, notes or patches.
      </p>
      <ol className="pool-steps">
        <li>
          <span className="pool-step-num" aria-hidden>
            1
          </span>
          <div>
            <b>Create one dedicated synced folder outside every Git repo</b>
            <small>
              Use an empty folder in OneDrive, Google Drive, Dropbox, Syncthing or a private share restricted
              to teammates. Medusa blocks choosing your Git repository folder.
            </small>
          </div>
        </li>
        <li>
          <span className="pool-step-num" aria-hidden>
            2
          </span>
          <div>
            <b>Copy and exchange public project keys over a trusted channel</b>
            <small>
              Hosts copy their key after creating, add teammates with a positive daily call cap, and share the
              owner key back. Teammates copy their key below so the owner can add them.
            </small>
          </div>
        </li>
        <li>
          <span className="pool-step-num" aria-hidden>
            3
          </span>
          <div>
            <b>Join the synced copy and sync to load assignments</b>
            <small>
              Teammates paste the owner key in Join a workspace, pick their local synced folder, then open Team
              workspace and click Sync workspace.
            </small>
          </div>
        </li>
      </ol>
    </section>
  )
}

function JobBody({
  j,
  t,
  myKey,
  host,
  isManager,
  info,
  localOffer,
  pendingAccept,
  draftAnswer,
  memberName,
  usePlan,
  act,
  onDraftChange,
  variant = 'card',
}: {
  j: TeamJob
  t: Team
  myKey: string
  host: boolean
  isManager: boolean
  info: Info
  localOffer?: Offer
  pendingAccept: boolean
  draftAnswer: string
  memberName: (key: string) => string
  // `own` is true only for words you typed yourself; anything else came from a teammate or the team's AI.
  usePlan: (goal: string, own?: boolean) => void
  act: (op: string, data?: object) => Promise<void>
  onDraftChange: (value: string) => void
  variant?: 'card' | 'assigned'
}) {
  const assignedWorker = j.worker ? t.members.find((m) => m.key === j.worker) : undefined
  const isMine = Boolean(j.worker && j.worker === myKey)
  const volunteerOffer = isVolunteerOffer(j, assignedWorker, localOffer, isMine)
  const prog = jobProgress(j.stage, j.route)
  const parsedPatch = j.patch && j.patch.trim() ? diffLines(j.patch) : undefined
  const guidance = syncGuidance(j, isMine, volunteerOffer, host, isManager, memberName, pendingAccept)
  const acceptDisabled = !host && !!info.pendingPool
  const needsOpenAi =
    ((j.stage === 'Submitted' && host) || (j.stage === 'Premium review' && host && j.category !== 'coding')) &&
    !info.openai
  const needsAnthropic = j.stage === 'Premium review' && host && j.category === 'coding' && !info.anthropic

  return (
    <>
      <div className="pool-job-head">
        <div>
          <div className="pool-job-who">
            <b>{memberName(j.author)}</b>
            <span className="pill">{routeLabel(j.route, j.stage)}</span>
            {j.target && (
              <span className="pill">
                Target · {memberName(j.target)}
                {j.target === myKey ? ' (you)' : ''}
              </span>
            )}
            {j.worker && (
              <span className="pill">
                {memberName(j.worker)}
                {isMine ? ' (you)' : ''}
              </span>
            )}
            {pendingAccept && <span className="pill">Acceptance pending sync</span>}
          </div>
          <div className="pool-job-meta">
            {j.created > 0 && <small>{stamp(j.created)}</small>}
            {j.base && (
              <small title={j.base}>
                · Base <code>{j.base.slice(0, 12)}</code>
              </small>
            )}
            {j.stage === 'Offered' && j.offeredAt && <small>· Expires {stamp(j.offeredAt + 3600000)}</small>}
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

      {guidance && <small className="pool-sync-hint">{guidance}</small>}

      {j.category && (
        <p>
          {j.category} · complexity {j.complexity}/5 · {j.size} work units · {j.tokens} tokens ·{' '}
          {j.candidate && Number(j.complexity) >= 4 && Number(j.size) >= 3
            ? 'Premium eligible'
            : 'Below premium threshold'}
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

      {(needsOpenAi || needsAnthropic) && (
        <small className="pool-inline-hint">
          {needsAnthropic
            ? 'Anthropic organization key missing on this PC. Add one in Team settings before running coding premium review.'
            : 'OpenAI organization key missing on this PC. Add one in Team settings before calling Astra.'}
        </small>
      )}

      {j.budgetCents !== undefined && (
        <small>Company budget reserved · ${(j.budgetCents / 100).toFixed(2)} at internal rates</small>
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
            <CopyButton text={j.patch!} caption="Copy patch" />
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

      {j.stage === 'Offered' && isMine && pendingAccept && (
        <div className="pool-workbox">
          <div className="pool-workbox-head">
            <b>Draft preview ready</b>
            <small>Owner sync + your sync will unlock Export tracked patch and Send answer.</small>
          </div>
          <div className="row wrap">
            <button
              type="button"
              className="border"
              onClick={() => usePlan(j.goal + (j.context ? '\n\nShared team context:\n' + j.context : ''))}
            >
              Open draft <ArrowUpRight aria-hidden />
            </button>
          </div>
        </div>
      )}

      {j.stage === 'Accepted' && isMine && volunteerOffer && (
        <div className="pool-workbox">
          <div className="pool-workbox-head">
            <b>Volunteer workspace</b>
            <small>Open locally, export tracked uncommitted changes, or write an answer.</small>
          </div>
          {!host && !!info.pendingPool && (
            <small className="pool-inline-hint">
              Waiting on owner sync + your sync to confirm your previous signed action before sending a patch
              or answer.
            </small>
          )}
          <div className="row wrap">
            <button
              type="button"
              className="border"
              onClick={() => usePlan(j.goal + (j.context ? '\n\nShared team context:\n' + j.context : ''))}
            >
              Open draft <ArrowUpRight aria-hidden />
            </button>
            <button
              type="button"
              className="border"
              disabled={!host && !!info.pendingPool}
              onClick={() => act('patch', { id: j.id })}
            >
              <GitBranch aria-hidden />
              Export tracked patch
            </button>
            <button
              type="button"
              className="border"
              disabled={!host && !!info.pendingPool}
              onClick={() => act('release', { id: j.id })}
            >
              Release task
            </button>
          </div>
          <label>
            Text answer
            <textarea
              placeholder="Write your findings or proposed plan for the team..."
              value={draftAnswer}
              onChange={(e) => onDraftChange(e.target.value)}
            />
          </label>
          <div className="pool-footer">
            <small>Export patch reads tracked uncommitted repo changes after desktop confirmation.</small>
            <button
              type="button"
              className="primary"
              disabled={!draftAnswer.trim() || (!host && !!info.pendingPool)}
              onClick={() => act('answer', { id: j.id, answer: draftAnswer })}
            >
              Send answer
            </button>
          </div>
        </div>
      )}

      <div className="row wrap">
        {j.stage === 'Offered' && isMine && volunteerOffer && !pendingAccept && (
          <button
            type="button"
            className="primary"
            disabled={acceptDisabled}
            onClick={() => act('accept', { id: j.id })}
          >
            Accept task
          </button>
        )}
        {(j.stage === 'Offered' || (j.stage === 'Accepted' && !volunteerOffer)) && isMine && (
          <button
            type="button"
            className="border"
            disabled={acceptDisabled}
            onClick={() => act('release', { id: j.id })}
          >
            Release task
          </button>
        )}
        {variant === 'assigned' && acceptDisabled && (
          <small className="pool-inline-hint">
            Waiting on owner sync + your sync for your previous signed pool update.
          </small>
        )}
        {host && j.stage === 'Submitted' && (
          <button type="button" className="primary" onClick={() => act('assess', { id: j.id })}>
            Assess with Astra Low
          </button>
        )}
        {!host && isManager && j.stage === 'Submitted' && (
          <button
            type="button"
            className="primary"
            disabled={!!info.pendingPool}
            onClick={() => act('approve', { id: j.id })}
          >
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
            <GitBranch aria-hidden />
            Review in worktree
          </button>
        )}
        {j.stage === 'Complete' && j.answer && (
          <button
            type="button"
            className="border"
            onClick={() => usePlan(j.goal + '\n\nProposed plan for human review:\n' + j.answer)}
          >
            Open as local draft <ArrowUpRight aria-hidden />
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
    </>
  )
}

function WorkEmail({ team, act, pending, invitation }: {
  team: Team
  act: (op: string, data?: object) => Promise<void>
  pending: boolean
  invitation?: Info['invitation']
}) {
  const [key, choose] = useState('')
  const [email, change] = useState('')
  const [code, enter] = useState('')
  const [issued, show] = useState<Info['invitation']>()
  useEffect(() => { if (invitation) show(invitation) }, [invitation])
  const self = team.members.find(m => m.key === team.key)
  const others = team.members.filter(m => m.cap && m.key !== team.owner)
  if (!team.business || !self?.cap) return null
  if (team.owner !== team.key)
    return <section className="panel card">
      <h3>Work email</h3>
      {self.confirmedEmail && <p>Confirmed · {self.confirmedEmail}</p>}
      {self.emailInviteUntil ? <>
        <label>Code from your work inbox<input value={code} onChange={e => enter(e.target.value)} /></label>
        <button type="button" className="submit" disabled={pending || !code.trim()}
          onClick={() => act('businessVerify', { code })}>Confirm work email</button>
        <small>Sync with the owner to finish. Your signed project key stays your sign-in identity.</small>
      </> : !self.confirmedEmail && <small>Ask the owner for a work email invitation.</small>}
    </section>
  return <details className="panel card">
    <summary>Verify a teammate’s work email</summary>
    <p>Add their public key in Team settings first. Send the one-time code to their company inbox yourself. Only the selected project key can confirm it.</p>
    <label>Invite teammate<select value={key} onChange={e => { choose(e.target.value); change(''); show(undefined) }}>
      <option value="">Choose a member</option>
      {others.map(m => <option key={m.key} value={m.key}>{m.name} · {m.key.slice(0,8)}</option>)}
    </select></label>
    <label>Invitation email<input type="email" value={email} placeholder={'name@' + team.business.domain}
      onChange={e => { change(e.target.value); show(undefined) }} /></label>
    <button type="button" className="border" disabled={!key || !email.trim()}
      onClick={() => act('businessInvite', { key, email })}>Generate invitation code</button>
    {issued && <div role="status">
      <p>Send privately to {issued.email}. Valid for 30 minutes. Generating a new code replaces this one.</p>
      <div className="row key"><code>{issued.code}</code><CopyButton text={issued.code} /></div>
      <button type="button" className="border" onClick={() => show(undefined)}>Hide code</button>
    </div>}
    {others.map(m => <p key={m.key}>{m.name} · {m.confirmedEmail ? 'Confirmed · ' + m.confirmedEmail :
      (m.emailInviteUntil ?? 0) > Date.now() ? 'Awaiting confirmation' : 'Unconfirmed'}</p>)}
    <small>Confirmation does not grant a budget. Assign the confirmed address above. Workspace readers can see confirmed addresses.</small>
  </details>
}

export function TeamPage({
  root,
  usePlan,
  pool = false,
  navigate = () => {},
}: {
  root: string
  // `own` is true only for words you typed yourself; anything else came from a teammate or the team's AI.
  usePlan: (goal: string, own?: boolean) => void
  pool?: boolean
  navigate?: (page: 'Team settings' | 'Team workspace') => void
}) {
  const [info, set] = useState<Info>(),
    [error, warn] = useState(''),
    [busy, wait] = useState(''),
    [dismissedMsg, dismissMsg] = useState(''),
    slow = useAfter(!!busy)
  const [owner, pin] = useState(''),
    [context, write] = useState(''),
    [goal, type] = useState(''),
    [route, setRoute] = useState<Route>('api'),
    [target, setTarget] = useState(''),
    [cap, budget] = useState(10),
    [policyDirty, setPolicyDirty] = useState(false)
  const [member, edit] = useState<Member>(EMPTY_MEMBER)
  const [offerForm, setOfferForm] = useState<Offer>(DEFAULT_OFFER),
    [offerDirty, setOfferDirty] = useState(false)
  const [split, setSplit] = useState(false)
  const [sharing, showSharing] = useState(false)
  const [lend, setLend] = useState<number>()
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [pendingAcceptIds, setPendingAcceptIds] = useState<string[]>([])
  const [pendingSubmit, setPendingSubmit] = useState<{ line: string; at: number }>()
  const [jobFilter, setJobFilter] = useState<'all' | 'action' | 'active' | 'done'>('all')
  const [openai, keyA] = useState(''),
    [anthropic, keyB] = useState('')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])

  function chooseContribution(id: string) {
    if (id !== 'pool-calls') {
      setOfferForm((prev) => ({ ...prev, volunteer: id === 'pool-task-limit' }))
      setOfferDirty(true)
    }
    requestAnimationFrame(() => {
      const input = document.getElementById(id)
      input?.focus({ preventScroll: true })
      input?.closest('section')?.scrollIntoView({ block: 'start' })
    })
  }

  function applyInfo(op: string, next: Info, submittedGoal?: string, actionJobId?: string) {
    set(next)
    const nextTeam = next.team
    const nextKey = nextTeam?.key || next.key || ''
    const nextMe = nextTeam?.members.find((m) => m.key === nextKey)
    const isInitial = ['get', 'join', 'create'].includes(op)

    if (isInitial || op === 'lend' || op === 'poolPause' || !nextMe?.cap) setLend(undefined)

    if (nextTeam && (reloadsSettings(op === 'poll' ? 'sync' : op, next) || (!policyDirty && op === 'poll'))) {
      write(nextTeam.context)
      budget(nextTeam.cap)
      setPolicyDirty(false)
    }

    if (
      ['get', 'join', 'create', 'offer', 'poolPause'].includes(op) ||
      (!offerDirty && (op === 'sync' || op === 'poll'))
    ) {
      if (next.offer) {
        setOfferForm(next.offer)
        setOfferDirty(false)
      } else if (op === 'poolPause') {
        setOfferForm((prev) => ({ ...prev, limit: 0, slots: 1 }))
        setOfferDirty(false)
      }
    }

    if (op === 'join') pin('')
    if (op === 'credentials') {
      keyA('')
      keyB('')
      warn('Organization settings saved locally.')
    }
    if (op === 'submit') {
      type('')
      setRoute('api')
      setTarget('')
      if (nextTeam && nextTeam.owner !== next.key && submittedGoal) {
        setPendingSubmit({ line: submittedGoal.trim().split(/\r?\n/)[0]?.trim() || 'Task', at: Date.now() })
      }
      if (!next.message) warn('Signed task sent. The owner must sync to receive it.')
    }
    if (op === 'member') edit(EMPTY_MEMBER)

    if (actionJobId && ['answer', 'patch', 'release', 'decline', 'archive'].includes(op)) {
      setAnswers((prev) => {
        if (!(actionJobId in prev)) return prev
        const copy = { ...prev }
        delete copy[actionJobId]
        return copy
      })
    } else if (nextTeam) {
      setAnswers((prev) => {
        const activeAccepted = new Set(
          nextTeam.jobs.filter((j) => j.worker === nextKey && j.stage === 'Accepted').map((j) => j.id),
        )
        let changed = false
        const copy: Record<string, string> = {}
        for (const [id, text] of Object.entries(prev)) {
          if (activeAccepted.has(id)) copy[id] = text
          else changed = true
        }
        return changed ? copy : prev
      })
    }

    if (op === 'accept' && actionJobId && next.pendingPool) {
      const stillOffered = nextTeam?.jobs.some((j) => j.id === actionJobId && j.stage === 'Offered')
      if (stillOffered) setPendingAcceptIds((prev) => (prev.includes(actionJobId) ? prev : [...prev, actionJobId]))
    } else if (!next.pendingPool || nextTeam) {
      setPendingAcceptIds((prev) => {
        if (!prev.length) return prev
        if (!next.pendingPool) return []
        const offered = new Set(nextTeam?.jobs.filter((j) => j.stage === 'Offered').map((j) => j.id) ?? [])
        const kept = prev.filter((id) => offered.has(id))
        return kept.length === prev.length ? prev : kept
      })
    }

    if (isInitial) {
      setPendingSubmit(undefined)
    } else if (nextTeam) {
      setPendingSubmit((prev) => {
        if (!prev) return prev
        const arrived = nextTeam.jobs.some(
          (j) => j.author === nextKey && j.goal === prev.line && j.created >= prev.at - 15000,
        )
        return arrived ? undefined : prev
      })
    }
  }

  const latestPoll = useRef<(next: Info) => void>(() => {})
  latestPoll.current = (next: Info) => applyInfo('poll', next)

  async function act(op: string, data: object = {}) {
    wait(op)
    warn('')
    try {
      const next: Info = await window.medusa.send('team', { ...data, op })
      dismissMsg('')
      const jobId = 'id' in data && typeof (data as { id?: unknown }).id === 'string' ? (data as { id: string }).id : undefined
      const submittedGoal =
        op === 'submit' && 'goal' in data && typeof (data as { goal?: unknown }).goal === 'string'
          ? (data as { goal: string }).goal
          : undefined
      applyInfo(op, next, submittedGoal, jobId)
    } catch (e) {
      if (['businessPolicy', 'businessAccount', 'businessShare'].includes(op)) throw e
      warn((e as Error).message)
    } finally {
      wait('')
    }
  }

  useEffect(() => {
    if (!root) return
    void act('get')
    return window.medusa.listen('pool-change', (err) => {
      if (err) warn(String(err))
      else
        window.medusa
          .send('team', { op: 'get' })
          .then((next: Info) => latestPoll.current(next))
          .catch((e: Error) => warn(e.message))
    })
  }, [root])

  const t = info?.team,
    myKey = t?.key || info?.key || '',
    me = t?.members.find((m) => m.key === myKey),
    host = Boolean(t && t.owner === info?.key),
    isManager = Boolean(host || me?.manager)

  // Clear stale direct target if that member is removed or disabled.
  useEffect(() => {
    if (target && !t?.members.some((m) => m.key === target && m.cap > 0)) setTarget('')
  }, [target, t?.members])

  const keyBox = info && (
    <section id="team-key" tabIndex={-1} className="panel card">
      <h3>Your public project key</h3>
      <div className="row key">
        <code>{info.key}</code>
        <CopyButton text={info.key} caption="Copy public key" />
      </div>
      <p>
        Exchange public keys with the owner over a trusted channel: the key decides who can read the encrypted
        shared files. Keep this project folder private.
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
              title="Set up your workspace"
              body="Select a Git repository above, then open Team settings to create or join a shared folder and enable Team workspace."
              action="Team settings"
              primary
              onClick={() => navigate('Team settings')}
            />
          </>
        ) : (
          <PoolCallout
            title="Repository required"
            body="No repository selected. Select a Git repository above to host, join, or sync a team workspace."
            action="Open Team workspace"
            onClick={() => navigate('Team workspace')}
          />
        )}
      </div>
    )

  const utcHour = new Date(now).getUTCHours()
  const memberName = (key: string) => t?.members.find((m) => m.key === key)?.name || 'Former member'
  const loads = poolLoad(t?.jobs ?? [])

  const today = new Date(now).toISOString().slice(0, 10)
  const current = t?.day === today
  const usedToday = current ? (t?.used ?? 0) : 0
  const shared =
    t?.members.reduce(
      (sum, m) =>
        sum +
        Math.max(0, Math.min(m.cap - (current ? m.used : 0), (m.lend ?? 0) - (current ? (m.lent ?? 0) : 0))),
      0,
    ) ?? 0
  const orgRemaining = t ? Math.max(0, t.cap - usedToday) : 0
  const orgPct = t && t.cap > 0 ? Math.min(100, Math.round((orgRemaining / t.cap) * 100)) : 0
  const orgLow = Boolean(t && t.cap > 0 && orgRemaining / t.cap <= 0.2)
  const myUsedToday = me && current ? me.used : 0
  const myRemaining = me ? Math.max(0, me.cap - myUsedToday) : 0
  const myContributedToday = me && me.contributionDay === today ? (me.contributed ?? 0) : 0
  const sharedPoolAvailable = Math.min(orgRemaining, shared)

  const workerRows =
    t?.members.map((m) => {
      const { active: activeSlots = 0, reserved = 0 } = loads.get(m.key) ?? {}
      const contribToday = m.contributionDay === today ? (m.contributed ?? 0) : 0
      const used = contribToday + reserved
      const status = workerAvailability(m.offer, t.paused, activeSlots, utcHour, m.cap, used)
      const freeSlots = m.offer && status.available ? Math.min(m.offer.slots - activeSlots, m.offer.limit - used) : 0
      return { member: m, activeSlots, status, freeSlots, contribToday }
    }) ?? []
  const offeredWorkers = workerRows.filter((w) => w.member.offer)
  const availableWorkers = offeredWorkers.filter((w) => w.status.available)
  const totalSlots = offeredWorkers.reduce((n, w) => n + (w.member.offer?.slots ?? 0), 0)
  const totalFreeSlots = availableWorkers.reduce((n, w) => n + w.freeSlots, 0)
  const activeMembers = t?.members.filter((m) => m.cap > 0) ?? []

  const completeJobs = t?.jobs.filter((j) => j.stage === 'Complete').length ?? 0
  const activePoolJobs =
    t?.jobs.filter((j) => ['Offered', 'Accepted', 'Processing'].includes(j.stage)).length ?? 0
  const queuedJobs = t?.jobs.filter((j) => ['Queued', 'Submitted', 'Approved'].includes(j.stage)).length ?? 0

  const localOffer = info?.offer
  const myOfferStatus = workerAvailability(
    localOffer,
    t?.paused,
    loads.get(myKey)?.active ?? 0,
    utcHour,
    me?.cap ?? 0,
    myContributedToday + (loads.get(myKey)?.reserved ?? 0),
  )
  const offerMatchesRemote = Boolean(
    me?.offer &&
      localOffer &&
      me.offer.volunteer === localOffer.volunteer &&
      me.offer.model === localOffer.model &&
      me.offer.limit === localOffer.limit &&
      me.offer.slots === localOffer.slots &&
      me.offer.start === localOffer.start &&
      me.offer.end === localOffer.end,
  )
  const canQuickPause = !!t?.business?.accounts[myKey]?.pledge || !!me?.lend || hasActiveOffer(localOffer) || hasActiveOffer(me?.offer)

  const allJobs = (t?.jobs ?? []) as TeamJob[]
  const isAssignedToMe = (j: TeamJob) =>
    Boolean(j.worker && j.worker === myKey && ['Offered', 'Accepted'].includes(j.stage))
  const assignedJobs = allJobs.filter(isAssignedToMe)

  const needsMyAction = (j: TeamJob) =>
    isAssignedToMe(j) ||
    (isManager && j.stage === 'Submitted') ||
    (host && ['Premium review', 'Compare'].includes(j.stage))

  const visibleJobs = allJobs.filter((j) => {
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
  const splitLines = goal
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
  const effectiveLend = me ? Math.min(lend ?? me.lend ?? 0, me.cap) : 0
  const selectedTargetRow = target ? workerRows.find((r) => r.member.key === target) : undefined

  const roleLabel = host ? 'Owner' : isManager ? 'Manager' : 'Member'
  const headMeta = t && (
    <div className="pool-head-meta">
      <div className="pool-head-title">
        <h2>{pool ? 'Workspace overview' : host ? 'Workspace owner' : isManager ? 'Workspace manager' : 'Team member'}</h2>
        <span className="pill" data-status={t.paused ? 'paused' : 'ready'}>
          <i />
          {t.paused ? 'Workspace paused' : 'Workspace active'}
        </span>
        {pool && <span className="pill">{roleLabel}</span>}
        {info?.pendingPool && <span className="pill">Awaiting owner sync</span>}
      </div>
      <p>
        {t.dir} · Revision {t.revision} · Last synced {syncStamp(info?.lastSync)}
      </p>
      <p>
        {usedToday} / {t.cap} organization calls reserved · {today} UTC
      </p>
    </div>
  )

  return (
    <fieldset disabled={!!busy} className="team" aria-busy={!!busy}>
      <p className="team-status" role="status">
        {slow ? teamBusy(busy) : ''}
      </p>
      {error && (
        <button
          type="button"
          className="notice"
          role={
            error === 'Organization settings saved locally.' ||
            error === 'Signed task sent. The owner must sync to receive it.'
              ? 'status'
              : 'alert'
          }
          onClick={() => warn('')}
        >
          <CircleAlert aria-hidden />
          <span>{error}</span>
          <X aria-hidden className="pool-notice-close" />
        </button>
      )}
      {info?.message && info.message !== dismissedMsg && (
        <div className="pool-banner" data-tone="info" role="status">
          <div className="pool-banner-body">
            <CircleAlert aria-hidden />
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
            <RefreshCw aria-hidden />
            <span>
              Waiting for the owner to confirm this update.{' '}
              {info.autoSync ? 'This page updates automatically.' : 'After the owner syncs, click Sync workspace.'}
            </span>
          </div>
        </div>
      )}
      {t?.paused && (
        <div className="pool-banner" data-tone="warn" role="status">
          <div className="pool-banner-body">
            <Pause aria-hidden />
            <span>
              Team workspace is paused by the owner. New offers and organization calls wait until resumed;
              accepted volunteer work can still be completed or released.
            </span>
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
              body="Host a shared workspace folder or join with an owner public key in Team settings to submit tasks, share worker offers, and lend organization calls."
              action="Team settings"
              primary
              onClick={() => navigate('Team settings')}
            />
          </>
        ) : (
          <>
            <PoolCallout
              title="Workspace setup"
              body="Create a shared team folder or join an existing workspace with an owner public key."
              action="Open Team workspace"
              onClick={() => navigate('Team workspace')}
            />
            <SetupSteps />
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
                  <input
                    value={owner}
                    maxLength={64}
                    placeholder="Paste 64-character owner public key"
                    onChange={(e) => pin(e.target.value.trim().toLowerCase())}
                  />
                </label>
                <small className="pool-inline-hint">
                  {!owner
                    ? 'Ask the workspace owner to copy and send their public project key.'
                    : isHexKey(owner)
                      ? 'Valid 64-character key. Ready to pick your synced copy of the shared folder.'
                      : `${owner.length}/64 hex characters required.`}
                </small>
                <button
                  type="button"
                  className="border"
                  disabled={!isHexKey(owner)}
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
                <CopyButton text={t.dir} caption="Copy folder path" />
                <button type="button" className="border" onClick={() => act('sync')}>
                  <RefreshCw aria-hidden />
                  Sync workspace
                </button>
                <button type="button" className="primary" onClick={() => navigate('Team workspace')}>
                  Open Team workspace <ArrowUpRight aria-hidden />
                </button>
              </div>
            </div>
            <SectionJumps
              items={[
                { id: 'team-policy', label: 'Policy & context' },
                { id: 'team-members', label: 'Members', count: t.members.length },
                { id: 'team-routing', label: 'Routing policy' },
                { id: 'team-key', label: 'Your key' },
              ]}
            />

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

            <div id="team-policy" tabIndex={-1} className="pool-subsection">
              <label>
                Shared project context
                <textarea
                  readOnly={!isManager}
                  value={context}
                  onChange={(e) => {
                    write(e.target.value)
                    setPolicyDirty(true)
                  }}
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
                      onChange={(e) => {
                        budget(clampInt(e.target.value, 0, 1000))
                        setPolicyDirty(true)
                      }}
                    />
                  </label>
                  <button type="button" className="border" onClick={() => act('policy', { cap, context })}>
                    Save policy & context
                  </button>
                  {policyDirty && (
                    <button
                      type="button"
                      onClick={() => {
                        write(t.context)
                        budget(t.cap)
                        setPolicyDirty(false)
                      }}
                    >
                      Discard edits
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

          <section id="team-members" tabIndex={-1} className="panel card section">
            <div className="pool-section-head">
              <h2>
                <Users /> Members & borrowing limits
              </h2>
              <small>
                {t.members.length} member{t.members.length === 1 ? '' : 's'}
              </small>
            </div>
            {host && (
              <div className="pool-sync-panel">
                <div className="pool-section-head">
                  <b>Invite a teammate</b>
                  <CopyButton text={info!.key} caption="Copy owner key" />
                </div>
                <small>
                  1) Grant access to <code>{t.dir}</code> via your private sync tool. 2) Send your owner
                  public key above and collect your teammate&apos;s public key. 3) Add their key and a
                  positive daily cap below, then click Save member and Sync workspace.
                </small>
              </div>
            )}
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
                      {current ? m.used : 0}/{m.cap} org calls · borrow limit {m.borrowLimit ?? 0}/day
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
                        onClick={() => {
                          edit({
                            key: m.key,
                            name: m.name,
                            cap: m.cap,
                            used: m.used,
                            borrowLimit: m.borrowLimit ?? 0,
                            manager: !!m.manager,
                          })
                          requestAnimationFrame(() => document.getElementById('team-member-name')?.focus())
                        }}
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
                    <input
                      id="team-member-name"
                      value={member.name}
                      onChange={(e) => edit({ ...member, name: e.target.value })}
                    />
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
                    maxLength={64}
                    placeholder="64-character hex public key"
                    onChange={(e) => edit({ ...member, key: e.target.value.trim().toLowerCase() })}
                  />
                </label>
                {member.key && (
                  <small className="pool-inline-hint">
                    {isHexKey(member.key) ? 'Valid 64-character public key.' : `${member.key.length}/64 hex characters.`}
                  </small>
                )}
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

          <section id="team-routing" tabIndex={-1} className="card panel section">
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
          <section id="pool-assigned" tabIndex={-1} className={`panel card ${assignedJobs.length ? 'pool-assigned' : 'pool-assigned-empty'}`}>
            <div className="pool-section-head">
              <h2>
                <ListChecks /> Assigned to me ({assignedJobs.length})
              </h2>
              <div className="row wrap">
                <span className="pill" data-avail={assignedJobs.length ? 'busy' : 'muted'}>
                  {assignedJobs.length ? `${assignedJobs.length} waiting for you` : 'Nothing assigned'}
                </span>
              </div>
            </div>
            {assignedJobs.length === 0 ? (
              <div className="pool-footer">
                <small>
                  No active volunteer or compute offers are assigned to you.{' '}
                  {!me?.cap
                    ? 'Ask the owner in Team settings to set a daily cap > 0.'
                    : !localOffer || !myOfferStatus.available
                      ? `Worker status: ${localOffer ? myOfferStatus.label : 'Not shared'}.`
                      : `Ready in ${localOffer.volunteer ? 'Volunteer' : 'Compute'} mode (${formatUtcWindow(localOffer.start, localOffer.end)}).`}
                </small>
                <button type="button" className="border" onClick={() => jumpTo('pool-offer')}>
                  Configure worker offer
                </button>
              </div>
            ) : (
              <div className="pool-assigned-list">
                {assignedJobs.map((j) => (
                  <div key={j.id} id={`assigned-${j.id}`} className="pool-assigned-item">
                    <JobBody
                      j={j}
                      t={t}
                      myKey={myKey}
                      host={host}
                      isManager={isManager}
                      info={info!}
                      localOffer={localOffer}
                      pendingAccept={pendingAcceptIds.includes(j.id)}
                      draftAnswer={answers[j.id] ?? ''}
                      memberName={memberName}
                      usePlan={usePlan}
                      act={act}
                      onDraftChange={(val) => setAnswers((prev) => ({ ...prev, [j.id]: val }))}
                      variant="assigned"
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          <section id="pool-overview" tabIndex={-1} className="panel card">
            <div className="pool-head">
              {headMeta}
              <div className="pool-head-actions">
                <button
                  type="button"
                  className="submit"
                  aria-expanded={sharing}
                  aria-controls="usage-options"
                  onClick={() => showSharing(!sharing)}
                >
                  <Layers aria-hidden /> Pool usage
                </button>
                {host && (
                  <button
                    type="button"
                    className="border"
                    onClick={() => act('pauseAll', { paused: !t.paused })}
                  >
                    {t.paused ? <Play /> : <Pause />}
                    {t.paused ? 'Resume team workspace' : 'Pause team workspace'}
                  </button>
                )}
                <button type="button" className="border" onClick={() => act('sync')}>
                  <RefreshCw />
                  Sync workspace
                </button>
                <button type="button" className="border" onClick={() => navigate('Team settings')}>
                  Team settings <ArrowUpRight aria-hidden />
                </button>
              </div>
            </div>

            <SectionJumps
              items={[
                { id: 'pool-assigned', label: 'Assigned to me', count: assignedJobs.length },
                { id: 'company-budget', label: 'Business accounts' },
                { id: 'pool-lending', label: 'Call sharing' },
                { id: 'pool-submit', label: 'Submit task' },
                { id: 'pool-offer', label: 'Worker offer' },
                { id: 'pool-queue', label: 'Task queue', count: t.jobs.length },
                { id: 'pool-members', label: 'Members', count: t.members.length },
                { id: 'pool-ledger', label: 'Ledger', count: events.length },
              ]}
            />

            <div id="usage-options" className="pool-usage-options" hidden={!sharing}>
              <h3>What would you like to share?</h3>
              <p>
                Choose a contribution and set your daily limit. Personal ChatGPT and Claude allowances cannot
                be transferred.
              </p>
              <div className="row wrap">
                <button
                  type="button"
                  disabled={!me?.cap}
                  className="border"
                  onClick={() => chooseContribution('pool-calls')}
                >
                  Pool organization calls
                </button>
                <button type="button" className="border" onClick={() => chooseContribution('pool-task-limit')}>
                  Volunteer for tasks
                </button>
                <button type="button" className="border" onClick={() => chooseContribution('pool-model')}>
                  Share local compute
                </button>
              </div>
              <small className="pool-inline-hint">
                {me?.cap
                  ? `Your daily org cap: ${myRemaining}/${me.cap} left · Shared team pool: ${sharedPoolAvailable} available · Worker status: ${localOffer ? myOfferStatus.label : 'Not shared'}.`
                  : 'Ask the owner in Team settings to set a positive daily call cap before sharing org calls or worker capacity.'}
              </small>
            </div>

            <div className="pool-stats" aria-label="Team workspace summary">
              <div className="pool-stat">
                <span className="pool-stat-label">Remaining daily org calls</span>
                <b className="pool-stat-value">
                  {orgRemaining} / {t.cap}
                  {orgLow && <span className="pool-low">Low</span>}
                </b>
                <div className="track" aria-hidden>
                  <i className={orgLow ? 'low' : ''} style={{ width: orgPct + '%' }} />
                </div>
              </div>
              <div className="pool-stat">
                <span className="pool-stat-label">Your org calls left</span>
                <b className="pool-stat-value">{me ? `${myRemaining} / ${me.cap}` : 'Not added'}</b>
                <small>
                  {me
                    ? `${myUsedToday} used · borrow ${me.borrowLimit ?? 0}/day`
                    : 'Copy your key in Team settings'}
                </small>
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

            <div className="pool-eligibility" aria-label="Your current eligibility">
              <span className="pill" data-avail={me?.cap ? 'ok' : 'muted'}>
                Org calls · {me?.cap ? `${myRemaining} left` : me ? 'Cap 0 (disabled)' : 'Not added'}
              </span>
              <span
                className="pill"
                data-avail={me?.cap && (me.borrowLimit ?? 0) > 0 && sharedPoolAvailable > 0 ? 'ok' : 'muted'}
              >
                Borrowing ·{' '}
                {!me?.cap
                  ? 'Unavailable'
                  : (me.borrowLimit ?? 0) <= 0
                    ? 'Limit 0/day'
                    : sharedPoolAvailable > 0
                      ? `Up to ${Math.max(0, (me.borrowLimit ?? 0) - (current ? (me.borrowed ?? 0) : 0))} today`
                      : 'No shared calls'}
              </span>
              <span className="pill" data-avail={localOffer ? myOfferStatus.tone : 'muted'}>
                Worker · {localOffer ? `${localOffer.volunteer ? 'Volunteer' : 'Compute'} (${myOfferStatus.label})` : 'Off'}
              </span>
              <span className="pill">
                Role · {host ? 'Owner (full control)' : isManager ? 'Manager (approve calls)' : 'Member'}
              </span>
            </div>

            <div className="pool-sync-panel">
              <div className="pool-section-head">
                <label className="pool-check">
                  <input
                    type="checkbox"
                    checked={!!info?.autoSync}
                    onChange={(e) => act('autoSync', { enabled: e.target.checked })}
                  />
                  <span>Auto-sync changes while this project is selected (30-second fallback)</span>
                </label>
                <span className="pill" data-avail={info?.autoSync ? 'ok' : 'muted'}>
                  <Clock aria-hidden />
                  {info?.autoSync ? 'Auto-sync on' : 'Manual sync'} · {syncStamp(info?.lastSync)}
                </span>
              </div>
              <small>
                Opt-in only (off by default). When enabled, Medusa runs approved calls and opted-in local
                models every 30 seconds while this window is running and online. If your PC goes offline or
                you click Quick pause, local sharing stops immediately and your signed revocation clears
                shared capacity once synced with the owner.
              </small>
            </div>

            <details className="pool-how">
              <summary>How Team workspace works</summary>
              <PoolPillars />
            </details>
          </section>

          <div id="company-budget" tabIndex={-1}>
            <BusinessPanel key={t.owner + t.key} team={t} act={act} pending={!!info?.pendingPool}
              openai={!!info?.openai} anthropic={!!info?.anthropic} />
            {!!t.billingHistory?.length && <details className="panel card">
              <summary>Provider reservations by month</summary>
              <p>Includes failed or interrupted requests that may have been billed. Check provider invoices for actual costs.</p>
              {t.billingHistory.map(row => <p key={row.month + row.provider}>
                {row.month} · {row.provider} · {row.calls} reserved · ${(row.cents / 100).toFixed(2)}
              </p>)}
            </details>}
            <WorkEmail key={t.owner + t.key} team={t} act={act} pending={!!info?.pendingPool} invitation={info?.invitation} />
          </div>
          <section id="pool-lending" tabIndex={-1} className="panel card pool-lend-card">
            <div className="pool-section-head">
              <h2>Shared organization calls · {sharedPoolAvailable} available</h2>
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
                      id="pool-calls"
                      value={effectiveLend}
                      onChange={(e) => setLend(clampInt(e.target.value, 0, me.cap))}
                    />
                  </label>
                  <button
                    type="button"
                    className="border"
                    disabled={!me.cap || info?.pendingPool}
                    onClick={() => act('lend', { lend: effectiveLend })}
                  >
                    Share organization calls
                  </button>
                </div>
                {info?.pendingPool && (
                  <small className="pool-inline-hint">
                    Lending updates wait while your previous signed pool update is awaiting owner sync and your
                    confirmation sync.
                  </small>
                )}
                <small>
                  Today · {current ? (me.lent ?? 0) : 0} lent · {current ? (me.borrowed ?? 0) : 0} of{' '}
                  {me.borrowLimit ?? 0} borrowed. Eligible requests borrow automatically after your allocation
                  runs out; a visible team balance alone requires a positive borrow limit.
                </small>
              </>
            ) : (
              <p className="pool-note">
                Ask the owner in Team settings to add your public key before lending or borrowing
                organization calls.
              </p>
            )}
          </section>

          <div className="pair section">
            <section id="pool-submit" tabIndex={-1} className="panel card pool-stretch">
              <div className="pool-section-head">
                <h2>Submit a task</h2>
                <span className="pill">{selectedRoute.label}</span>
              </div>
              <RadioGroup label="Task route" value={route} options={ROUTES} onChange={setRoute} />
              <small className="pool-route-note">{selectedRoute.hint}</small>
              {route === 'volunteer' && (
                <div>
                  <label>
                    Assign to
                    <select value={target} onChange={(e) => setTarget(e.target.value)}>
                      <option value="">Any available volunteer (scheduler picks)</option>
                      {activeMembers.map((m) => {
                        const row = workerRows.find((w) => w.member.key === m.key)
                        const detail = !m.offer
                          ? 'no worker offer'
                          : !m.offer.volunteer
                            ? 'compute mode'
                            : row?.status.available
                              ? `available · ${row.freeSlots}/${m.offer.slots} open`
                              : row?.status.label.toLowerCase()
                        return (
                          <option key={m.key} value={m.key}>
                            {m.name}
                            {m.key === myKey ? ' (you)' : ''} — {detail}
                          </option>
                        )
                      })}
                    </select>
                  </label>
                  {selectedTargetRow && !selectedTargetRow.status.available && (
                    <small className="pool-inline-hint">
                      {selectedTargetRow.member.name} is currently {selectedTargetRow.status.label.toLowerCase()}
                      . {selectedTargetRow.member.offer?.volunteer && selectedTargetRow.member.offer.limit
                        ? 'Your task will wait for a free slot.' : 'Ask them to enable volunteering and sync before sending.'}
                    </small>
                  )}
                  {selectedTargetRow?.member.offer && !selectedTargetRow.member.offer.volunteer && (
                    <small className="pool-inline-hint">
                      {selectedTargetRow.member.name} is in Compute mode; switch them to Volunteer mode or
                      choose Any available volunteer.
                    </small>
                  )}
                </div>
              )}
              <label className="pool-check">
                <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
                <span>
                  Queue each line separately (up to 8 independent tasks)
                  {split && splitLines.length > 0 ? ` · ${splitLines.length}/8 lines` : ''}
                </span>
              </label>
              <label>
                Task objective
                <textarea
                  placeholder="Describe the engineering problem. Leave out secrets."
                  value={goal}
                  onChange={(e) => type(e.target.value)}
                />
              </label>
              {pendingSubmit && (
                <small className="pool-inline-hint">
                  Signed submission &ldquo;{pendingSubmit.line.slice(0, 48)}&rdquo; waiting for owner sync,
                  then your sync.
                </small>
              )}
              <div className="pool-footer">
                <small>
                  {!me
                    ? 'Ask the owner to add your key to submit.'
                    : !me.cap
                      ? 'Your daily organization call cap is 0 (membership disabled).'
                      : t.paused
                        ? 'Workspace is paused by the owner.'
                        : route === 'api' && !host && !info?.openai
                          ? 'Requires manager/owner approval and organization keys on owner PC.'
                          : split && splitLines.length > 8
                            ? 'Reduce to 8 non-empty lines or uncheck line splitting.'
                            : 'One pending submission per person. Sync to see results.'}
                </small>
                <div className="row wrap">
                  <button
                    type="button"
                    className="border"
                    disabled={!goal.trim()}
                    onClick={() => usePlan(goal, true)}
                  >
                    Open local draft <ArrowUpRight />
                  </button>
                  <button
                    type="button"
                    className="submit"
                    disabled={!goal.trim() || !me?.cap || t.paused || (split && splitLines.length > 8) ||
                      (route === 'volunteer' && !!target && (!selectedTargetRow?.member.offer?.volunteer || !selectedTargetRow.member.offer.limit))}
                    onClick={() =>
                      act(
                        'submit',
                        route === 'volunteer' && target ? { goal, route, split, target } : { goal, route, split },
                      )
                    }
                  >
                    Sign and send to owner
                  </button>
                </div>
              </div>
            </section>

            <section id="pool-offer" tabIndex={-1} className="panel card pool-stretch">
              <div className="pool-section-head">
                <h2>Your worker offer</h2>
                <div className="row wrap">
                  {offerDirty && <span className="pill">Unsaved edits</span>}
                  <span className="pill" data-avail={localOffer ? myOfferStatus.tone : 'muted'}>
                    {localOffer
                      ? `${localOffer.volunteer ? 'Volunteer' : 'Compute'} · ${myOfferStatus.label}`
                      : 'Not shared'}
                  </span>
                </div>
              </div>
              <p className="pool-note">
                Personal subscriptions stay private. Offers stay on your PC until you save them and the owner
                syncs. Today: {myContributedToday} contributed.
              </p>
              <RadioGroup
                label="Worker mode"
                value={offerForm.volunteer ? 'volunteer' : 'compute'}
                options={[
                  { id: 'volunteer', label: 'Volunteer' },
                  { id: 'compute', label: 'Compute' },
                ]}
                onChange={(mode) => {
                  setOfferForm({ ...offerForm, volunteer: mode === 'volunteer' })
                  setOfferDirty(true)
                }}
              />
              <small className="pool-route-note">
                {offerForm.volunteer
                  ? 'Volunteer mode asks you to accept offers locally and return a patch or text answer.'
                  : 'Compute mode runs offered tasks automatically when you sync during your UTC window.'}
              </small>
              <div className="pool-offer-grid">
                <label className="pool-offer-model">
                  Installed Ollama model
                  <input
                    id="pool-model"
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
                    id="pool-task-limit"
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
              {info?.pendingPool && (
                <small className="pool-inline-hint">
                  Saving a new offer waits while your previous pool update is pending owner sync and your
                  confirmation. Your edits stay here; Quick pause still pauses locally right away.
                </small>
              )}
              {!me?.cap && (
                <small className="pool-inline-hint">
                  Membership cap is 0. Ask the owner in Team settings to enable your account before saving an
                  offer.
                </small>
              )}
              {localOffer && !offerMatchesRemote && !info?.pendingPool && (
                <small className="pool-inline-hint">
                  Saved locally; owner sync is required before teammates see this offer.
                </small>
              )}
              <div className="pool-footer">
                <small>
                  Window: {formatUtcWindow(offerForm.start, offerForm.end)} · Equal hours mean all day
                </small>
                <div className="row wrap">
                  {offerDirty && localOffer && (
                    <button
                      type="button"
                      onClick={() => {
                        setOfferForm(localOffer)
                        setOfferDirty(false)
                      }}
                    >
                      Reset
                    </button>
                  )}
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
                    disabled={!!info?.pendingPool || !me?.cap || (!offerForm.volunteer && !offerForm.model.trim())}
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

          <section id="pool-queue" tabIndex={-1} className="panel card section">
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

          {visibleJobs.map((j) =>
            isAssignedToMe(j) ? (
              <section key={j.id} className="panel card section pool-ref-card">
                <div className="pool-job-who">
                  <b>{memberName(j.author)}</b>
                  <span className="pill" data-status={j.stage}>
                    <i />
                    {j.stage}
                  </span>
                  <span className="pool-ref-goal">{j.goal}</span>
                </div>
                <button type="button" className="border" onClick={() => jumpTo(`assigned-${j.id}`)}>
                  View in Assigned to me
                </button>
              </section>
            ) : (
              <section key={j.id} className="panel card section">
                <JobBody
                  j={j}
                  t={t}
                  myKey={myKey}
                  host={host}
                  isManager={isManager}
                  info={info!}
                  localOffer={localOffer}
                  pendingAccept={pendingAcceptIds.includes(j.id)}
                  draftAnswer={answers[j.id] ?? ''}
                  memberName={memberName}
                  usePlan={usePlan}
                  act={act}
                  onDraftChange={(val) => setAnswers((prev) => ({ ...prev, [j.id]: val }))}
                  variant="card"
                />
              </section>
            ),
          )}

          <div className="pair section">
            <section id="pool-members" tabIndex={-1} className="panel card">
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
                {workerRows.map(({ member: m, activeSlots, status, contribToday }) => (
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
                        {m.offer || contribToday > 0 ? ` · ${contribToday} today` : ''}
                      </small>
                    </div>
                    <div className="pool-member-side">
                      <span className="pill" data-avail={status.tone}>
                        {status.label}
                      </span>
                      <small>
                        {current ? m.used : 0}/{m.cap} org calls
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section id="pool-ledger" tabIndex={-1} className="card panel">
              <h2>
                <Activity /> Activity ledger
              </h2>
              {events.length > 0 ? (
                <ol className="pool-ledger" aria-label="Team workspace activity ledger">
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
