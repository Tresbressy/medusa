import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  CircleAlert,
  CirclePause,
  CircleX,
  Clock,
  GitPullRequest,
  FolderOpen,
  ArrowUpRight,
  Pause,
  Square,
  Play,
  RotateCw,
  RotateCcw,
  Share2,
  FileDown,
} from 'lucide-react'
import { Feed, elapsed } from './feed'
import { Checklist } from './checklist-view'
import { progress, step } from './checklist'
import { moving } from './motion'
import { runActions, taskMeta, type RunOp } from './labels'
import { hasRecap } from './recap'
import { isWorking, statusWords, type RunProps, type Send } from './navigation'
import { StoneButtons } from './stone-view'
import type { Run, State, Task } from './types'
import './run.css'
const icons: Record<RunOp, React.ComponentType> = {
  open: FolderOpen,
  pause: Pause,
  resume: Play,
  cancel: Square,
  merge: GitPullRequest,
  again: RotateCcw,
}
export function RunControls({ run: r, send, pending, setPending }: RunProps) {
  return (
    <div className="run-actions row wrap" role="group" aria-label="Run actions">
      {runActions(r).map(({ op, label, busy, tone }) => {
        const Icon = icons[op]
        const waiting = pending === r.id + op
        return (
          <button
            key={op}
            className={tone === 'danger' ? 'border danger' : tone}
            aria-busy={waiting}
            disabled={!!pending}
            onClick={async () => {
              setPending(r.id + op)
              await send(op, { run: r.id })
              setPending('')
            }}
          >
            <Icon />
            {waiting ? busy : label}
          </button>
        )
      })}
    </div>
  )
}
// The 20 px state mark: ring and dot while working, a tick once ready or merged, otherwise its own icon.
export function RunMark({ status }: { status: Run['status'] }) {
  return (
    <span className="run-mark" data-status={status} aria-hidden="true">
      {status === 'ready' || status === 'merged' ? (
        <Check />
      ) : status === 'blocked' ? (
        <CircleAlert />
      ) : status === 'paused' ? (
        <CirclePause />
      ) : status === 'cancelled' ? (
        <CircleX />
      ) : (
        <i className="dot" data-status={status} />
      )}
    </span>
  )
}
export function RunStatus({ status }: { status: Run['status'] }) {
  return (
    <span className="run-status">
      <RunMark status={status} />
      {statusWords[status]}
    </span>
  )
}
// What a checklist step shows when opened, in the chat and in a review alike.
const taskDetail = (run: Run, send: Send, stones: State['stones']) => (t: Task) => (
  <>
    <p>{t.check}</p>
    <p>
      {t.files[0] === '.' ? 'Whole repository' : t.files.join(' · ')} {t.depends.length ? ' · After ' + t.depends.join(', ') : ''}
    </p>
    <p>{taskMeta(t.agent ?? run.profiles.find((p) => p.id === t.worker)?.provider, t.minutes)}</p>
    {t.reason && <p>{t.reason}</p>}
    {t.feedback && <pre>{t.feedback}</pre>}
    <div className="row wrap">
      <StoneButtons run={run} t={t} stones={stones} send={send} />
      {t.path && (
        <button className="border" onClick={() => send('open', { run: run.id, task: t.id })}>
          Open task in editor <ArrowUpRight />
        </button>
      )}
      {t.status === 'blocked' && t.rejected !== undefined && ['blocked', 'paused'].includes(run.status) && (
        <button className="primary" title="Accept this patch as it is, without the lead" onClick={() => send('approve', { run: run.id, task: t.id })}>
          <Check /> Approve once
        </button>
      )}
      {t.status === 'blocked' && ['blocked', 'paused'].includes(run.status) && (
        <button className="border" onClick={() => send('resume', { run: run.id })}>
          <RotateCw /> Retry
        </button>
      )}
      {['queued', 'blocked'].includes(t.status) && (
        <select
          aria-label="Assign task"
          value={t.pin || ''}
          onChange={(e) => send('pin', { run: run.id, task: t.id, profile: e.target.value })}
        >
          <option value="">Auto assign</option>
          {run.profiles
            .filter((p) => run.settings.enabled.includes(p.id))
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.provider} · {p.label}
              </option>
            ))}
        </select>
      )}
    </div>
    {t.diff && <pre>{t.diff}</pre>}
  </>
)
// The review surface on Agents and Outputs. Step ids repeat between runs, so the checklist is keyed by run.
export function RunPanel(props: RunProps) {
  const { run, send } = props
  return (
    <section className="card panel">
      <div className="line">
        <div>
          <h3>{run.goal}</h3>
          <p>
            <RunStatus status={run.status} /> {run.note}
          </p>
        </div>
        <RunControls {...props} />
      </div>
      <small>{[run.by && 'Asked for by ' + run.by, run.branch, run.settings.test].filter(Boolean).join(' · ')}</small>
      <Checklist key={run.id} run={run} detail={taskDetail(run, send, props.state.stones)} stones={props.state.stones} set={(t) => send('stone', { run: run.id, task: t.id })} />
      {run.testLog && <pre>{run.testLog}</pre>}
    </section>
  )
}

