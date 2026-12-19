import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runActions, refreshLabel, teamBusy, taskMeta, reviewCount } from '../src/labels'
import { moveIndex } from '../src/menu'
import { History } from '../src/history'
import { Feed } from '../src/feed'
import type { Run, State } from '../src/types'

// Guards for the desktop polish pass (DESIGN.md "Desktop"): one icon set and no emoji, no signature gradient, no coloured glows, nothing looping but live status, labels that say what a press does.
const src = join(import.meta.dirname, '..', 'src')
const read = (f: string) => readFileSync(join(src, f), 'utf8')
const sources = readdirSync(src).filter((f) => /\.(tsx?|css|html)$/.test(f))
const sheets = ['ui.css', 'shell.css', 'run.css', 'pages.css', 'modules.css', 'remote.css']

/** Every declaration block in a stylesheet with its selector; at-rules such as @media are walked into. */
function rules(css: string) {
  const out: { selector: string; body: string }[] = []
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let depth = 0
  let start = 0
  const heads: string[] = []
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] === '{') {
      heads[depth++] = clean.slice(start, i).trim()
      start = i + 1
    } else if (clean[i] === '}') {
      const body = clean.slice(start, i)
      const head = heads[--depth]
      if (!head.startsWith('@') && !body.includes('{')) out.push({ selector: head, body })
      start = i + 1
    } else if (clean[i] === ';' && clean.lastIndexOf('{', i) < clean.lastIndexOf('}', i)) start = i + 1
  }
  return out
}
const all = sheets.flatMap((f) => rules(read(f)).map((r) => ({ ...r, file: f })))

