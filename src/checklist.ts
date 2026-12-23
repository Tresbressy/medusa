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

// Who has a step, as people say it: the provider, the profile's own name when it has one, and the model and effort
// when the run chose them ("Codex · Work", "Claude Code · opus · high").
export function agentName(p: (Pick<Profile, 'provider' | 'label'> & { model?: string; effort?: string }) | undefined) {
  if (!p) return undefined
  const label = p.label?.trim()
  const named = label && !/^native$/i.test(label) && label !== p.provider ? [p.provider, label] : [p.provider]
  return [...named, p.model, p.effort].filter(Boolean).join(' · ')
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
// Obvious credentials an agent may echo (a command line, an error, a summary). Every line the checklist sends to the
// desktop, the event log and the phone goes through this, since the phone reads it over plain HTTP.
const secrets: [RegExp, string][] = [
  // NAME=value where the name says what it is (API_KEY, GITHUB_TOKEN, db_password …); with a colon only when the
  // value has a digit, so "the token: refreshHandler" stays readable.
  [/\b([\w.-]*(?:key|token|secret|passw(?:or)?d|pwd|credential)s?)(\s*=\s*)(["']?)[^\s"',;]{8,}\3/gi, '$1$2[redacted]'],
  [/\b([\w.-]*(?:key|token|secret|passw(?:or)?d|pwd|credential)s?)(\s*:\s*)(["']?)(?=[^\s"',;]*\d)[^\s"',;]{8,}\3/gi, '$1$2[redacted]'],
  // An Authorization header's value: long and with a digit or symbol, unlike "Bearer authentication".
  [/\b(Bearer|Basic)\s+(?=[\w.~+/-]*[\d.~+/_-])[\w.~+/-]{16,}=*/g, '$1 [redacted]'],
  [/\bsk-[\w-]{16,}/g, '[redacted]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/g, '[redacted]'],
  [/\bxox[abprs]-[\w-]{10,}/g, '[redacted]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]'],
  [/\bAIza[\w-]{35}/g, '[redacted]'],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, '[redacted]'],
  // user:password@ in a URL.
  [/(\/\/)[^\s/:@]+:[^\s/@]+@/g, '$1[redacted]@'],
]
export function redact(text: string) {
  let s = String(text ?? '')
  for (const [match, put] of secrets) s = s.replace(match, put)
  return s
}

// The line a running step shows for one progress event, or undefined when the event is noise.
export function stepLine(raw: string): string | undefined {
  const s = oneLine(redact(String(raw ?? '')))
  if (!s || noise.test(s)) return
  return clip(capital(bare[s.toLowerCase()] ?? s), STEP_MAX)
}

// A diff, or a line of one: worker summaries often paste their patch, which never belongs in a result. Headers and
// hunk markers are always diff; a line starting with + or - only inside a hunk (after @@) or when what follows the
// sign could not start a sentence ("-  x", "+\tx", a bare sign). "-1 test still fails" is prose, "- Added x" a bullet.
const diffHeader = /^(?:diff --git |index [0-9a-f]+\.\.[0-9a-f]+|@@ .*@@|--- (?:a\/|\/dev\/null)|\+\+\+ (?:b\/|\/dev\/null)|[+-](?:\s{2,}|\t|$))/
const hunkLine = /^(?:[+ -]|\\ No newline)/
const looksLikeDiff = /diff --git|@@ -\d+(?:,\d+)? \+\d+|^[+-]{3} [ab]\//m
function withoutDiff(lines: string[]) {
  let hunk = false
  return lines.filter((line) => {
    if (/^@@ .*@@/.test(line)) hunk = true
    else if (/^diff --git /.test(line)) hunk = false
    else if (hunk && (hunkLine.test(line) || !line.trim())) return false
    else hunk = false
    return !diffHeader.test(line)
  })
}
// A worker summary without any patch pasted into it: the reviewer already gets the patch itself.
export const withoutPatch = (s: string) => withoutDiff(String(s ?? '').split('\n')).join('\n')
// Openers that carry no information on their own.
const empty = /^(?:done|ok|okay|finished|complete|completed|all set|all done|summary|changes|results?|here(?:'s| is) (?:a |the )?summary)\W*$/i

// The sentences worth reading in an agent's free text: no code blocks, no diff lines, no markdown furniture.
function sentences(text: string) {
  const prose = withoutDiff(
    redact(String(text ?? ''))
      .replace(/```[\s\S]*?(?:```|$)/g, '\n')
      .split(/\r?\n/),
  )
    // Markdown headings label the text rather than say what was done.
    .filter((line) => !/^\s*#{1,6}\s/.test(line))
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
  [/^Set in stone:\s*(.*)$/i, (m) => 'It tried to change work you set in stone: ' + m[1]],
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
  const s = oneLine(redact(line)).replace(/^(?:\w*Error|Error):\s*/, '')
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
  // Why the latest attempt ended: `lastReason`, which the engine sets each time it starts ('') or stops a step (older
  // runs saved only `feedback`, which also carries the review notes for the next try). A step waiting for the lead to review it
  // again is a retry too, though its attempt was given back.
  const why = t.lastReason ?? t.feedback
  const retried = t.status === 'queued' && (t.attempts > 0 || t.reviewPending !== undefined) && !!why
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    agent: t.status === 'queued' ? null : agent,
    step: live(t) ? t.step || (t.status === 'reviewing' ? 'The lead is reviewing the change' : 'Starting work') : null,
    result: t.status === 'accepted' ? t.result || resultLine() : null,
    reason: t.status === 'blocked' || retried ? plainReason(why) : null,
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
