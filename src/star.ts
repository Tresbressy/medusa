// The one-time "star us" prompt. It appears once, after the first run whose work lands in the user's
// repository (a run turning `merged` while the app is open), and never again after either button.
// The repository address lives here alone so a rename is one line.
import type { Run } from './types'

export const repoUrl = 'https://github.com/Tresbressy/medusa'
export const starKey = 'starPrompt'

// True when some run that was already known turned `merged` between two states. Runs that load already
// merged (history from before this version) don't count, so long-time users are asked at their next merge.
export function firstMerge(before: Pick<Run, 'id' | 'status'>[] | undefined, after: Pick<Run, 'id' | 'status'>[]) {
  if (!before) return false
  const was = new Map(before.map((r) => [r.id, r.status]))
  return after.some((r) => r.status === 'merged' && was.has(r.id) && was.get(r.id) !== 'merged')
}
