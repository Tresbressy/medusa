// Destinations, the types the renderer modules share, and pure run selectors. No React state and no browser access.
import {
  MessageSquare,
  ListChecks,
  Boxes,
  Users,
  GitPullRequest,
  ChartNoAxesCombined,
  Layers,
  Network,
  Monitor,
  History as HistoryIcon,
  Globe,
  Plug,
  Stone,
  type LucideIcon,
} from 'lucide-react'
import { progress, progressLabel } from './checklist'
import type { Profile, Run, State } from './types'

export type Place = 'Chat' | 'Tasks' | 'Outputs' | 'Desktop'
export type DesktopPage = 'Agents' | 'Accounts' | 'Connections' | 'Browser' | 'Set in stone' | 'History' | 'Intelligence' | 'Team settings' | 'Team workspace'
export type Page = Place | DesktopPage

export type ModalName = '' | 'profile' | 'config' | 'start' | 'phone' | 'schedule' | 'shortcuts' | 'share' | 'shareRace'
export type MenuName = '' | 'more' | 'tools' | 'access' | 'power'
export type PanelMode = '' | 'nav' | 'settings'

export type Send = (op: string, data?: unknown) => Promise<boolean>
export type Navigate = (page: Page) => void
export type OpenRun = (id: string, source?: HTMLElement) => void
export type DraftGoal = (text?: string) => void
export type EditProfile = (profile?: Profile) => void

export type RunOrigin = {
  page: Page
  id: string
  scrollTop: number
  source?: HTMLElement
}

export type RunProps = {
  run: Run
  state: State
  send: Send
  pending: string
  setPending: (value: string) => void
}

// The four places in the sidebar, in order.
export const places: { name: Place; icon: LucideIcon; blurb: string }[] = [
  { name: 'Chat', icon: MessageSquare, blurb: 'Plan, delegate and review work across your coding agents.' },
  { name: 'Tasks', icon: ListChecks, blurb: 'Runs that need you, and every run in this repository.' },
  { name: 'Outputs', icon: GitPullRequest, blurb: 'Inspect changes and test results before merging.' },
  { name: 'Desktop', icon: Monitor, blurb: 'Agents, accounts and settings on this PC.' },
]
// Every destination, for headings and the command palette: the four places, then the Desktop pages.
export const destinations: { name: Page; icon: LucideIcon; blurb: string }[] = [
  ...places,
  { name: 'Agents', icon: Boxes, blurb: 'Manage your worker pool and inspect current assignments.' },
  { name: 'Accounts', icon: Users, blurb: 'Connect native profiles and track subscription limits.' },
  { name: 'Connections', icon: Plug, blurb: 'Use Medusa from your editor, and add more agents to your runs.' },
  { name: 'Browser', icon: Globe, blurb: 'The web page your agents share, and the tokens it saved.' },
  { name: 'Set in stone', icon: Stone, blurb: 'Finished work that no agent can change.' },
  { name: 'History', icon: HistoryIcon, blurb: 'Past runs, time taken and agent calls per provider.' },
  { name: 'Intelligence', icon: ChartNoAxesCombined, blurb: 'Performance measured from your local runs.' },
  { name: 'Team settings', icon: Layers, blurb: 'Share project decisions and manage organization spending.' },
  { name: 'Team workspace', icon: Network, blurb: 'Share worker capacity, lend calls and route team tasks.' },
]
export const desktopPages = (team: boolean): DesktopPage[] => [
  'Agents',
  'Accounts',
  'Connections',
  'Browser',
  'Set in stone',
  'History',
  'Intelligence',
  ...(team ? (['Team settings', 'Team workspace'] as const) : []),
]
export const placeFor = (page: Page): Place => places.find((p) => p.name === page)?.name ?? 'Desktop'

export const folder = (p: string) => p.split(/[\\/]/).pop()

export const isWorking = (run: Run) => ['planning', 'active', 'testing'].includes(run.status)
const newest = (a: Run, b: Run) => b.created - a.created
// Runs that wait on the user first (blocked, ready, paused), then the ones working; newest first within each.
const rank = (run: Run) => (isWorking(run) ? 3 : ['blocked', 'ready', 'paused'].indexOf(run.status))
export const importantRuns = (runs: Run[]) =>
  runs.filter((r) => rank(r) >= 0).sort((a, b) => rank(a) - rank(b) || newest(a, b))
// What runs made: ready or merged, and any other that was not cancelled and has a result, a diff or a test log.
export const outputRuns = (runs: Run[]) =>
  runs
    .filter(
      (r) =>
        ['ready', 'merged'].includes(r.status) ||
        (r.status !== 'cancelled' && (!!r.testLog || r.tasks.some((t) => t.result || t.diff))),
    )
    .sort((a, b) => +(b.status === 'ready') - +(a.status === 'ready') || newest(a, b))
// Whether every word typed is in the run's goal, branch, status, step titles or results (case ignored).
export function matchesRun(run: Run, query: string) {
  const text = [run.goal, run.branch, run.status, ...run.tasks.flatMap((t) => [t.title, t.result ?? ''])]
    .join('\n')
    .toLowerCase()
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
}
// A run's state in words; a run's state is never carried by its mark alone.
export const statusWords: Record<Run['status'], string> = {
  active: 'Working',
  planning: 'Planning',
  testing: 'Testing',
  paused: 'Paused',
  blocked: 'Blocked',
  ready: 'Ready to merge',
  merged: 'Merged',
  cancelled: 'Cancelled',
}
// Home's greeting by local hour, on the phone's boundaries: morning from 05:00, afternoon from 12:00, evening from 17:00.
export const greeting = (hour: number) =>
  hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 17 ? 'Good afternoon' : 'Good evening'
// The project's live line: the open run's state, else how many runs are working.
export function projectStatus(runs: Run[], opened?: Run) {
  if (opened) return opened.status === 'active' ? progressLabel(progress(opened)) : statusWords[opened.status]
  const working = runs.filter(isWorking).length
  return working ? working + (working === 1 ? ' run working' : ' runs working') : 'Idle'
}
