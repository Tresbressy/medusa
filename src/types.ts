import type { Decision } from './decisions'
export const providers = ['Codex', 'Claude Code', 'Antigravity', 'Cursor', 'ChatGPT'] as const
export type Provider = (typeof providers)[number]
export type Limit = { name: string; left: number | null; reset?: number; detail?: string }
// What agent calls cost: dollars as the CLI reports them (Claude Code does; Codex reports tokens only) and tokens.
export type Spent = { usd: number; tokens: number }
export type Probe = {
  installed: boolean
  identity?: string
  limits: Limit[]
  models: string[]
  status: string
  updated: number
}
export type Profile = {
  id: string
  provider: Provider
  label: string
  identity?: string
  model: string
  monitor: boolean
  allowUnknown: boolean
  confirmed?: boolean
  effort?: string
  fallback?: string // the model a run falls back to when this one is busy or unavailable (power.ts)
  power?: Power // the thinking power that picked this profile's model and effort for a run (power.ts)
  browser?: string // for one call: the address of the shared browser's tools (browser-mcp.ts)
}
// How far agents may go without asking (the composer's approval pill), kept per project. Unset reads as 'auto'.
export const accessLevels = ['ask', 'auto', 'full'] as const
export type Access = (typeof accessLevels)[number]
// How strong and costly a run's models are (power.ts), kept per project. Unset reads as 'high'.
export const powers = ['low', 'medium', 'high', 'max'] as const
export type Power = (typeof powers)[number]
// A goal that starts by itself at `at` (epoch ms), and again a day later when `daily`.
export type Schedule = { id: string; goal: string; at: number; daily: boolean }
export type Settings = {
  access?: Access
  power?: Power
  saved?: string[] // goals kept to start again in one tap, newest first
  schedules?: Schedule[]
  enabled: string[]
  lead: string
  test: string
  parallel: number
  reserve: number
}
export const skills = [
  'Architecture',
  'Frontend',
  'Backend',
  'Debugging',
  'Refactoring',
  'Testing',
  'Review',
] as const
export type Skill = (typeof skills)[number]
export type Score = { passed: number; total: number; minutes: number }
export type Task = {
  id: string
  title: string
  files: string[]
  depends: string[]
  check: string
  skill: Skill
  minutes: number
  status: 'queued' | 'running' | 'reviewing' | 'accepted' | 'blocked'
  worker?: string
  reason?: string
  path?: string
  attempts: number
  feedback?: string // the latest failure in the engine's words, kept for the next try's prompt ("Previous feedback")
  // Why the latest attempt ended, as the checklist shows it: '' once a new attempt starts, then the failure or
  // 'Stopped' when the engine itself stopped the step (a stop, a crash, a lead that could not review).
  lastReason?: string
  pin?: string
  diff?: string
  started?: number
  commit?: string
  reviewPending?: string // worker summary of a patch the lead failed to review
  rejected?: string // worker summary of the patch the lead last turned down, which you may approve once
  approved?: boolean // you approved the patch in its worktree: it is accepted without the lead
  // The unfinished change of an agent that ran out of usage partway, applied for the next agent to finish.
  handoff?: { from: string; diff: string }
  relay?: string // the agent whose unfinished change this step's latest attempt picked up
  // Checklist (checklist.ts): who has the step, what it is doing now, and what it delivered.
  agent?: string // human label of the assigned agent, e.g. "Codex" or "Codex · Work"
  step?: string // latest meaningful progress line while running or reviewing
  result?: string // one plain sentence, at most 140 characters, written when the lead accepts the work
  finished?: number // when the step was accepted
}
export type Run = {
  id: string
  root: string
  base: string
  branch: string
  branchBase?: string
  path: string
  goal: string
  settings: Settings
  profiles: Profile[]
  lead: string
  leadAgent?: string // the lead as people read it, with its model and effort ("Claude Code · opus · low")
  tasks: Task[]
  created: number
  status: 'planning' | 'active' | 'paused' | 'blocked' | 'testing' | 'ready' | 'cancelled' | 'merged'
  note: string
  // Set while a run on Ask for approval waits for the user to approve its plan before any worker starts.
  awaiting?: 'plan'
  head: string
  testLog?: string
  review?: string
  pending?: { task: string; sha: string; base: string } // saved before each cherry-pick
  warning?: string // set after planning when the plan takes paths TASKS.md assigns to someone else; never a block
  spent?: Spent // what every agent call of the run cost, added up as the calls finish
  decisions?: Decision[] // what the agents decided for each other (decisions.ts), shared with every later worker
}
export type State = {
  root: string
  profiles: Profile[]
  probes: Partial<Record<Provider, Probe>>
  settings: Settings
  runs: Run[]
  events: { at: number; message: string; run: string }[]
  scores: Record<string, Score>
  history: { provider: Provider; at: number; limits: Limit[]; identity?: string }[]
  refreshing: boolean
  bench?: import('./savings').Bench // the last benchmark (bench.ts), or the one running
  browser?: import('./browser-hub').BrowserState & { on: boolean; visible: boolean } // the shared browser, set by main
}
export const defaults = (profiles: Profile[]): Settings => ({
  access: 'auto',
  power: 'high',
  enabled: profiles.filter((p) => !p.monitor).map((p) => p.id),
  lead: '',
  test: 'Manual review',
  parallel: 4,
  reserve: 10,
})
export const tests = [
  'Manual review',
  'npm test',
  'node --test',
  'python -m pytest',
  'cargo test',
  'go test ./...',
]
export const modelKey = (p: Profile) =>
  [p.provider, p.model || 'Default', p.effort || ''].filter(Boolean).join(' · ')
export const scoreKey = (p: Profile, s: Skill) => modelKey(p) + ' / ' + s
export const remaining = (limits: Limit[]) => {
  const known = limits.flatMap((l) => (l.left === null ? [] : [l.left]))
  return known.length ? Math.min(...known) : null
}
export const percentLeft = (limits: Limit[]) => {
  const left = remaining(limits)
  return left === null ? 'Unknown' : left + '%'
}
export const reasonUnavailable = (p: Profile, q: Probe | undefined, reserve: number) => {
  if (p.monitor || p.provider === 'ChatGPT') return 'Monitor only'
  if (!q?.installed) return 'CLI unavailable'
  if (!p.identity && !p.confirmed) return 'Confirm native profile'
  if (p.identity && p.identity !== q.identity) return 'Switch native account'
  if (!p.identity && q.identity) return 'Link detected account'
  if (['Signed out', 'API billing', 'Usage limit reached'].includes(q.status)) return q.status
  const left = remaining(q.limits)
  if (left !== null && left <= reserve) return 'Quota reserve'
  // Claude Code reports usage only while it works, so waiting for a reading first would block it for good.
  if (
    p.provider !== 'Claude Code' &&
    (left === null || q.limits.some((l) => l.left === null) || Date.now() - q.updated > 300000) &&
    !p.allowUnknown
  )
    return 'Usage unknown'
  return ''
}
// The app's own update: `next` is the version on offer, `percent` the download so far.
export type Update = {
  version: string
  status: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready'
  next?: string
  percent?: number
}
