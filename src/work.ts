import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { command, locate } from './providers'
import {
  skills,
  remaining,
  reasonUnavailable,
  scoreKey,
  tests,
  type Run,
  type State,
  type Task,
  type Skill,
} from './types'
export const git = (cwd: string, ...args: string[]) =>
  command(
    'git.exe',
    ['-c', 'core.hooksPath=NUL', '-c', 'core.quotePath=false', ...args],
    cwd,
    undefined,
    '',
    120000,
  )
export const head = async (path: string) => (await git(path, 'rev-parse', 'HEAD')).trim()
export async function clean(path: string) {
  if (await git(path, 'status', '--porcelain', '--untracked-files=normal'))
    throw Error('Commit or stash pending changes in ' + path)
}
// What the planner reads of AGENTS.md (rules) and TASKS.md (shared work). Long files are normal, so they are never
// refused: past the budget each keeps its start and end around a "[trimmed N characters]" marker, AGENTS.md first.
export const RULES_BUDGET = 40000
// TASKS.md keeps at least this share of the budget when AGENTS.md alone would fill it.
const TASKS_SHARE = 0.25
export type Rules = { text: string; notes: string[] }
// The start of a long file usually holds its current work and the end its latest additions: keep both, on whole lines.
export function trim(s: string, limit: number) {
  if (s.length <= limit) return s
  const mark = (n: number) => '\n[trimmed ' + n + ' characters]\n'
  const keep = Math.max(0, limit - mark(s.length).length)
  let start = s.slice(0, Math.ceil((keep * 2) / 3))
  let end = s.slice(s.length - (keep - start.length))
  const line = start.lastIndexOf('\n')
  if (line > start.length / 2) start = start.slice(0, line)
  const next = end.indexOf('\n')
  if (next >= 0 && next < end.length / 2) end = end.slice(next + 1)
  return start + mark(s.length - start.length - end.length) + end
}
export function rules(root: string, budget = RULES_BUDGET): Rules {
  const read = (name: string) => {
    const path = join(root, name)
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  }
  const files = ['AGENTS.md', 'TASKS.md'].map((name) => ({ name, s: read(name) }))
  const [agents, tasks] = files
  // Each section's heading line counts against the budget too.
  const room = Math.max(0, budget - files.reduce((n, f) => n + (f.s ? f.name.length + 2 : 0), 0))
  const agentRoom = Math.min(agents.s.length, tasks.s ? Math.max(room - tasks.s.length, Math.floor(room * (1 - TASKS_SHARE))) : room)
  const limits = [agentRoom, room - Math.min(agents.s.length, agentRoom)]
  const notes: string[] = []
  const text = files
    .map((f, i) => {
      if (!f.s) return ''
      const kept = trim(f.s, limits[i])
      if (kept !== f.s)
        notes.push(f.name + ' trimmed to ' + kept.length + ' of ' + f.s.length + ' characters for planning')
      return f.name + '\n' + kept
    })
    .filter(Boolean)
    .join('\n')
  return { text, notes }
}
export const parse = (s: string) =>
  JSON.parse(
    s
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, ''),
  )
