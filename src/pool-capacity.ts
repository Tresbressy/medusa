import type { Job } from './team'

export function poolLoad(jobs: Job[]) {
  const workers = new Map<string, { active: number; reserved: number }>()
  for (const { worker, stage } of jobs) {
    if (!worker || (stage !== 'Offered' && stage !== 'Accepted')) continue
    const load = workers.get(worker) ?? { active: 0, reserved: 0 }
    load.active++
    // Acceptance already counts toward the daily contribution total.
    if (stage === 'Offered') load.reserved++
    workers.set(worker, load)
  }
  return workers
}
