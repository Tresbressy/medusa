// The run checklist: each planned task is one step. The orchestrator (engine.ts) fills in who has a step, a live
// progress line while it runs, a one-sentence result once the lead accepts it and, for a blocked step, why. These
// helpers are pure so the engine, the phone snapshot (remote.ts) and the desktop view share one wording.
import type { Profile, Run, Task } from './types'

export const RESULT_MAX = 140
const STEP_MAX = 80

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
// Cut at a word boundary so the text, ellipsis included, fits in `max` characters.
export function clip(s: string, max: number) {
  if (s.length <= max) return s
  const cut = s.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return (space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '') + '…'
}
const capital = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

// Who has a step, as people say it: the provider, plus the profile's own name when it has one ("Codex · Work").
export function agentName(p: Pick<Profile, 'provider' | 'label'> | undefined) {
  if (!p) return undefined
  const label = p.label?.trim()
  return label && !/^native$/i.test(label) && label !== p.provider ? p.provider + ' · ' + label : p.provider
}

// Progress lines from the agent CLIs (providers.ts `activity`) that say nothing about the work itself.
const noise = /^(usage updated|working|reasoning|thinking|agent message|error|item|turn \w+)$/i
// Older CLIs and unknown items arrive as a bare item type ("command execution"); say what it means.
const bare: Record<string, string> = {
  'command execution': 'Running a command',
  'file change': 'Editing files',
  'web search': 'Searching the web',
  'mcp tool call': 'Using a tool',
  'todo list': 'Planning the steps',
}
// The line a running step shows for one progress event, or undefined when the event is noise.
export function stepLine(raw: string): string | undefined {
  const s = oneLine(String(raw ?? ''))
  if (!s || noise.test(s)) return
  return clip(capital(bare[s.toLowerCase()] ?? s), STEP_MAX)
}

// A diff, or a line of one: worker summaries often paste their patch, which never belongs in a result.
const diffLine = /^(?:diff --git |index [0-9a-f]+\.\.[0-9a-f]+|@@ .*@@|--- (?:a\/|\/dev\/null)|\+\+\+ (?:b\/|\/dev\/null)|[+-](?:\S|\s{2,}|\t|$))/
const looksLikeDiff = /diff --git|@@ -\d+(?:,\d+)? \+\d+|^[+-]{3} [ab]\//m
// Openers that carry no information on their own.
const empty = /^(?:done|ok|okay|finished|complete|completed|all set|all done|summary|changes|results?|here(?:'s| is) (?:a |the )?summary)\W*$/i

// The sentences worth reading in an agent's free text: no code blocks, no diff lines, no markdown furniture.
function sentences(text: string) {
  const prose = String(text ?? '')
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .split(/\r?\n/)
    // Diff lines, and markdown headings, which label the text rather than say what was done.
    .filter((line) => !diffLine.test(line) && !/^\s*#{1,6}\s/.test(line))
    .map((line) =>
      line
        .replace(/^\s*(?:#{1,6}\s+|>\s*|(?:[-*•]|\d+[.)])\s+)+/, '')
        .replace(/\*\*|__|`/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .trim(),
    )
    // A bare heading such as "Summary:" introduces the text; it is not the result.
    .filter((line) => line && !/^[\w ]{1,30}:$/.test(line) && !empty.test(line))
    .join(' ')
  return oneLine(prose)
    .replace(/^(?:summary|result|changes|done)\s*[:—-]\s*/i, '')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.trim())
    .filter((s) => s && !empty.test(s) && !looksLikeDiff.test(s))
}

// One plain sentence, at most 140 characters, saying what an accepted step delivered: the worker's own summary
// first, the lead's review second. Never a diff.
export function resultLine(...texts: (string | undefined)[]) {
  for (const text of texts) {
    const first = sentences(text || '')[0]
    if (!first) continue
    const line = clip(capital(first), RESULT_MAX)
    return /[.!?…]$/.test(line) || line.length >= RESULT_MAX ? line : line + '.'
  }
  return 'Done and accepted by the lead.'
}

// Engine failures as a person would say them. The engine's own wording stays in `feedback` for the details view.
const reasons: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Review:\s*(.*)$/i, (m) => 'The lead turned it down: ' + (m[1] || 'no reason given')],
  [/^Outside task ownership:\s*(.*)$/i, (m) => 'It changed files outside its paths: ' + m[1]],
  [/^No changes to review/i, () => 'The agent made no changes.'],
  [/^Changes differ from reviewed patch/i, () => 'Its files changed after the review.'],
  [/^Worker changed Git history/i, () => 'The agent changed Git history.'],
  [/^Large, binary or linked changes/i, () => 'The change is too large or binary to review automatically.'],
  [/^Timed out/i, () => 'The agent ran out of time.'],
  [/^Stopped$/i, () => 'Stopped before it finished.'],
  [/^Output too large/i, () => 'The agent printed more output than Medusa reads.'],
  [/^Agent returned no final response/i, () => 'The agent finished without a summary.'],
  [/^Lead returned an invalid review/i, () => 'The lead answered without a verdict; it will review again.'],
]
export function plainReason(feedback: string | undefined) {
  const line = String(feedback ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean)
  if (!line) return 'Stopped before it finished.'
  const s = oneLine(line).replace(/^(?:\w*Error|Error):\s*/, '')
  for (const [match, say] of reasons) {
    const m = s.match(match)
    if (m) return clip(say(m), RESULT_MAX)
  }
  return clip(capital(s), RESULT_MAX)
}

export type Step = {
  id: string
  title: string
  status: Task['status']
  agent: string | null
  step: string | null
  result: string | null
  reason: string | null
  finished: number | null
  attempts: number
  started: number | null
}
const live = (t: Task) => t.status === 'running' || t.status === 'reviewing'

// One checklist row: each field is null when it does not apply to the step's state, so a client never shows a
// stale progress line under a finished step or an old reason under a retried one.
export function step(run: Pick<Run, 'profiles'>, t: Task): Step {
  const agent = t.agent ?? agentName(run.profiles.find((p) => p.id === t.worker)) ?? null
  const retried = t.status === 'queued' && t.attempts > 0 && !!t.feedback
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    agent: t.status === 'queued' ? null : agent,
    step: live(t) ? t.step || (t.status === 'reviewing' ? 'The lead is reviewing the change' : 'Starting work') : null,
    result: t.status === 'accepted' ? t.result || resultLine() : null,
    reason: t.status === 'blocked' || retried ? plainReason(t.feedback) : null,
    finished: t.status === 'accepted' ? (t.finished ?? null) : null,
    attempts: t.attempts,
    started: t.started ?? null,
  }
}
export const progress = (run: Pick<Run, 'tasks'>) => ({
  done: run.tasks.filter((t) => t.status === 'accepted').length,
  total: run.tasks.length,
})
export const progressLabel = ({ done, total }: { done: number; total: number }) =>
  total ? done + ' of ' + total + ' done' : 'No steps yet'
