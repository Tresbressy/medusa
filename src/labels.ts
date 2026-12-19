// Button labels and progress lines, kept in one place so each says exactly what pressing it does and what is
// happening while it runs. Pure, so tests can check the wording without rendering the app.
import type { Access, Run } from './types'

export type RunOp = 'open' | 'pause' | 'resume' | 'cancel' | 'merge' | 'again'
export type RunAction = { op: RunOp; label: string; busy: string; tone: 'border' | 'danger' | 'primary' }

// The actions a run offers in its current state, in reading order; the one that finishes the run comes last.
export function runActions(r: Pick<Run, 'status' | 'base' | 'awaiting'>): RunAction[] {
  const out: RunAction[] = []
  if (r.base) out.push({ op: 'open', label: 'Open in editor', busy: 'Opening editor', tone: 'border' })
  if (r.status === 'active' || r.status === 'planning')
    out.push({ op: 'pause', label: 'Pause run', busy: 'Pausing run', tone: 'border' })
  if (r.awaiting === 'plan') out.push({ op: 'resume', label: 'Approve plan', busy: 'Starting the plan', tone: 'primary' })
  else if (r.status === 'paused' || r.status === 'blocked')
    out.push({ op: 'resume', label: 'Resume run', busy: 'Resuming run', tone: 'border' })
  if (r.status !== 'merged' && r.status !== 'cancelled')
    out.push({ op: 'cancel', label: 'Cancel run', busy: 'Cancelling run', tone: 'danger' })
  // Merge asks for confirmation in a native dialog first, so its label stays put while that dialog is open.
  if (r.status === 'ready') out.push({ op: 'merge', label: 'Merge changes', busy: 'Merge changes', tone: 'primary' })
  // A finished run's goal, as a new run with today's settings.
  if (r.status === 'merged' || r.status === 'cancelled')
    out.push({ op: 'again', label: 'Run again', busy: 'Starting again', tone: 'border' })
  return out
}

export const refreshLabel = (refreshing: boolean) => (refreshing ? 'Refreshing usage' : 'Refresh usage')

// What the team workspace is doing while an operation runs, instead of a bare "Working".
const teamLines: Record<string, string> = {
  businessPolicy: 'Saving company budget',
  businessAccount: 'Updating monthly allocation',
  businessShare: 'Signing your budget contribution',
  businessInvite: 'Preparing work email invitation',
  businessVerify: 'Submitting email confirmation',
  offer: 'Saving worker offer',
  poolPause: 'Pausing worker offer',
  pauseAll: 'Updating team workspace status',
  approve: 'Approving organization assessment',
  accept: 'Accepting pool task',
  release: 'Releasing pool task',
  patch: 'Exporting tracked git patch',
  answer: 'Submitting task answer',
  review: 'Opening patch in separate worktree',
  autoSync: 'Saving sync preferences',
  lend: 'Updating shared calls',
  get: 'Reading the team workspace',
  sync: 'Syncing the workspace',
  create: 'Creating the workspace',
  join: 'Joining the workspace',
  policy: 'Saving policy and context',
  credentials: 'Saving keys on this PC',
  submit: 'Signing and sending your task',
  member: 'Saving member',
  assess: 'Assessing with Astra Low',
  premium: 'Running the premium call',
  baseline: 'Keeping the Astra Low answer',
  vote: 'Saving your choice',
  archive: 'Archiving the request',
  decline: 'Declining the request',
}
export const teamBusy = (op: string) => teamLines[op] ?? 'Updating the team workspace'

// A task row's assignee and estimate: "Codex · about 12 min", never a bare "· 12m".
export const taskMeta = (provider: string | undefined, minutes: number) =>
  (provider || 'Unassigned') + ' · about ' + minutes + ' min'

// The sidebar's Review count, read aloud as words rather than a bare number.
export const reviewCount = (n: number) => (n === 1 ? '1 run ready to review' : n + ' runs ready to review')

// The composer's approval pill (the phone's copy is in mobile/src/lib.rs).
export const accessTitle = 'How should agents be approved?'
export const accessLabels: Record<Access, { label: string; detail: string }> = {
  ask: { label: 'Ask for approval', detail: 'You approve the plan first; risky work stops' },
  auto: { label: 'Approve for me', detail: 'Only stop what looks unsafe' },
  full: { label: 'Full access', detail: 'Internet and any file on your computer' },
}
