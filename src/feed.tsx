import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Run, State } from './types'
import { percentLeft, remaining } from './types'
import { moving, stagger } from './motion'
import { moving as morphing } from './morph'
import './modules.css'

export const elapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`
}
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function Feed({ run, state }: { run: Run; state: State }) {
  const active = run.tasks.filter((t) => t.status === 'running' || t.status === 'reviewing')
  const [now, setNow] = useState(Date.now())
  const live = active.length > 0
  useEffect(() => {
    if (!live) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [live])

  const events = state.events.filter((e) => e.run === run.id).slice(0, 40).reverse()
  const log = useRef<HTMLOListElement>(null)
  const stick = useRef(true)
  const last = events.length ? events[events.length - 1].at + events[events.length - 1].message : ''
  useLayoutEffect(() => {
    const el = log.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [last])
  const seen = new Map<string, number>()
  // Only cards for workers that just started fade in; live updates to existing cards stay still.
  const cards = useRef<HTMLUListElement>(null)
  const shown = useRef({ run: '', ids: new Set<string>() })
  const ids = active.map((t) => t.id).join()
  useLayoutEffect(() => {
    // A run that just opened arrives whole, inside the shape it grows from; only later arrivals fade in.
    const opened = shown.current.run !== run.id
    if (opened) shown.current = { run: run.id, ids: new Set() }
    const fresh = [...(cards.current?.children || [])].filter((li) => !shown.current.ids.has((li as HTMLElement).dataset.id!))
    for (const li of fresh) shown.current.ids.add((li as HTMLElement).dataset.id!)
    if (fresh.length && !opened && moving() && !morphing()) stagger(fresh)
  }, [run.id, ids])

  return (
    <div className="feed">
      {live ? (
        <ul className="feed-workers" ref={cards}>
          {active.map((t) => {
            const profile = run.profiles.find((p) => p.id === t.worker)
            const probe = profile && state.probes[profile.provider]
            const left = probe ? remaining(probe.limits) : null
            return (
              <li className="feed-worker" key={t.id} data-id={t.id}>
                <div>
                  <div className="feed-provider">{profile?.provider ?? 'Unassigned'}</div>
                  <div className="feed-title" title={t.title}>
                    {t.title}
                  </div>
                </div>
                <span className="feed-phase" data-phase={t.status}>
                  {t.status}
                </span>
                <span className="feed-elapsed">{t.started ? elapsed(now - t.started) : '--:--'}</span>
                <div className="feed-quota">
                  <div className="feed-quota-head">
                    <span>
                      Quota left: {probe ? percentLeft(probe.limits) : 'Unknown'}
                      {left !== null && left <= 20 && ' · Low'}
                    </span>
                    {probe && <span>Updated {clock(probe.updated)}</span>}
                  </div>
                  <div className="feed-track" data-unknown={left === null} data-low={left !== null && left <= 20}>
                    <i style={{ width: (left ?? 0) + '%' }} />
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      ) : ['planning', 'active', 'testing'].includes(run.status) ? (
        <p className="feed-empty">
          {run.status === 'planning'
            ? 'Planning the tasks. Workers start once the plan is ready.'
            : run.status === 'testing'
              ? 'Running the integration check.'
              : 'No worker is running right now.'}
        </p>
      ) : null}
      {events.length ? (
        <ol
          className="feed-log"
          ref={log}
          tabIndex={0}
          aria-label="Run activity"
          onScroll={(e) => {
            const el = e.currentTarget
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8
          }}
        >
          {events.map((e) => {
            const base = e.at + e.message
            const n = seen.get(base) ?? 0
            seen.set(base, n + 1)
            return (
              <li className="feed-line" key={base + n}>
                <time dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>
                <span>{e.message}</span>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="feed-empty">Nothing has happened in this run yet.</p>
      )}
    </div>
  )
}