describe('cut the AI look', () => {
  it('ships no emoji in any desktop source: icons come from lucide only', () => {
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u
    for (const f of sources) expect(emoji.test(read(f)), f).toBe(false)
    for (const f of sources.filter((f) => f.endsWith('.tsx')))
      for (const m of read(f).matchAll(/from '([^']+)'/g))
        expect(/icons|heroicons|feather|phosphor|fontawesome/.test(m[1]), f + ' imports ' + m[1]).toBe(false)
    // Sparkles and magic wands are the stock "AI" ornament; each icon here names the thing it stands for.
    for (const f of sources.filter((f) => f.endsWith('.tsx'))) expect(read(f), f).not.toMatch(/\b(Wand)?Sparkles\b/)
  })

  it('has no signature gradient: the progress fill is flat and a gradient only draws a hatch or the select arrow', () => {
    for (const f of sheets) expect(read(f), f).not.toMatch(/--grad\b|url\(#[^)]*grad|radial-gradient/)
    // The fill and the track under it are one solid colour each.
    expect(all.find((r) => r.selector === '.track i')?.body).toMatch(/background: var\(--accent-ink\)/)
    expect(all.find((r) => r.selector === '.track')?.body).toMatch(/background: var\(--raised\)/)
    const drawn = all.filter((r) => /gradient/.test(r.body)).map((r) => r.selector)
    expect(drawn.length).toBeGreaterThan(0)
    for (const s of drawn) expect(s, s).toMatch(/^(\.unknown|\.feed-track\[data-unknown='true'\]|select, input\[list\]|select,\s*input\[list\])$/)
    for (const r of all.filter((r) => /gradient/.test(r.body)))
      expect(r.body, r.selector).not.toMatch(/gradient\([^)]*(accent|ok|warn|err|--[a-z]+-[0-9])/)
  })

  it('keeps error and warning colours neutral: ink is the text colour, never red or amber', () => {
    const root = (selector: string) => all.filter((r) => r.selector === selector).map((r) => r.body).join(';')
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    for (const [selector, ink] of [
      [':root', '#ffffff'],
      [":root[data-theme='light']", '#080e0b'],
    ]) {
      const body = root(selector)
      for (const token of ['err', 'err-ink', 'warn', 'warn-ink']) {
        const hex = body.match(new RegExp('--' + token + ': (#[0-9a-f]{6})'))?.[1]
        expect(hex, selector + ' --' + token).toBeDefined()
        expect(hex, selector + ' --' + token).toBe(ink)
        const [r, g, b] = rgb(hex!)
        expect(Math.max(r, g, b) - Math.min(r, g, b), selector + ' --' + token + ' is neutral').toBeLessThanOrEqual(8)
      }
    }
    for (const f of sheets) expect(read(f), f).not.toMatch(/--(rose|apricot|violet|red|amber|orange)\b/)
  })

  it('draws the mark in black and white only', () => {
    const svg = read('medusa.svg')
    const colours = [...svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1].toLowerCase())
    expect(colours.length).toBeGreaterThan(0)
    for (const c of colours) expect(c, c).toMatch(/^(#000|#000000|#fff|#ffffff|none)$/)
    expect(svg).not.toMatch(/Gradient|<filter|opacity/i)
  })

  it('draws no coloured glows or blurred decoration', () => {
    for (const r of all) {
      const shadows = [...r.body.matchAll(/box-shadow:([^;]+)/g)].map((m) => m[1])
      for (const s of shadows) expect(s, r.file + ' ' + r.selector).not.toMatch(/--rose|--apricot|--violet/)
      expect(r.body, r.selector).not.toMatch(/(^|[^-])filter:\s*blur/)
    }
  })

  it('loops nothing but live status', () => {
    const live = /^\.dot\[data-status='(active|planning|testing)'\]$|^\.busy i$|^\.pill\[data-status='(running|active)'\] i$|^\.check-mark\[data-status='running'\] i$/
    const looping = all.filter((r) => /animation[^;]*infinite/.test(r.body))
    expect(looping.length).toBeGreaterThan(0)
    for (const r of looping)
      for (const s of r.selector.split(',').map((x) => x.trim())) expect(s, r.file).toMatch(live)
  })

  it('nests radii: a menu row, palette row and segmented button sit inside their container by its padding', () => {
    const body = (selector: string) => all.find((r) => r.selector === selector)?.body ?? ''
    expect(body('.menu button')).toMatch(/border-radius: calc\(var\(--r2\) - 6px\)/)
    expect(body('.menu')).toMatch(/padding: 6px/)
    expect(body('.palette-item')).toMatch(/border-radius: calc\(var\(--r3\) - 8px\)/)
    expect(body('.palette-list')).toMatch(/padding: 8px/)
    expect(body('.mode button')).toMatch(/border-radius: calc\(var\(--r1\) - 3px\)/)
    expect(body('.mode')).toMatch(/padding: 3px/)
  })

  it('gives every text button one 10 px radius: primary and the start action are not pills', () => {
    for (const s of ['.primary', '.submit']) expect(all.find((r) => r.selector === s)?.body, s).not.toMatch(/--pill/)
  })
})

describe('labels say what pressing does', () => {
  const run = (status: Run['status'], base = 'C:/repo') => ({ status, base })
  it('offers the actions a run allows, each a verb and its object', () => {
    expect(runActions(run('active')).map((a) => a.label)).toEqual(['Open in editor', 'Pause run', 'Cancel run'])
    expect(runActions(run('blocked')).map((a) => a.label)).toEqual(['Open in editor', 'Resume run', 'Cancel run'])
    expect(runActions(run('ready', '')).map((a) => a.label)).toEqual(['Cancel run', 'Merge changes'])
    expect(runActions(run('merged')).map((a) => a.op)).toEqual(['open', 'again'])
    expect(runActions(run('cancelled', '')).map((a) => a.label)).toEqual(['Run again'])
    for (const status of ['planning', 'active', 'paused', 'blocked', 'testing', 'ready'] as const)
      for (const a of runActions(run(status))) {
        expect(a.label.split(' ').length, a.label).toBeGreaterThanOrEqual(2)
        expect(a.busy, a.label).not.toMatch(/loading|working/i)
      }
    expect(runActions(run('active')).find((a) => a.op === 'cancel')?.tone).toBe('danger')
  })

  it('says what is refreshing and what the team workspace is doing', () => {
    expect(refreshLabel(false)).toBe('Refresh usage')
    expect(refreshLabel(true)).toBe('Refreshing usage')
    const team = read('team-ui.tsx')
    const ops = [...team.matchAll(/act\('(\w+)'/g)].map((m) => m[1])
    expect(ops.length).toBeGreaterThan(5)
    for (const op of ops) expect(teamBusy(op), op).not.toBe(teamBusy('?'))
    expect(team).not.toMatch(/Working…|Loading/)
  })

  it('writes task estimates and the review count in words', () => {
    expect(taskMeta('Codex', 12)).toBe('Codex · about 12 min')
    expect(taskMeta(undefined, 5)).toBe('Unassigned · about 5 min')
    expect(reviewCount(1)).toBe('1 run ready to review')
    expect(reviewCount(3)).toBe('3 runs ready to review')
  })

  it('never shows a bare Loading', () => {
    for (const f of sources.filter((f) => f.endsWith('.tsx'))) expect(read(f), f).not.toMatch(/['>]\s*Loading/)
  })
})

describe('keyboard', () => {
  const items = [{}, { disabled: true }, {}, {}]
  it('menu arrows wrap and skip disabled items; Home and End jump to the ends', () => {
    expect(moveIndex(items, -1, 'Home')).toBe(0)
    expect(moveIndex(items, 0, 'ArrowDown')).toBe(2)
    expect(moveIndex(items, 3, 'ArrowDown')).toBe(0)
    expect(moveIndex(items, 0, 'ArrowUp')).toBe(3)
    expect(moveIndex(items, -1, 'ArrowUp')).toBe(3)
    expect(moveIndex(items, 2, 'End')).toBe(3)
    expect(moveIndex([{ disabled: true }], 0, 'ArrowDown')).toBe(-1)
  })
  it('keeps a visible focus ring on every control', () => {
    const focus = all.find((r) => r.selector === ':focus-visible')?.body ?? ''
    expect(focus).toMatch(/outline: 2px solid var\(--focus\)/)
    for (const r of all.filter((r) => /focus/.test(r.selector) && /outline:\s*(none|0)/.test(r.body)))
      expect(r.body, r.selector).toMatch(/box-shadow|border-color|background/)
  })
  it('a menu can take focus while it is placed', () => {
    // A visibility:hidden element cannot be focused, so the first item would never get focus.
    expect(read('menu.tsx')).not.toMatch(/visibility: 'hidden'/)
  })
})

describe('motion', () => {
  it('every page change is a shape that turns from what was pressed, never a plain cross-fade', () => {
    const ui = read('ui.tsx')
    const pages = [...ui.matchAll(/look: 'page'/g)].map((m) => ui.slice(m.index!, m.index! + 400))
    expect(pages.length).toBeGreaterThanOrEqual(5)
    for (const call of pages) expect(call, call.slice(0, 120)).toMatch(/\bfrom\b/)
    // A place picked in the sidebar grows out of its button; the page left goes back into its own.
    expect(ui).toMatch(/leave: leaving,\s*into:/)
    expect(read('shell.tsx')).toMatch(/data-place=\{name\}/)
  })
  it('Important folds as a drawer, not by fading the whole window', () => {
    expect(read('ui.tsx')).toMatch(/setExpanded=\{setImportant\}/)
    expect(read('pages.tsx')).toMatch(/gsap\.to\(el, \{\s*height: 0/)
  })
})

describe('layout', () => {
  it('the main column never grows past a narrow window', () => {
    const main = all.find((r) => r.selector === 'main')?.body ?? ''
    expect(main).toMatch(/grid-template-columns: minmax\(0, 1fr\)/)
    expect(all.find((r) => r.selector === '.project')?.body).toMatch(/min-width: 0/)
  })
  it('a selected setting keeps its fill under the pointer', () => {
    expect(all.find((r) => r.selector === ".preferences [aria-pressed='true']:enabled:hover")?.body).toMatch(
      /var\(--press\)/,
    )
  })
  it('closing a dialog waits for its exit', () => {
    expect(read('dialogs.tsx')).toMatch(/onCancel=\{\(e\) => \{\s*e\.preventDefault\(\)/)
    expect(read('ui.css')).toMatch(/@media \(min-width: 681px\)/)
  })
})

describe('screens', () => {
  const now = Date.now()
  const task = (id: string, status: Run['tasks'][number]['status'], worker?: string) =>
    ({ id, title: 'Task ' + id, files: [], depends: [], check: '', skill: 'Backend', minutes: 3, status, worker, attempts: 1, started: now - 5000 }) as Run['tasks'][number]
  const profiles = [{ id: 'p1', provider: 'Codex', label: 'Work', model: '', monitor: false, allowUnknown: false }] as Run['profiles']
  const make = (status: Run['status'], tasks: Run['tasks']) =>
    ({ id: 'r1', root: 'C:/repo', base: '', branch: 'b', path: '', goal: 'Goal', settings: {} as Run['settings'], profiles, lead: '', tasks, created: now - 60000, status, note: '', head: '' }) as Run
  const state = (runs: Run[]): State =>
    ({ root: 'C:/repo', profiles, probes: {}, settings: {} as State['settings'], runs, events: [{ at: now, message: 'Started', run: 'r1' }], scores: {}, history: [], refreshing: false }) as State

  it('History groups its totals in one card and shows plain numbers', () => {
    const html = renderToStaticMarkup(createElement(History, { state: state([make('merged', [task('a', 'accepted', 'p1')])]), open: () => {} }))
    expect(html.match(/class="history-stats"/g)).toHaveLength(1)
    expect(html).not.toMatch(/tick-strip|history-card/)
    expect(html).toMatch(/<dd>1<\/dd>/)
    expect(html).toMatch(/1 of 1/)
  })

  it('Feed lists working agents in one group and keeps the log reachable by keyboard', () => {
    const live = renderToStaticMarkup(createElement(Feed, { run: make('active', [task('a', 'running', 'p1'), task('b', 'reviewing', 'p1')]), state: state([]) }))
    expect(live.match(/class="feed-workers"/g)).toHaveLength(1)
    expect(live.match(/class="feed-worker"/g)).toHaveLength(2)
    expect(live).toMatch(/<ol class="feed-log"[^>]*tabindex="0"[^>]*aria-label="Run activity"/)
  })

  it('Feed says nothing about idle workers once a run is finished, and explains planning', () => {
    const done = renderToStaticMarkup(createElement(Feed, { run: make('merged', []), state: state([]) }))
    expect(done).not.toMatch(/No worker is running/)
    const planning = renderToStaticMarkup(createElement(Feed, { run: make('planning', []), state: state([]) }))
    expect(planning).toMatch(/Planning the tasks/)
  })
})

it('every animation uses the one calm curve', () => {
  const css = readdirSync('src').filter((f) => f.endsWith('.css')).map((f) => readFileSync(join('src', f), 'utf8')).join('\n')
  expect(css).toContain('--ease: cubic-bezier(0.61, 1, 0.88, 1);')
  expect(css.match(/cubic-bezier\(/g)).toHaveLength(1)
  expect(css).not.toMatch(/\d+m?s(?: \d+m?s)? (linear|ease|ease-in|ease-out|ease-in-out)\b/)
  const ts = ['motion.ts', 'morph.ts', 'shell.tsx', 'pages.tsx', 'checklist-view.tsx'].map((f) => readFileSync(join('src', f), 'utf8')).join('\n')
  expect(ts).not.toMatch(/ease: '(?!sine\.out)/)
  expect(ts).not.toMatch(/easing: '/)
})

it('both apps share one type scale in whole points, so a size reads the same on PC and phone', () => {
  const css = readdirSync('src').filter((f) => f.endsWith('.css')).map((f) => readFileSync(join('src', f), 'utf8')).join('\n')
  expect(css.match(/font(?:-size)?:[^;]*\b\d+\.\d+px/g) ?? []).toEqual([])
  const rs = readdirSync('mobile/src').filter((f) => f.endsWith('.rs') && f !== 'tests.rs').map((f) => readFileSync(join('mobile/src', f), 'utf8')).join('\n')
  expect(rs.match(/(?:semibold|medium|display|display_bold|mono|proportional)\(\d+\.[1-9]\)|FontId::new\(\d+\.[1-9],/g) ?? []).toEqual([])
})

// Checklist #26 and #37: no prices, and no struck-out "regular" price, until payments exist.
it('the app shows no prices or plan offers until payments exist', async () => {
  const { Sidebar } = await import('../src/shell')
  const noop = () => {}
  const html = renderToStaticMarkup(
    createElement(Sidebar, {
      page: 'home',
      runs: [],
      recent: false,
      readyCount: 0,
      navigate: noop,
      openRun: noop,
      draft: noop,
      settings: noop,
      close: noop,
      update: { version: '1.1.1', status: 'idle' },
      act: noop,
    } as any),
  )
  expect(html).toContain('Settings')
  expect(html).not.toMatch(/Your plan|\$\d|\/ month/)
  const renderer = ['ui.tsx', 'shell.tsx', 'dialogs.tsx', 'pages.tsx'].map(read).join('\n')
  expect(renderer).not.toMatch(/<del\b|regularPrice|Upgrade plan|\/ month/)
})
