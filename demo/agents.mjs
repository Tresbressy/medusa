// Stand-ins for the agent CLIs, for recording the demo videos (record.mjs). Medusa itself is real: it plans, makes
// worktrees, hands out work, reviews, tests and merges. Only the agents are scripted, so a recording needs no
// account and comes out the same each time. They write real files, and the sample project's tests really run.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { dirname } from 'node:path'

const [name, ...args] = process.argv.slice(2)
const pace = Number(process.env.DEMO_PACE || 1)
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000 * pace))
const out = (o) => console.log(JSON.stringify(o))
const put = (file, text) => (mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, text))
const edit = (file, from, to) => {
  const old = readFileSync(file, 'utf8')
  if (!old.includes(from)) throw Error('Sample project changed: ' + file)
  writeFileSync(file, old.replace(from, to))
}
const soon = (hours) => Math.floor(Date.now() / 1000 + hours * 3600)

// The work, by task title. Each step is [what the live line says, seconds, what it writes].
const theme = `export const themes = {
  light: { page: '#ffffff', card: '#f4f5f4', text: '#141a17', muted: '#4d5852', accent: '#0b6b3f' },
  dark: { page: '#0c1210', card: '#18211d', text: '#f1f5f2', muted: '#a9b5ae', accent: '#8fe3b4' },
}
export const pick = (choice, system) => themes[choice === 'system' ? system : choice] ?? themes.light
`
const storage = `const key = 'notes'
export const load = (store) => JSON.parse(store.getItem(key) ?? '[]')
export const save = (store, notes) => store.setItem(key, JSON.stringify(notes))
`
const settingsHalf = `export const rows = [
  { id: 'font', label: 'Font size', options: ['Small', 'Medium', 'Large'] },
  { id: 'theme', label: 'Theme', options: ['Light', 'Dark', 'Match system'] },
]
`
const settingsDone = settingsHalf + `const choices = { Light: 'light', Dark: 'dark', 'Match system': 'system' }
export const choose = (label, apply) => apply(choices[label] ?? 'system')
`
const contrast = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { themes } from '../src/theme.js'

