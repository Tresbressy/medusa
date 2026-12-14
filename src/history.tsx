import React, { useRef } from 'react'
import { History as HistoryIcon } from 'lucide-react'
import type { Limit, Provider, Run, State } from './types'
import { percentLeft, remaining } from './types'
import { elapsed } from './feed'
import { roll, tiltIn, useMotion } from './motion'
import './modules.css'

const norm = (p: string) => (p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const done = (r: Run) => r.status === 'merged' || r.status === 'ready'

// Legacy runs can lack tasks, profiles or attempts, so every read is defaulted.
export const runInfo = (run: Run, state: State) => {
  const tasks = run.tasks ?? []
  const provider = (t: { worker?: string }) => (run.profiles ?? []).find((p) => p.id === t.worker)?.provider
  const end =
    (run as any).finished ??
    state.events.reduce((m, e) => (e.run === run.id && e.at > m ? e.at : m), 0)
  return {
    duration: end && run.created && end >= run.created ? end - run.created : null,
    calls: tasks.reduce((n, t) => n + (t.attempts || 0), 0),
    providers: [...new Set(tasks.flatMap((t) => provider(t) ?? []))],
    tasks: tasks.map((t) => ({ provider: provider(t), accepted: t.status === 'accepted' })),
  }
}

export const summarize = (state: State) => {
  const runs = (state.runs ?? []).filter((r) => norm(r.root) === norm(state.root)).sort((a, b) => b.created - a.created)
  const infos = runs.map((r) => runInfo(r, state))
  const tally = new Map<Provider, { accepted: number; attempted: number }>()
  for (const i of infos)
    for (const t of i.tasks) {
      if (!t.provider) continue
      const c = tally.get(t.provider) ?? { accepted: 0, attempted: 0 }
      c.attempted++
      if (t.accepted) c.accepted++
      tally.set(t.provider, c)
    }
  const durations = infos.flatMap((i) => (i.duration === null ? [] : [i.duration]))
  return {
    rows: runs.map((run, i) => ({ run, ...infos[i] })),
    completed: runs.filter(done).length,
    calls: infos.reduce((n, i) => n + i.calls, 0),
    avg: durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null,
    success: [...tally].map(([provider, c]) => ({ provider, ...c, rate: c.attempted ? c.accepted / c.attempted : null })),
  }
}

// One reading's lowest known limit, or a plain "Usage unknown" (never "Unknown remaining").
export const leftLabel = (limits: Limit[]) => (remaining(limits) === null ? 'Usage unknown' : percentLeft(limits) + ' left')

// Digits sit in clipped 0-9 strips so they can roll; the rendered transform is the final value.
function Ticker({ value }: { value: string }) {
  return (
    <span className="ticker">
      <span className="ticker-text">{value}</span>
      {value.split('').map((c, i) =>
        /\d/.test(c) ? (
          <span className="tick" key={i} aria-hidden>
            <span className="tick-strip" style={{ transform: `translateY(${-+c * 10}%)` }}>
              {'0123456789'.split('').map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={i} aria-hidden>
            {c}
          </span>
        ),
      )}
    </span>
  )
}
const pct = (rate: number | null) => (rate === null ? '—' : Math.round(rate * 100) + '%')
const dur = (ms: number | null) => (ms === null ? '—' : elapsed(ms))

export function History({ state, open }: { state: State; open: (runId: string) => void }) {
  const s = summarize(state)
  const cards = useRef<HTMLDivElement>(null)
  useMotion(
    cards,
    (el) => {
      tiltIn(el.children)
      return roll(el.querySelectorAll<HTMLElement>('.tick-strip'))
    },
    [],
  )
  if (!s.rows.length)
    return (
      <div className="empty card history-empty">
        <HistoryIcon />
        <b>No runs yet</b>
        <small>Start one and it will show up here, with its time and agent calls.</small>
      </div>
    )
  return (
    <div className="history">
      <div className="history-cards" ref={cards}>
        <div className="history-card">
          <span>Runs completed</span>
          <b>
            <Ticker value={String(s.completed)} />
          </b>
        </div>
        <div className="history-card">
          <span>Agent calls</span>
          <b>
            <Ticker value={String(s.calls)} />
          </b>
        </div>
        <div className="history-card">
          <span>Average duration</span>
          <b>{dur(s.avg)}</b>
        </div>
        <div className="history-card">
          <span>Success rate</span>
          {s.success.length ? (
            s.success.map((p) => (
              <small key={p.provider}>
                {p.provider}
                <b>
                  <Ticker value={pct(p.rate)} />
                </b>
                <span>
                  {p.accepted}/{p.attempted}
                </span>
              </small>
            ))
          ) : (
            <b>—</b>
          )}
        </div>
      </div>
      <table className="history-table">
        <thead>
          <tr>
            <th>Goal</th>
            <th>Date</th>
            <th>Duration</th>
            <th>Status</th>
            <th>Calls</th>
            <th>Providers</th>
          </tr>
        </thead>
        <tbody>
          {s.rows.map(({ run, duration, calls, providers }) => (
            <tr
              className="history-row"
              key={run.id}
              tabIndex={0}
              onClick={() => open(run.id)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return
                e.preventDefault()
                open(run.id)
              }}
            >
              <td className="history-goal" title={run.goal}>
                {run.goal}
              </td>
              <td>{run.created ? new Date(run.created).toLocaleDateString() : '—'}</td>
              <td>{dur(duration)}</td>
              <td>
                <span className="history-chip" data-status={run.status}>
                  {run.status}
                </span>
              </td>
              <td>{calls}</td>
              <td>{providers.join(', ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
