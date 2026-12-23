// The part of Set in stone that reads Git: which lines a finished step holds, what a change breaks, and what to tell the
// agents. The words, the types and the drawing are in stone.ts, which the windows load too.
import { git } from './work'
import { PREFIX, type Held, type Stone } from './stone'
import type { Task } from './types'

const split = (s: string) => s.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
// A line that could only be this one: "}" or a blank line says nothing on its own.
const telling = (line: string) => (line.match(/[\p{L}\p{N}_]/gu)?.length ?? 0) >= 3

// Where a block stands in a file, as the index of its first line, for every place it stands.
export function places(file: string[], block: string[]) {
  const at: number[] = []
  if (!block.length) return at
  for (let i = 0; i + block.length <= file.length; i++) if (block.every((line, j) => file[i + j] === line)) at.push(i)
  return at
}

// The lines a patch added, file by file, as runs of neighbouring lines. Two runs at most two lines apart are one:
// what stands between them belongs to the same piece of work.
export function added(diff: string) {
  const files = new Map<string, { start: number; end: number }[]>()
  let path = ''
  let line = 0
  let inHunk = false
  for (const s of diff.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(s)
    if (/^diff --git /.test(s)) (path = ''), (inHunk = false)
    else if (!inHunk && s.startsWith('+++ ')) path = s === '+++ /dev/null' ? '' : s.slice(4).replace(/^"?b\//, '').replace(/["\t]+$/, '')
    else if (hunk) (line = Number(hunk[1]) - 1), (inHunk = true)
    else if (inHunk && s.startsWith('+')) {
      if (path) {
        const runs = files.get(path) ?? files.set(path, []).get(path)!
        const last = runs.at(-1)
        if (last && line - last.end <= 3) last.end = line
        else runs.push({ start: line, end: line })
      }
      line++
    } else if (inHunk && s.startsWith(' ')) line++
  }
  return files
}

const show = (cwd: string, ref: string, path: string) => git(cwd, 'show', `${ref}:${path}`).catch(() => undefined)

// What a finished step wrote, as it stands at `ref` now. A run of lines that later work changed is left out, and a run
// too short to be told apart from others in the file takes in its neighbours until it can.
export async function carve(cwd: string, ref: string, task: Pick<Task, 'diff'>): Promise<Held[]> {
  const held: Held[] = []
  for (const [path, runs] of added(task.diff ?? '')) {
    const text = await show(cwd, ref, path)
    if (text === undefined) continue
    const now = split(text)
    const wrote = linesOf(task.diff ?? '', path)
    const blocks: string[] = []
    for (const { start, end } of runs) {
      const block = wrote.slice(start, end + 1)
      if (block.some((l) => l === undefined) || !(block as string[]).some(telling)) continue
      const at = places(now, block as string[]).sort((a, b) => Math.abs(a - start) - Math.abs(b - start))[0]
      if (at === undefined) continue
      let from = at
      let to = at + block.length
      for (let i = 0; i < 5 && places(now, now.slice(from, to)).length > 1; i++) (from = Math.max(0, from - 1)), (to = Math.min(now.length, to + 1))
      const text = now.slice(from, to).join('\n')
      if (!blocks.includes(text)) blocks.push(text)
    }
    if (blocks.length) held.push({ path, blocks })
  }
  return held
}
// The new side of a patch by line number, with holes where the patch does not show the file.
function linesOf(diff: string, want: string) {
  const out: (string | undefined)[] = []
  let path = ''
  let line = 0
  let inHunk = false
  for (const s of diff.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(s)
    if (/^diff --git /.test(s)) (path = ''), (inHunk = false)
    else if (!inHunk && s.startsWith('+++ ')) path = s.slice(4).replace(/^"?b\//, '').replace(/["\t]+$/, '')
    else if (hunk) (line = Number(hunk[1]) - 1), (inHunk = true)
    else if (inHunk && (s.startsWith('+') || s.startsWith(' '))) {
      if (path === want) out[line] = s.slice(1).replace(/\r$/, '')
      line++
    }
  }
  return out
}

