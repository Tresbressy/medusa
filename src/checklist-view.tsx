import React, { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Check, CircleAlert, Eye } from 'lucide-react'
import { gsap } from 'gsap'
import { ease, moving, ms } from './motion'
import { progress, progressLabel, step } from './checklist'
import type { Run, Task } from './types'

// What each state is called. Blocked and In review are also visible words; the other marks speak for themselves.
export const stateWords: Record<Task['status'], string> = {
  queued: 'To do',
  running: 'Running',
  reviewing: 'In review',
  accepted: 'Done',
  blocked: 'Blocked',
}
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function Mark({ status }: { status: Task['status'] }) {
  return (
    <span className="check-mark" data-status={status} aria-hidden="true">
      {status === 'accepted' ? (
        <Check />
      ) : status === 'blocked' ? (
        <CircleAlert />
      ) : status === 'reviewing' ? (
        <Eye />
      ) : status === 'running' ? (
        <i />
      ) : null}
    </span>
  )
}

// The run's checklist as one grouped list: a step per planned task, ticked off as the lead accepts each. A running
// step shows its live line and who has it, a done step what it delivered, a blocked step why. `detail` fills the
// part a step shows when opened (files, acceptance, assignment, diff).
export function Checklist({ run, detail }: { run: Run; detail?: (t: Task) => ReactNode }) {
  const count = progress(run)
  const list = useRef<HTMLDivElement>(null)
  // Steps already done when the list first shows stay still; only a step that ticks while watched animates.
  const seen = useRef<{ run: string; status: Map<string, Task['status']> }>({ run: '', status: new Map() })
  const states = run.tasks.map((t) => t.id + ':' + t.status).join()
  useLayoutEffect(() => {
    const was = seen.current.run === run.id ? seen.current.status : undefined
    seen.current = { run: run.id, status: new Map(run.tasks.map((t) => [t.id, t.status])) }
    if (!was || !list.current || !moving()) return
    for (const t of run.tasks) {
      if (t.status !== 'accepted' || was.get(t.id) === 'accepted') continue
      const row = list.current.querySelector<HTMLElement>(`[data-step="${CSS.escape(t.id)}"]`)
      const mark = row?.querySelector('.check-mark')
      const line = row?.querySelector('.step-line')
      if (mark) gsap.fromTo(mark, { scale: 0.85 }, { scale: 1, duration: ms.enter, ease, clearProps: 'transform' })
      if (line)
        gsap.fromTo(line, { opacity: 0, y: 4 }, { opacity: 1, y: 0, duration: ms.enter, delay: 0.06, ease, clearProps: 'opacity,transform' })
    }
  }, [run.id, states])
  if (!run.tasks.length) return null
  return (
    <div className="checklist" ref={list}>
      <div className="checklist-head">
        <h4>Plan</h4>
        <span aria-live="polite">{progressLabel(count)}</span>
      </div>
      <div
        className="track"
        role="progressbar"
        aria-label="Steps done"
        aria-valuemin={0}
        aria-valuemax={count.total}
        aria-valuenow={count.done}
      >
        <i style={{ width: (100 * count.done) / count.total + '%' }} />
      </div>
      <ol className="steps">
        {run.tasks.map((t) => {
          const c = step(run, t)
          const line = c.step ?? c.result ?? (c.reason && (t.status === 'queued' ? 'Trying again: ' + c.reason : c.reason))
          const kind = c.step ? 'live' : c.result ? 'result' : 'reason'
          const meta = [
            c.agent,
            t.relay && t.status !== 'queued' ? 'picked up from ' + t.relay : '',
            c.attempts > 1 && t.status !== 'accepted' ? 'try ' + c.attempts : '',
            c.finished ? clock(c.finished) : '',
          ].filter(Boolean)
          const worded = t.status === 'blocked' || t.status === 'reviewing'
          const row = (
            <>
              <Mark status={t.status} />
              <span className="step-body">
                <span className="step-title">
                  {worded ? (
                    <span className="step-state">{stateWords[t.status]}</span>
                  ) : (
                    <span className="sr-only">{stateWords[t.status]}: </span>
                  )}
                  {t.title}
                </span>
                {line && (
                  <span className="step-line" data-kind={kind}>
                    {line}
                  </span>
                )}
              </span>
              {meta.length > 0 && <span className="step-meta">{meta.join(' · ')}</span>}
            </>
          )
          return (
            <li className="step" key={t.id} data-step={t.id} data-status={t.status}>
              {detail ? (
                <details>
                  <summary>{row}</summary>
                  <div className="step-detail">{detail(t)}</div>
                </details>
              ) : (
                <div className="step-row">{row}</div>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