const isLive = (t: Task) => t.status === 'running' || t.status === 'reviewing'
// Engine notes that only repeat the status sentence.
const echo = /^(Working on \d+ tasks?|Awaiting your merge approval|Plan ready for your approval)$/

function sentence(run: Run) {
  const { done, total } = progress(run)
  const count = total ? ` ${done} of ${total} tasks accepted.` : ''
  switch (run.status) {
    case 'planning':
      return 'Planning the tasks.'
    case 'active':
      return 'Working on it.' + count
    case 'testing':
      return 'Every task is accepted.'
    case 'paused':
      if (run.awaiting === 'plan') return `The plan has ${total} ${total === 1 ? 'task' : 'tasks'}. Approve it to start.`
      return total ? `Paused with ${done} of ${total} tasks accepted.` : 'Paused.'
    case 'ready':
      return 'Ready to merge.' + count
    case 'blocked':
      return 'Blocked.'
    default:
      return run.note || statusWords[run.status] + '.'
  }
}
// What is happening right now, in one line that changes often.
function liveLine(run: Run, current?: Task) {
  if (run.status === 'planning') return run.note || 'Reading the repository'
  if (run.status === 'testing') return 'Running the integration check'
  return (current && step(run, current).step) || 'Starting the next step'
}

// Its own component, so a tick redraws the time and nothing else.
function Timer({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <span className="run-timer" role="timer" aria-label="Time on the current step">
      <Clock />
      {elapsed(now - since)}
    </span>
  )
}

