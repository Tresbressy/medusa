import { describe, expect, it } from 'vitest'
import { taskbar } from '../src/taskbar'
import type { Run, Task } from '../src/types'

const t = (status: Task['status']) => ({ id: Math.random().toString(), status }) as Task
const run = (status: Run['status'], tasks: Task[] = [], extra: Partial<Run> = {}) => ({ status, tasks, ...extra }) as Run

describe('taskbar button', () => {
  it('is empty with nothing going on', () => {
    expect(taskbar([])).toEqual({ progress: -1, mode: 'none', title: 'Medusa' })
    expect(taskbar([run('merged', [t('accepted')])]).mode).toBe('none')
  })
  it('fills with the work under way, across every working run', () => {
    const bar = taskbar([run('active', [t('accepted'), t('running')]), run('active', [t('accepted'), t('queued')])])
    expect(bar).toEqual({ progress: 0.5, mode: 'normal', title: 'Medusa · 2 of 4 tasks done' })
  })
  it('moves without a fraction while a run is still planning', () => {
    expect(taskbar([run('planning')])).toMatchObject({ mode: 'indeterminate', title: 'Medusa · planning' })
  })
  it('turns red when a run is stuck, and yellow when one waits for you', () => {
    expect(taskbar([run('active', [t('accepted'), t('running')]), run('blocked')]).mode).toBe('error')
    expect(taskbar([run('blocked')])).toEqual({ progress: 1, mode: 'error', title: 'Medusa · 1 run needs you' })
    expect(taskbar([run('ready'), run('paused', [], { awaiting: 'plan' })])).toEqual({
      progress: 1,
      mode: 'paused',
      title: 'Medusa · 2 waiting for you',
    })
  })
})
