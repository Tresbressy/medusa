import type { Decision } from './decisions'
// The agents every install lists. The others (agents.ts) get a profile once the person adds them.
export const coreProviders = ['Codex', 'Claude Code', 'Antigravity', 'Cursor', 'ChatGPT', 'Open model'] as const
export const moreProviders = [
  'OpenCode',
  'Gemini CLI',
  'Qwen Code',
  'Kilo Code',
  'Kimi Code',
  'Cline',
  'GitHub Copilot',
  'Goose',
  'Kiro',
  'Auggie',
  'Factory Droid',
  'Junie',
  'Mistral Vibe',
  'Grok Build',
  'Qoder',
  'OpenHands',
  'Other agent',
] as const
export const providers = [...coreProviders, ...moreProviders] as const
export type MoreProvider = (typeof moreProviders)[number]
export type Provider = (typeof providers)[number]
export type Limit = { name: string; left: number | null; reset?: number; detail?: string }
// What agent calls cost: dollars as the CLI reports them (Claude Code does; Codex reports tokens only) and tokens.
// `tokens` is everything the CLI counted. The parts split it for measuring savings: `input` is input sent at full price,
// `cacheRead` input served from the prompt cache (cheap), `cacheWrite` input written to it, `output` includes thinking.
// The parts are unset when the CLI does not report them (Antigravity).
export type Spent = { usd: number; tokens: number; input?: number; output?: number; cacheRead?: number; cacheWrite?: number; calls?: number }
// Adds one reading to a running total; parts a reading leaves out stay as they were.
export function addSpent(a: Spent | undefined, b: Spent): Spent {
  const out: Spent = { usd: (a?.usd ?? 0) + b.usd, tokens: (a?.tokens ?? 0) + b.tokens, calls: (a?.calls ?? 0) + (b.calls ?? 0) }
  for (const k of ['input', 'output', 'cacheRead', 'cacheWrite'] as const)
    if (a?.[k] !== undefined || b[k] !== undefined) out[k] = (a?.[k] ?? 0) + (b[k] ?? 0)
  return out
}
// Who a call worked for: the lead planning or reviewing, or a worker doing a task.
export type CallRole = 'plan' | 'work' | 'review'
export type Probe = {
  installed: boolean
  identity?: string
  limits: Limit[]
  models: string[]
  status: string
  updated: number
}
// Open model shows only once a friend's PC or a team key is connected (open-models.ts).
export const offered = (provider: Provider, probes: State['probes']) =>
  provider !== 'Open model' || (!!probes[provider] && probes[provider]!.status !== 'Not connected')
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
  files?: string // for one call: the folder of the run's attached files, which a worker may read (providers.ts)
  plain?: boolean // for one call: without Medusa's token-saving flags, after the CLI refused them (providers.ts)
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
  handoff?: { from: string; diff: string; why?: string } // why: the review that turned the change down, if it was
  relay?: string // the agent whose unfinished change this step's latest attempt picked up
  stopped?: string[] // the stones (stone.ts) this step's latest attempt ran into
  relayFix?: boolean // that change was one the review turned down, not one cut off by a usage limit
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
  // 'team' when the goal is a teammate's plan from the Team workspace: it and any run again always ask for approval.
  from?: 'team'
  by?: string // the connected app that asked for the run (connect.ts)
  head: string
  testLog?: string
  review?: string
  pending?: { task: string; sha: string; base: string } // saved before each cherry-pick
  warning?: string // set after planning when the plan takes paths TASKS.md assigns to someone else; never a block
  spent?: Spent // what every agent call of the run cost, added up as the calls finish
  spentBy?: Partial<Record<CallRole, Spent>> // the same, split by what the calls were for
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
  race?: import('./race').Race // the last race between two agents (racing.ts), or the one running
  connect?: { on: boolean; apps: import('./connect').ConnectedApp[] } // apps that use Medusa over MCP, set by main
  stones?: import('./stone').Stone[] // the selected repository's work set in stone, newest first (stone.ts)
  browser?: import('./browser-hub').BrowserState & { on: boolean; visible: boolean } // the shared browser, set by main
}
export const defaults = (profiles: Profile[]): Settings => ({
  access: 'auto',
  power: 'high',
  enabled: profiles.filter((p) => !p.monitor).map((p) => p.id),
  lead: '',
  test: 'Manual review',
  parallel: 3, // more than 2 or 3 workers mostly adds token cost; the plan still allows more (plan.ts)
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
  if (q?.status === 'Not connected') return q.status
  if (!q?.installed) return 'CLI unavailable'
  if (!p.identity && !p.confirmed) return 'Confirm native profile'
  if (p.identity && p.identity !== q.identity) return 'Switch native account'
  if (!p.identity && q.identity) return 'Link detected account'
  if (['Signed out', 'API billing', 'Usage limit reached', 'Offline', 'Access removed', 'Nothing shared'].includes(q.status)) return q.status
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
