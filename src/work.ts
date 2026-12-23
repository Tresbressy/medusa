import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { command, locate } from './providers'
import { canLead } from './agents'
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
export const dirty = async (path: string) => !!(await git(path, 'status', '--porcelain', '--untracked-files=normal'))
export async function clean(path: string) {
  if (await dirty(path)) throw Error('Commit or stash pending changes in ' + path)
}
// What the planner reads of AGENTS.md (rules) and TASKS.md (shared work). Long files are normal, so they are never
// refused: past the budget each keeps its start and end around a "[trimmed N characters]" marker, AGENTS.md first.
// 12k keeps the rules and current assignments; the planner can read the files for the rest (the prompt says so).
export const RULES_BUDGET = 12000
// TASKS.md is mostly a log of finished work, so it gets no more than this. When it is cut, part of that goes to a
// line for every path it gives to an owner: what the planner needs from it, wherever in the file it stands.
export const TASKS_BUDGET = 4000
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
// `loaded`: the lead's CLI reads AGENTS.md by itself, so only its size counts here and its text isn't sent twice.
export function rules(root: string, budget = RULES_BUDGET, loaded = false): Rules {
  const read = (name: string) => {
    const path = join(root, name)
    return existsSync(path) ? readFileSync(path, 'utf8') : ''
  }
  const files = ['AGENTS.md', 'TASKS.md'].map((name) => ({ name, s: read(name) }))
  const [agents, tasks] = files
  // Each section's heading line counts against the budget too.
  const room = Math.max(0, budget - files.reduce((n, f) => n + (f.s ? f.name.length + 2 : 0), 0))
  const agentRoom = Math.min(agents.s.length, tasks.s ? Math.max(room - tasks.s.length, Math.floor(room * (1 - TASKS_SHARE))) : room)
  const limits = [agentRoom, Math.min(TASKS_BUDGET, room - Math.min(agents.s.length, agentRoom))]
  const notes: string[] = []
  const text = files
    .map((f, i) => {
      if (!f.s || (loaded && f === agents)) return ''
      const own = f === tasks && f.s.length > limits[i] ? owners(f.s, limits[i] / 2) : ''
      const kept = trim(f.s, limits[i] - own.length)
      if (kept !== f.s)
        notes.push(f.name + ' trimmed to ' + kept.length + ' of ' + f.s.length + ' characters for planning')
      return f.name + '\n' + kept + own
    })
    .filter(Boolean)
    .join('\n')
  return { text, notes }
}
// The repository's files for the planner, one line per folder so a long path is written once: "src/ a.ts, b.ts".
// Pictures, fonts and the like are counted, not listed. When it is still too long, the longest folders become a count
// ("icons/ 54 files"), so the planner always sees every folder of the repository, never only the first ones by name.
const asset = /\.(?:png|jpe?g|gif|webp|ico|icns|svg|woff2?|ttf|otf|mp[34]|wav|mov|webm|pdf|zip|gz|snap|map)$/i
export function tree(listing: string, limit: number) {
  const folders = new Map<string, string[]>()
  for (const f of listing.split('\n').filter(Boolean)) {
    const at = f.lastIndexOf('/') + 1
    const dir = f.slice(0, at)
    folders.set(dir, [...(folders.get(dir) ?? []), f.slice(at)])
  }
  const lines = [...folders].map(([dir, names]) => {
    const media = names.filter((n) => asset.test(n)).length
    const shown = media > 2 ? names.filter((n) => !asset.test(n)) : names
    const short = `${dir || './'} ${names.length} files`
    return { full: `${dir || './'} ${[...shown, ...(media > 2 ? [`${media} media files`] : [])].join(', ')}`, short, cut: false }
  })
  const size = () => lines.reduce((n, l) => n + (l.cut ? l.short : l.full).length + 1, 0)
  let over = size() - limit
  for (const l of [...lines].sort((a, b) => b.full.length - a.full.length)) {
    if (over <= 0) break
    if (l.full.length <= l.short.length) continue
    l.cut = true
    over -= l.full.length - l.short.length
  }
  const text = lines.map((l) => (l.cut ? l.short : l.full)).join('\n')
  if (text.length <= limit) return text
  const kept = text.slice(0, text.lastIndexOf('\n', limit) + 1)
  return `${kept}[${text.slice(kept.length).split('\n').length} more folders not listed; use Glob to find them]`
}
// Paths TASKS.md gives to an owner. Two shapes are read, nothing else, so a free-form TASKS.md yields nothing:
// a Markdown table with an Owner (or Assignee) column and a Files (or Paths) column, and a line that names an owner
// ("Owner: Ana", "owned by Ana", "assigned to Ana") next to `backticked/paths`. Work marked done is left out.
export type Assignment = { owner: string; paths: string[] }
const finished = /\b(?:done|merged|complete|completed|finished|closed)\b|\[x\]|\u2705/iu
const nobody = /^(?:medusa|me|you|anyone|any|unassigned|none|nobody|tbd|n\/a|-+|—)$/i
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
const plain = (s: string) => s.replace(/[*_`]/g, '').trim()
function pathsIn(text: string, loose: boolean) {
  // `src/a.ts`, `lib`… no: a path has a slash or an extension, and is not a CSS class (`.card`) or a command.
  const looks = (p: string) =>
    /^[\w@.\-/*]+$/.test(p) && !p.startsWith('/') && (p.includes('/') || (/\.\w{1,8}$/.test(p) && !p.startsWith('.')))
  const ticked = [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim())
  const found = ticked.length || !loose ? ticked : text.split(/[,\s]+/).map(plain)
  return found
    .map((p) => p.replace(/^\.\//, ''))
    .filter(looks)
    .map((p) => p.replace(/\/+$/, ''))
    .filter(Boolean)
}
export function assignments(text: string): Assignment[] {
  const out: Assignment[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // A table: header, separator, rows.
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || '')) {
      const head = cells(line).map((c) => plain(c).toLowerCase())
      const owner = head.findIndex((c) => /^(?:owners?|assignees?|assigned to)$/.test(c))
      const files = head.findIndex((c) => /^(?:files?|paths?|file paths?|owns)$/.test(c))
      const status = head.findIndex((c) => c === 'status')
      i += 2
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
        if (owner < 0 || files < 0) continue
        const row = cells(lines[i])
        const who = plain(row[owner] || '')
        if (!who || nobody.test(who) || (status >= 0 && finished.test(row[status] || ''))) continue
        const paths = pathsIn(row[files] || '', true)
        if (paths.length) out.push({ owner: who, paths })
      }
      i--
      continue
    }
    const who = line.match(/\b(?:owner|assignee)\s*[:=]\s*\**(@?[A-Za-z][\w.-]*)|\b(?:owned by|assigned to)\s+\**(@?[A-Za-z][\w.-]*)/i)
    const name = who && (who[1] || who[2])
    if (!name || nobody.test(name) || finished.test(line)) continue
    const paths = pathsIn(line, false)
    if (paths.length) out.push({ owner: name, paths })
  }
  return out
}
// Planned paths that TASKS.md assigns to someone else, as "t2 src/a.ts (Ana)": a warning, never a block. A path the
// objective names is the objective asking for it.
export function claimed(root: string, tasks: Pick<Task, 'id' | 'files'>[], goal = '') {
  const path = join(root, 'TASKS.md')
  if (!existsSync(path)) return []
  const lower = goal.toLowerCase()
  const glob = (g: string) =>
    new RegExp('^' + g.toLowerCase().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*') + '$')
  const clash = (a: string, f: string) => {
    if (!a.includes('*')) return owns(a, f) || owns(f, a)
    const fixed = a.slice(0, a.indexOf('*')).replace(/\/[^/]*$/, '')
    return glob(a).test(f.toLowerCase()) || (!!fixed && owns(f, fixed))
  }
  const found: string[] = []
  for (const { owner, paths } of assignments(readFileSync(path, 'utf8')))
    for (const a of paths) {
      if (lower.includes(a.toLowerCase())) continue
      for (const t of tasks)
        for (const f of t.files)
          if (clash(a, f)) {
            const say = t.id + ' ' + f + ' (' + owner + ')'
            if (!found.includes(say)) found.push(say)
          }
    }
  return found.length > 5 ? [...found.slice(0, 5), 'and ' + (found.length - 5) + ' more'] : found
}
// Who has which paths in the whole of a TASKS.md that is sent trimmed, one line per owner.
function owners(text: string, limit: number) {
  const by = new Map<string, Set<string>>()
  for (const { owner, paths } of assignments(text)) by.set(owner, new Set([...(by.get(owner) ?? []), ...paths]))
  const lines = [...by].map(([owner, paths]) => `- ${owner}: ${[...paths].join(', ')}`)
  if (!lines.length) return ''
  const full = '\nPaths TASKS.md assigns, from the whole file:\n' + lines.join('\n') + '\n'
  return full.length <= limit ? full : full.slice(0, full.lastIndexOf(',', limit)) + ' and more in TASKS.md\n'
}
export const parse = (s: string) =>
  JSON.parse(
    s
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, ''),
  )
// "." is the whole repository: the scope of a run's only task when no plan split the work (direct.ts).
function owns(scope: string, f: string) {
  return scope === '.' || f.toLowerCase() === scope.toLowerCase() || f.toLowerCase().startsWith(scope.toLowerCase() + '/')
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
        (!lead || canLead(p.provider)) &&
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
