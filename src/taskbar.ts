// What the Windows taskbar button shows, so a run can be followed from the corner of your eye: a progress bar for
// the work under way, red when a run is stuck, yellow when one waits for you, and the count in the window title.
import { progress } from './checklist'
import type { Run } from './types'

export type Taskbar = { progress: number; mode: 'none' | 'normal' | 'indeterminate' | 'error' | 'paused'; title: string }

const working = (r: Run) => ['planning', 'active', 'testing'].includes(r.status)

export function taskbar(runs: Run[]): Taskbar {
  const live = runs.filter(working)
  const stuck = runs.filter((r) => r.status === 'blocked')
  const waiting = runs.filter((r) => r.status === 'ready' || r.awaiting === 'plan')
  if (live.length) {
    const sum = live.reduce(
      (a, r) => {
        const p = progress(r)
        return { done: a.done + p.done, total: a.total + p.total }
      },
      { done: 0, total: 0 },
    )
    // Planning has no steps yet: the bar moves without a fraction until it has some.
    if (!sum.total) return { progress: 2, mode: 'indeterminate', title: 'Medusa · planning' }
    return {
      progress: sum.done / sum.total,
      mode: stuck.length ? 'error' : 'normal',
      title: `Medusa · ${sum.done} of ${sum.total} tasks done`,
    }
  }
  if (stuck.length) return { progress: 1, mode: 'error', title: `Medusa · ${stuck.length} ${stuck.length === 1 ? 'run needs' : 'runs need'} you` }
  if (waiting.length)
    return { progress: 1, mode: 'paused', title: `Medusa · ${waiting.length} waiting for you` }
  return { progress: -1, mode: 'none', title: 'Medusa' }
}
