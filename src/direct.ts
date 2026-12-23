// Small, specific goals go straight to one worker. Planning costs the lead a whole session, and for a short goal that
// names its files the plan is always the same: one task. The lead still reviews the patch, so the check on the work
// stays. Anything this is unsure about is planned as before.
import { clip } from './checklist'
import type { Skill, Task } from './types'

// Goals longer than this say enough to be split, or need reading as a whole.
export const SMALL_GOAL = 800
// Words that mean the work reaches further than the files the goal names, or that it must be explored first.
const broad =
  /\b(?:everywhere|entire|across|throughout|refactor\w*|migrat\w+|redesign\w*|rewrite|rework|overhaul|architecture|investigate|explore|research|review|audit|plan|dashboard|website|end[- ]to[- ]end)\b/i
const kinds: [RegExp, Skill][] = [
  [/\b(?:fix\w*|bugs?|crash\w*|broken|wrong|wrongly|regression)\b/i, 'Debugging'],
  [/\.(?:tsx|jsx|css|scss|html|vue|svelte)\b/i, 'Frontend'],
  [/\b(?:write|add|cover with|missing) (?:\w+ ){0,3}tests?\b/i, 'Testing'],
]
// File names in a goal: "sum.js", "src/a.ts", "`lib/x.py`"; not "e.g.", "v1.2" or a web address.
const named = (goal: string) => [
  ...new Set(
    [...goal.replace(/\bhttps?:\/\/\S+/g, ' ').matchAll(/(?<![\w./-])((?:[\w@-][\w@.-]*\/)*[\w@-][\w@-]*(?:\.[\w-]+)*\.[a-z][a-z0-9]{0,5})(?![\w/])/gi)]
      .map((m) => m[1])
      .filter((f) => !/^(?:e\.g|i\.e|node\.js|next\.js|vue\.js|three\.js)$/i.test(f)),
  ),
]

// The one task a small goal becomes, or undefined when the lead should plan. `files` is the repository's file list.
export function direct(goal: string, files: string[]): Task | undefined {
  const text = goal.trim()
  // A list or several paragraphs is several pieces of work.
  if (text.length > SMALL_GOAL || /\n\s*\n|^\s*(?:[-*•]|\d+[.)])\s/m.test(text)) return
  const names = named(text)
  // Read without the file names, so that a folder called website isn't a goal about the whole website.
  if (broad.test(names.reduce((s, n) => s.replaceAll(n, ' '), text))) return
  if (!names.length || names.length > 2) return
  // Only names that point at one place: a file of the repository, or a new one beside those it has.
  const known = names.filter((n) => files.some((f) => f === n || f.endsWith('/' + n)))
  if (names.some((n) => files.filter((f) => f === n || f.endsWith('/' + n)).length > 1)) return
  if (!known.length && files.length > 0 && names.length > 1) return
  return {
    id: 't1',
    title: clip(text.split(/(?<=[.!?])\s+|\n/)[0], 100),
    files: ['.'],
    depends: [],
    check: goal,
    skill: kinds.find(([re]) => re.test(text))?.[1] ?? 'Backend',
    minutes: 10,
    status: 'queued',
    attempts: 0,
  }
}