export type Crack = { stone: Stone; path: string; from?: number; to?: number }
// What of `stones` a change breaks, from `base` to `to` (a commit, or '' for what is staged in `cwd`). Lines are held
// when the file has them as often after as before, so work around them, or moving them within the file, is fine.
export async function cracks(cwd: string, stones: Stone[], base: string, to = ''): Promise<Crack[]> {
  if (!stones.length) return []
  const names = to ? ['diff', '--no-renames', '--name-only', '-z', base, to] : ['diff', '--cached', '--no-renames', '--name-only', '-z', base]
  const changed = new Set((await git(cwd, ...names)).split('\0').filter(Boolean))
  const found: Crack[] = []
  const read = new Map<string, Promise<[string | undefined, string | undefined]>>()
  for (const stone of stones)
    for (const { path, blocks } of stone.files) {
      if (!changed.has(path)) continue
      const both = read.get(path) ?? read.set(path, Promise.all([show(cwd, base, path), show(cwd, to, path)])).get(path)!
      const [before, after] = await both
      if (before === undefined) continue // you removed it yourself since
      if (!blocks) {
        found.push({ stone, path })
        continue
      }
      const [was, is] = [split(before), after === undefined ? [] : split(after)]
      for (const b of blocks) {
        const block = b.split('\n')
        const at = places(was, block)
        if (at.length && places(is, block).length < at.length) {
          found.push({ stone, path, from: at[0] + 1, to: at[0] + block.length })
          break
        }
      }
    }
  return found
}

// What the stones hold at `ref`, and where: "src/login.ts lines 10-42".
export async function survey(cwd: string, ref: string, stones: Stone[]) {
  const where: { stone: Stone; path: string; lines: string }[] = []
  for (const stone of stones) {
    for (const { path, blocks } of stone.files) {
      const text = await show(cwd, ref, path)
      if (text === undefined) continue
      if (!blocks) {
        where.push({ stone, path, lines: 'the whole file' })
        continue
      }
      const file = split(text)
      const spans = blocks.flatMap((b) => {
        const block = b.split('\n')
        const at = places(file, block)[0]
        return at === undefined ? [] : [block.length === 1 ? String(at + 1) : `${at + 1}-${at + block.length}`]
      })
      if (!spans.length) continue
      where.push({ stone, path, lines: `lines ${spans.slice(0, 12).join(', ')}` })
    }
  }
  return where
}

const overlap = (a: string, b: string) => a === b || a.startsWith(b + '/') || b.startsWith(a + '/')
// One short line per held file for the agents, and only for the paths a worker may touch: with no stones there, the
// prompt does not change by a character.
export function note(where: Awaited<ReturnType<typeof survey>>, paths?: string[]) {
  const mine = where.filter((w) => !paths || paths.some((p) => overlap(p, w.path))).slice(0, 20)
  if (!mine.length) return ''
  return `\nSet in stone by the person. Medusa refuses any change to these lines, so work around them:\n${mine.map((w) => `- ${w.path} ${w.lines} (${w.stone.title.slice(0, 80)})`).join('\n')}\n`
}

// Why a change was refused. The first line is for people, the rest for the agent's next try.
export function refusal(found: Crack[]) {
  const titles = [...new Set(found.map((c) => c.stone.title))]
  const where = found.slice(0, 8).map((c) => `- ${c.path}${c.from ? ` lines ${c.from}-${c.to}` : ' (the whole file)'}`)
  return `${PREFIX}${titles.map((t) => t.slice(0, 80)).join(', ').slice(0, 300)}\nLeave these exactly as they were and do the task around them:\n${where.join('\n')}`
}
export class StoneError extends Error {
  constructor(public found: Crack[]) {
    super(refusal(found))
  }
}