function owns(scope: string, f: string) {
  return f.toLowerCase() === scope.toLowerCase() || f.toLowerCase().startsWith(scope.toLowerCase() + '/')
}
export function plan(text: string): Task[] {
  const data = parse(text).tasks
  if (!Array.isArray(data) || !data.length || data.length > 24) throw Error('Expected 1–24 tasks')
  const seen = new Set<string>(),
    paths: string[] = []
  return data.map((d) => {
    if (
      typeof d.id !== 'string' ||
      !/^t([1-9]|1\d|2[0-4])$/.test(d.id) ||
      seen.has(d.id) ||
      !Array.isArray(d.depends) ||
      !d.depends.every((v: unknown) => typeof v === 'string' && seen.has(v))
    )
      throw Error('Invalid dependency order')
    if (
      !skills.includes(d.skill) ||
      typeof d.title !== 'string' ||
      !d.title.trim() ||
      typeof d.check !== 'string' ||
      !d.check.trim() ||
      !Array.isArray(d.files) ||
      !d.files.length
    )
      throw Error('Incomplete task ' + d.id)
    seen.add(d.id)
    for (const f of d.files) {
      if (
        typeof f !== 'string' ||
        /[\\:*?"<>|\x00-\x1f]/.test(f) ||
        f.split('/').some((x) => !x || /[. ]$/.test(x) || x.toLowerCase() === '.git') ||
        paths.some((x) => owns(f, x) || owns(x, f))
      )
        throw Error('Unsafe or overlapping ownership: ' + f)
      paths.push(f)
    }
    return {
      id: d.id,
      title: d.title,
      files: d.files,
      skill: d.skill,
      check: d.check,
      depends: d.depends,
      minutes: Math.max(1, Math.min(480, Math.round(Number(d.minutes) || 20))),
      status: 'queued',
      attempts: 0,
    }
  })
}
export function ranked(state: State, run: Run, skill: Skill, busy: string[] = [], lead = false) {
  const scores = state.scores
  return run.profiles
    .filter(
      (p) =>
        run.settings.enabled.includes(p.id) &&
        !busy.includes(p.provider) &&
        !reasonUnavailable(p, state.probes[p.provider], run.settings.reserve),
    )
    .map((p) => {
      const score = scores[scoreKey(p, skill)]
      const stats = skills.map((s) => scores[scoreKey(p, s)]).filter(Boolean)
      const rate = (passed: number, total: number) => (passed + 2) / (total + 4)
      const fit = rate(score?.passed || 0, score?.total || 0)
      const reliability = rate(
        stats.reduce((n, s) => n + s.passed, 0),
        stats.reduce((n, s) => n + s.total, 0),
      )
      const load = run.tasks
        .filter((t) => t.worker === p.id && t.status === 'accepted')
        .reduce((n, t) => n + t.minutes, 0)
      const left = remaining(state.probes[p.provider]!.limits)
      const speed = score ? 1 / (1 + score.minutes / score.total / 20) : 0.5
      const review = scores[scoreKey(p, 'Review')]
      const points = lead
        ? 50 * fit + 50 * rate(review?.passed || 0, review?.total || 0)
        : 40 * fit + 20 * reliability + (15 * (left ?? 50)) / 100 + 15 / (1 + load / 30) + 10 * speed
      return {
        p,
        points,
        why:
          skill +
          ' fit ' +
          Math.round(100 * fit) +
          '% · ' +
          (left === null ? 'quota unknown' : left + '% left') +
          ' · ' +
          load +
          ' min assigned',
      }
    })
    .sort((a, b) => b.points - a.points)
}
export async function inspect(task: Task, base: string) {
  const path = task.path!
  if ((await head(path)) !== base) throw Error('Worker changed Git history')
  await git(path, 'add', '-A', '--', '.')
  const files = (await git(path, 'diff', '--cached', '--no-renames', '--name-only', '-z'))
    .split('\0')
    .filter(Boolean)
  if (!files.length) throw Error('No changes to review')
  const outside = files.filter((f) => !task.files.some((scope) => owns(scope, f)))
  if (outside.length) throw Error('Outside task ownership: ' + outside.join(', '))
  const patch = await git(path, 'diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames')
  if (patch.length > 60000 || /^(Binary files |new file mode (120000|160000))/m.test(patch))
    throw Error('Large, binary or linked changes require manual inspection')
  await git(path, 'diff', '--cached', '--check')
  return patch
}
export async function commit(task: Task, base: string) {
  if ((await inspect(task, base)) !== task.diff) throw Error('Changes differ from reviewed patch')
  await git(
    task.path!,
    '-c',
    'user.name=Medusa',
    '-c',
    'user.email=medusa@localhost',
    'commit',
    '--no-gpg-sign',
    '-m',
    task.title.slice(0, 160),
  )
  return head(task.path!)
}
export async function integrate(run: Run, sha: string, signal?: AbortSignal) {
  await clean(run.path)
  if ((await head(run.path)) !== run.head) throw Error('Integration branch changed')
  signal?.throwIfAborted()
  await git(
    run.path,
    '-c',
    'user.name=Medusa',
    '-c',
    'user.email=medusa@localhost',
    'cherry-pick',
    '--no-gpg-sign',
    sha,
  )
  run.head = await head(run.path)
}
const patchId = async (path: string, sha: string) =>
  (
    await command('git.exe', ['patch-id', '--stable'], path, undefined, await git(path, 'diff', '--no-ext-diff', '--no-textconv', sha + '^', sha))
  ).split(' ')[0]
// After a crash: the HEAD of a cherry-pick of run.pending that landed, '' if it never landed.
export async function recover(run: Run) {
  const p = run.pending!,
    now = await head(run.path)
  if (now === p.base) return ''
  const parent = (await git(run.path, 'log', '-1', '--format=%P', now)).trim()
  const id = parent === p.base && (await patchId(run.path, now))
  if (id && id === (await patchId(run.path, p.sha))) return now
  throw Error(
    `Integration branch ${run.branch} is at ${now.slice(0, 12)}, not at ${p.base.slice(0, 12)} or a cherry-pick of task ${p.task} commit ${p.sha.slice(0, 12)} on it. Inspect git log in ${run.path} and fix the branch yourself, or cancel the run.`,
  )
}
export async function verify(run: Run, signal: AbortSignal) {
  const name = run.settings.test
  if (!tests.includes(name)) throw Error('Invalid check')
  if (name === tests[0]) return 'Manual review selected. No project test command executed.'
  if (name === 'npm test')
    return command(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm test'], run.path, signal)
  const [file, ...args] = name.split(' '),
    bin = locate(file)
  if (!bin) throw Error('Missing test tool: ' + file)
  return command(bin.file, [...bin.args, ...args], run.path, signal)
}