function Reply({ run, show }: { run: Run; show: (task: string) => void }) {
  const working = isWorking(run)
  const over = run.status === 'merged' || run.status === 'cancelled'
  const busy = run.tasks.find(isLive)
  const stuck = run.tasks.find((t) => t.status === 'blocked')
  const current = over ? undefined : run.status === 'blocked' ? (stuck ?? busy) : (busy ?? stuck)
  const started = run.tasks.flatMap((t) => (t.status === 'running' && t.started ? [t.started] : []))
  const agents = [...new Set(run.tasks.flatMap((t) => step(run, t).agent ?? []))]
  const reason = run.status === 'blocked' && current && step(run, current).reason
  // Planning shows its note as the live line; merged and cancelled show it as the sentence.
  const note = !over && run.status !== 'planning' && !echo.test(run.note) && run.note
  const facts = [
    ['Branch', run.branch],
    ['Lead', run.leadAgent],
    ['Workers', agents.join(', ')],
    ['Integration check', run.settings.test],
    // What the agents reported this run cost: dollars from Claude Code, tokens from every agent.
    ['Cost', run.spent && [run.spent.usd > 0 && '$' + run.spent.usd.toFixed(2), run.spent.tokens.toLocaleString('en-US') + ' tokens'].filter(Boolean).join(' · ')],
  ].filter(([, value]) => value)
  return (
    <div className="run-reply">
      <div className="row byline">
        <img src="medusa.svg" alt="" width="28" height="28" />
        Medusa
        {working && started.length > 0 && <Timer since={Math.min(...started)} />}
      </div>
      <div role="status" className="reply">
        <div className="run-said">
          {!working && <RunMark status={run.status} />}
          <div>
            {sentence(run)}
            {current && (
              <>
                {working && isLive(current) ? ' Now on ' : ' Stopped at '}
                <button className="step-link" onClick={() => show(current.id)}>
                  {current.title}
                </button>
              </>
            )}
          </div>
        </div>
        {/* A note that already says why it stopped (often the step's reason and more) is shown once. */}
        {(reason && note && note.includes(reason) ? [note] : [...new Set([reason, note])]).map(
          (line) => line && <p key={line}>{line}</p>,
        )}
      </div>
      <dl className="run-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}:</dt> <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {working && (
        <div className="run-live">
          <i className="dot" data-status={run.status} />
          <span>{liveLine(run, current)}</span>
        </div>
      )}
    </div>
  )
}

export function RunView(props: RunProps & { share?: () => void }) {
  const { run, state, send, share } = props
  const view = useRef<HTMLElement>(null)
  // Opens a step's row from the reply's link: in view, focused and lit for a moment.
  const show = (task: string) => {
    const row = view.current?.querySelector<HTMLElement>(`[data-step="${CSS.escape(task)}"]`)
    const details = row?.querySelector('details')
    if (!row || !details) return
    details.open = true
    row.scrollIntoView({ block: 'center', behavior: moving() ? 'smooth' : 'auto' })
    details.querySelector('summary')?.focus({ preventScroll: true })
    row.dataset.lit = ''
    setTimeout(() => delete row.dataset.lit, 1200)
  }
  return (
    <div className="run-frame">
      <article className="run-view" ref={view}>
        <section className="run-chat" aria-label="Chat">
          <h1 className="bubble">{run.goal}</h1>
          <small className="run-started">
            Started {new Date(run.created).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
          </small>
          <Reply run={run} show={show} />
          {hasRecap(run) && (
            <div className="row wrap recap">
              <button className="border" onClick={share}>
                <Share2 /> Share a recap
              </button>
              <button className="border" title="One file with the plan and every diff, to attach to a pull request" onClick={() => send('replay', { run: run.id })}>
                <FileDown /> Save a replay for reviewers
              </button>
            </div>
          )}
        </section>
        <div className="run-side">
          <section className="run-plan" aria-label="Plan">
            {run.tasks.length ? (
              <Checklist key={run.id} run={run} detail={taskDetail(run, send, state.stones)} stones={state.stones} set={(t) => send('stone', { run: run.id, task: t.id })} />
            ) : (
              <>
                <div className="checklist-head">
                  <h4>Plan</h4>
                </div>
                <p>{run.status === 'planning' ? 'The steps appear here once they are planned.' : 'This run has no steps.'}</p>
              </>
            )}
            {run.testLog && <pre aria-label="Integration check output">{run.testLog}</pre>}
          </section>
          {(run.decisions?.length ?? 0) > 0 && (
            <section className="run-decisions" aria-label="Decisions">
              <h4>Decisions the agents share</h4>
              <ul>
                {run.decisions!.map((d) => (
                  <li key={d.task + d.text}>
                    <span>{d.text}</span>
                    <small>{d.by}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="run-activity" aria-label="Activity">
            <h4>Activity</h4>
            <Feed key={run.id} run={run} state={state} />
          </section>
        </div>
        <RunControls {...props} />
      </article>
    </div>
  )
}