const light = (hex) => {
  const [r, g, b] = hex.match(/\\w\\w/g).map((x) => parseInt(x, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a, b) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}
for (const [name, t] of Object.entries(themes))
  for (const ink of ['text', 'muted', 'accent'])
    for (const under of ['page', 'card'])
      test(\`\${name}: \${ink} on \${under} is easy to read\`, () => assert.ok(ratio(t[ink], t[under]) >= 4.5))
`
const work = {
  'Add colours for a dark theme': {
    steps: [['cat src/theme.js', 2], ['src/theme.js', 5, () => put('src/theme.js', theme)], ['node --test', 3]],
    say: 'Added a dark set of colours next to the light one.\nDECISION: Colours live in src/theme.js. Everything else reads them through pick().',
  },
  'Add a theme switch to Settings': {
    steps: [['cat src/settings.js', 2], ['src/settings.js', 5, () => put('src/settings.js', settingsDone)], ['node --test', 2]],
    say: 'Added a Theme row to Settings with Light, Dark and Match system.',
  },
  'Remember the choice': {
    steps: [['', 9, () => put('src/storage.js', storage + `export const loadTheme = (store) => store.getItem('theme') ?? 'system'\nexport const saveTheme = (store, theme) => store.setItem('theme', theme)\n`)]],
    say: 'Saves the theme and reads it back before the first paint.',
  },
  'Check that both themes are easy to read': {
    steps: [['cat src/theme.js', 2], ['test/theme.test.js', 4, () => put('test/theme.test.js', contrast)], ['node --test', 3]],
    say: 'Checks 12 colour pairs, and all of them pass the WCAG AA contrast rule.',
  },
}
const plan = {
  tasks: [
    { id: 't1', title: 'Add colours for a dark theme', skill: 'Frontend', files: ['src/theme.js'], depends: [], check: 'Both themes name the same colours', minutes: 30 },
    { id: 't2', title: 'Add a theme switch to Settings', skill: 'Frontend', files: ['src/settings.js'], depends: [], check: 'Settings offers Light, Dark and Match system', minutes: 20 },
    { id: 't3', title: 'Remember the choice', skill: 'Backend', files: ['src/storage.js'], depends: [], check: 'The theme survives a restart', minutes: 10 },
    { id: 't4', title: 'Check that both themes are easy to read', skill: 'Testing', files: ['test/theme.test.js'], depends: ['t1'], check: 'Every pair passes WCAG AA', minutes: 15 },
  ],
}
const count = {
  Codex: `export const words = (text) => text.trim().split(/\\s+/).filter(Boolean).length\n`,
  Cursor: `// Counts words the way people do in any language, including ones written without spaces.
const split = new Intl.Segmenter(undefined, { granularity: 'word' })
export const words = (text) => [...split.segment(text)].filter((s) => s.isWordLike).length
`,
}

async function answer(prompt, agent, doing) {
  if (prompt.startsWith('Plan this coding objective')) {
    await doing('ls src test', 2)
    await doing('cat src/settings.js src/theme.js', 3)
    return JSON.stringify(plan)
  }
  if (prompt.startsWith('Independently review')) {
    await doing('git diff', 1.6)
    return JSON.stringify({ pass: true, reason: 'Does what the task asks and nothing more' })
  }
  if (prompt.startsWith('Two patches')) {
    await wait(4)
    const better = /Patch 1[^]*?Segmenter[^]*Patch 2/.test(prompt) ? 1 : 2
    return JSON.stringify({ winner: better, reason: 'It also counts words in languages written without spaces.' })
  }
  if (prompt.startsWith('Do this in the current repository')) {
    await doing('cat src/storage.js', 2)
    await doing('src/count.js', agent === 'Codex' ? 5 : 7, () => put('src/count.js', count[agent]))
    await doing('node --test', 2)
    return 'Added a word count for the open note.'
  }
  const title = /^Task: (.+)$/m.exec(prompt)?.[1]
  const job = work[title]
  if (!job) throw Error('Nothing is scripted for: ' + title)
  // Claude Code runs out of usage halfway through the switch, so another agent finishes it.
  if (agent === 'Claude Code' && title === 'Add a theme switch to Settings') {
    await doing('cat src/settings.js', 2)
    await doing('src/settings.js', 5, () => put('src/settings.js', settingsHalf))
    return undefined
  }
  for (const s of job.steps) await doing(...s)
  return job.say
}

const isFile = (what) => /^(src|test)\/\S+$/.test(what)
async function codex() {
  if (args[0] === 'app-server') {
    const reply = {
      initialize: {},
      'account/read': { account: { type: 'chatgpt', email: 'sample@example.com', planType: 'Sample account' } },
      'account/rateLimits/read': { rateLimits: { primary: { usedPercent: 27, windowDurationMins: 300, resetsAt: soon(3) }, secondary: { usedPercent: 18, windowDurationMins: 10080, resetsAt: soon(90) } } },
      'model/list': { data: [] },
    }
    for await (const line of createInterface({ input: process.stdin })) {
      const m = JSON.parse(line)
      if (m.id) out({ id: m.id, result: reply[m.method] ?? null })
    }
    return
  }
  const prompt = readFileSync(0, 'utf8')
  const text = await answer(prompt, 'Codex', async (what, s, write) => {
    const item = isFile(what) ? { type: 'file_change', changes: [{ path: what }] } : { type: 'command_execution', command: what }
    out({ type: 'item.started', item })
    await wait(s)
    write?.()
    out({ type: 'item.completed', item })
  })
  out({ type: 'item.completed', item: { type: 'agent_message', text } })
  out({ type: 'turn.completed', usage: { input_tokens: 9400, cached_input_tokens: 6100, output_tokens: 820 } })
}
async function claude() {
  if (args[0] === 'auth') return out({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'Sample account', email: 'sample@example.com' })
  const prompt = readFileSync(0, 'utf8')
  const windows = (used) => out({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: used, resetsAt: soon(2) }, seven_day: { utilization: 0.41, resetsAt: soon(60) } } } })
  windows(0.46)
  const text = await answer(prompt, 'Claude Code', async (what, s, write) => {
    const [use, input] = isFile(what) ? ['Edit', { file_path: what }] : ['Bash', { command: what }]
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: use, input }] } })
    await wait(s)
    write?.()
  })
  if (text === undefined) {
    windows(1)
    return out({ type: 'result', is_error: true, result: "You've hit your usage limit" })
  }
  out({ type: 'result', result: text, total_cost_usd: 0.11, usage: { input_tokens: 900, output_tokens: 1100, cache_read_input_tokens: 8200, cache_creation_input_tokens: 700 } })
}
async function cursor() {
  if (args[0] === 'status') return console.log('Logged in as sample@example.com')
  const prompt = args[args.indexOf('-p') + 1]
  const result = await answer(prompt, 'Cursor', async (_what, s, write) => (await wait(s), write?.()))
  out({ result, usage: { inputTokens: 5200, outputTokens: 610, cacheReadTokens: 2900, cacheWriteTokens: 0 } })
}
await { codex, claude, 'cursor-agent': cursor }[name]()
