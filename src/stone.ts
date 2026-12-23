// Set in stone: finished work the person has frozen, so no agent can change it, whichever vendor it comes from.
// A stone holds the very lines a step wrote (or a whole file), not a wish in a prompt: Medusa compares each agent's
// change with them before it is reviewed, before it is accepted, and once more before a merge (engine.ts). Stones bind
// the agents, never the person: change the lines yourself and the stone lets go of them.
import type { Run, Task } from './types'

export type Held = { path: string; blocks?: string[] } // without blocks, the whole file
export type Stone = {
  id: string
  title: string
  at: number
  files: Held[]
  lines: number // how many lines it holds; 0 for whole files
  run?: string
  task?: string
  held: number // how many times it stopped a change
  last?: { at: number; by: string } // who it stopped last
  worn?: boolean // none of its lines are in the project any more, so it holds nothing now
}
export const MAX_STONES = 100

export const lineCount = (files: Held[]) => files.reduce((n, f) => n + (f.blocks ?? []).reduce((m, b) => m + b.split('\n').length, 0), 0)

export const PREFIX = 'Set in stone: '
// "src/login.tsx and 2 more files · 42 lines", for both apps.
export function detail(s: Stone) {
  const [first, ...rest] = s.files
  const files = first.path + (rest.length ? ` and ${rest.length} more ${rest.length === 1 ? 'file' : 'files'}` : '')
  return files + (s.lines ? ` · ${s.lines} ${s.lines === 1 ? 'line' : 'lines'}` : ' · whole file')
}
export const heldLine = (s: Stone) =>
  s.worn ? 'Its lines have changed since, so it holds nothing now' : s.held ? `Held ${s.held === 1 ? 'once' : s.held + ' times'}` : 'Nothing has tried to change it'
// A step can be set in stone once its work is accepted and its run was not thrown away.
export const settable = (r: Pick<Run, 'status'>, t: Pick<Task, 'status' | 'diff'>) => t.status === 'accepted' && !!t.diff && r.status !== 'cancelled'
export const stoneOf = (stones: Stone[] | undefined, run: string, task: string) => stones?.find((s) => s.run === run && s.task === task)

// What a stone's veins are drawn from. A step has it before it is set, so the stone that spreads under your finger is
// already the one it will be.
export const seedOf = (s: Pick<Stone, 'run' | 'task' | 'files'>) => (s.run && s.task ? s.run + ':' + s.task : s.files[0].path)

// Every stone has its own veins, drawn from its seed, and the phone draws the same ones (mobile/src/stone.rs): the two
// must agree step by step, which tests on both sides hold them to. All points are 0 to 1 across the stone.
export function veins(seed: string) {
  let h = 2166136261
  for (const c of new TextEncoder().encode(seed)) h = Math.imul(h ^ c, 16777619) >>> 0
  const next = () => {
    h = (h + 0x6d2b79f5) >>> 0
    let t = Math.imul(h ^ (h >>> 15), h | 1) >>> 0
    t = (t ^ (t + (Math.imul(t ^ (t >>> 7), t | 61) >>> 0))) >>> 0
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const lines: [number, number][][] = []
  for (let i = 0; i < 4; i++) {
    let x = (i + next()) / 4
    const lean = (next() - 0.5) * 0.12
    const line: [number, number][] = [[x, 0]]
    for (let j = 1; j <= 5; j++) line.push([(x += lean + (next() - 0.5) * 0.05), j / 5])
    lines.push(line)
  }
  const grains: [number, number, number][] = []
  for (let i = 0; i < 70; i++) grains.push([next(), next(), next()])
  return { lines, grains }
}
