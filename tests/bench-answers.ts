// A right answer for every benchmark task (src/bench-tasks.ts), by task name: proof that each set of checks can be passed.
export const answers: Record<string, Record<string, string>> = {
  'Write a new module': { 'slug.js': "exports.slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')\n" },
  'Fix a bug': {
    'sum.js': "module.exports = (xs) => xs.reduce((a, b) => { const n = typeof b === 'number' ? b : Number(b); if (typeof b !== 'number' && (typeof b !== 'string' || b.trim() === '' || Number.isNaN(n))) throw new TypeError('not a number'); return a + n }, 0)\n",
  },
  'Add a feature': {
    'todo.js': "let items = [], next = 1\nexports.add = (title) => { const t = { id: next++, title, done: false }; items.push(t); return t.id }\nexports.done = (id) => { const t = items.find((t) => t.id === id); if (t) t.done = true }\nexports.list = () => items.map((t) => ({ ...t }))\nexports.remove = (id) => { const n = items.length; items = items.filter((t) => t.id !== id); return items.length < n }\nexports.clearDone = () => { const n = items.length; items = items.filter((t) => !t.done); return n - items.length }\n",
  },
  'Change several files': {
    'money.js': 'exports.round2 = (x) => Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100\n',
    'price.js': "const { round2 } = require('./money.js')\nexports.withTax = (price, rate) => round2(price * (1 + rate))\n",
    'cart.js': "const { round2 } = require('./money.js')\nexports.total = (items) => round2(items.reduce((sum, i) => sum + i.price * i.qty, 0))\n",
  },
  'Merge two PATHs': {
    'path.js': `exports.mergePath = (current, saved) => {
  const seen = new Set()
  return [...current.split(';'), ...saved.split(';')]
    .map((f) => f.trim())
    .filter((f) => {
      const key = f.replace(/\\\\+$/, '').toLowerCase()
      return f && !seen.has(key) && seen.add(key)
    })
    .join(';')
}
`,
  },
  'Keep a server on the private network': {
    'allow.js': `const { isIP } = require('node:net')
exports.allowed = (ip) => {
  const v4 = String(ip).replace(/^::ffff:(?=\\d+\\.)/i, '')
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number)
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  }
  return isIP(ip) === 6 && /^(::1$|f[cd]..:|fe[89ab].:)/i.test(ip)
}
`,
  },
  'Read odd command output': {
    'networks.js': `exports.publicNames = (output) =>
  (output.trim() ? [JSON.parse(output)].flat() : [])
    .filter((n) => n && n.InterfaceAlias && (n.NetworkCategory === 0 || n.NetworkCategory === 'Public'))
    .map((n) => n.InterfaceAlias)
`,
  },
  'Tell a rate limit from a line number': {
    'limits.js': `exports.isRateLimit = (message) =>
  /(rate|usage)[ _-]?limit|too many requests/i.test(message) || /\\b(http|status|code|error)(\\/\\d(\\.\\d)?|[\\s:"'./]|code|status)*429(?!\\d)/i.test(message)
`,
  },
  'Shorten a line without breaking a word': {
    'clip.js': `exports.clip = (text, max) => {
  const s = text.replace(/[\\s\\u0000-\\u001f\\u007f]+/g, ' ').trim()
  if (s.length <= max) return s
  let cut = s.lastIndexOf(' ', max - 1)
  if (cut < max / 2) cut = max - 1
  let out = s.slice(0, cut)
  if (/[\\ud800-\\udbff]$/.test(out)) out = out.slice(0, -1)
  return out.replace(/[\\s,;:-]+$/, '') + '…'
}
`,
  },
  'Keep keys out of a log': {
    'redact.js': `exports.redact = (text) =>
  text
    .replace(/\\bBearer [^\\s"',]+/gi, (m) => m.slice(0, 7) + '[redacted]')
    .replace(/((?:password|secret|token|api_?key)\\s*[:=]\\s*)(?:"([^"]+)"|'([^']+)'|([^\\s"',]+))/gi, (_, name, d, s) => name + (d ? '"[redacted]"' : s ? "'[redacted]'" : '[redacted]'))
    .replace(/\\b(?:sk-|ghp_|gho_|github_pat_)[\\w-]{16,}/g, '[redacted]')
    .replace(/(https?:\\/\\/[^\\s:/@]+:)[^\\s/@]+@/g, '$1[redacted]@')
`,
  },
  'Match files to owners': {
    'owns.js': `const tidy = (p) => p.replace(/\\\\/g, '/').replace(/^\\.\\//, '').toLowerCase()
exports.owns = (scope, file) => {
  const s = tidy(scope), f = tidy(file)
  if (s.endsWith('/')) return f.startsWith(s)
  if (s.includes('*'))
    return new RegExp('^' + s.split(/(\\*\\*|\\*)/).map((x) => (x === '**' ? '.*' : x === '*' ? '[^/]*' : x.replace(/[.+?^\${}()|[\\]\\\\]/g, '\\\\$&'))).join('') + '$').test(f)
  return f === s || (!s.split('/').pop().includes('.') && f.startsWith(s + '/'))
}
`,
  },
  'Read a table from Markdown': {
    'table.js': `const cells = (line) => {
  let s = line.trim().replace(/\\\\\\|/g, '\\u0000')
  s = s.replace(/^\\|/, '').replace(/\\|$/, '')
  return s.split('|').map((c) => c.replace(/\\u0000/g, '|').replace(/[*_\`]/g, '').trim())
}
exports.rows = (markdown) => {
  const lines = markdown.split(/\\r?\\n/)
  let fence = false
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^\\s*\`\`\`/.test(lines[i])) fence = !fence
    if (fence || !lines[i].includes('|') || !/^\\s*\\|?\\s*:?-+:?\\s*(\\|\\s*:?-+:?\\s*)*\\|?\\s*$/.test(lines[i + 1])) continue
    const head = cells(lines[i])
    const out = []
    for (const line of lines.slice(i + 2)) {
      if (!line.includes('|')) break
      const c = cells(line)
      out.push(Object.fromEntries(head.map((h, j) => [h, c[j] ?? ''])))
    }
    return out
  }
  return []
}
`,
  },
  'Write and read CSV': {
    'csv.js': `const cell = (v) => { const s = v == null ? '' : String(v); return /[",\\n\\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s }
exports.stringify = (rows) => rows.map((r) => r.map(cell).join(',') + '\\n').join('')
exports.parse = (text) => {
  const rows = []
  let row = [], v = '', quoted = false, any = false
  const end = () => { row.push(v); rows.push(row); row = []; v = ''; any = false }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') v += c
      else if (text[i + 1] === '"') { v += '"'; i++ }
      else quoted = false
    } else if (c === '"') quoted = any = true
    else if (c === ',') { row.push(v); v = ''; any = true }
    else if (c === '\\n') end()
    else if (c === '\\r' && text[i + 1] === '\\n') continue
    else { v += c; any = true }
  }
  if (any) end()
  return rows
}
`,
  },
  'Update one row of a report': {
    'sheet.js': `exports.upsert = (text, header, row) => {
  const date = (l) => l.split(',')[0]
  const rows = text.split(/\\r?\\n/).filter((l) => /^\\d{4}-\\d\\d-\\d\\d(,|$)/.test(l) && date(l) !== date(row))
  return [header, ...[...rows, row].sort((a, b) => (date(a) < date(b) ? -1 : 1))].join('\\n') + '\\n'
}
`,
  },
  'Sum up usage limits': {
    'windows.js': `exports.windows = (limits) => {
  const by = new Map()
  for (const l of limits) {
    const window = /5h|5-hour|five_hour/i.test(l.name) ? '5h' : /7d|week|seven_day/i.test(l.name) ? 'week' : l.name.trim().toLowerCase()
    const left = l.left == null ? null : Math.min(100, Math.max(0, l.left))
    const had = by.get(window)
    if (!had || (left !== null && (had.left === null || left < had.left))) by.set(window, { window, left, reset: l.reset ?? null })
  }
  const rank = (w) => (w.window === '5h' ? 0 : w.window === 'week' ? 1 : 2)
  return [...by.values()].sort((a, b) => rank(a) - rank(b))
}
`,
  },
  'Load what can be loaded': {
    'store.js': `exports.load = (rows, warn = () => {}) => {
  const runs = new Map()
  for (const row of rows) {
    let r
    try { r = JSON.parse(row.data) } catch {}
    if (!r || typeof r.goal !== 'string' || !Array.isArray(r.tasks)) { warn(row.id); continue }
    if (['active', 'planning', 'testing'].includes(r.status)) r = { ...r, status: 'paused', note: 'Medusa closed during this run' }
    runs.set(r.id, r)
  }
  return [...runs.values()]
}
`,
  },
  'Match keyboard shortcuts': {
    'keys.js': `exports.matches = (shortcut, event) => {
  const parts = shortcut.endsWith('+') ? [...shortcut.slice(0, -1).split('+').filter(Boolean), '+'] : shortcut.split('+')
  const key = parts.pop()
  const mods = parts.map((p) => p.toLowerCase())
  if (key.toLowerCase() !== String(event.key).toLowerCase()) return false
  const symbol = key.length === 1 && !/[\\p{L}\\p{N}]/u.test(key)
  return ['ctrl', 'shift', 'alt', 'meta'].every((m) => (m === 'shift' && symbol && !mods.includes(m)) || mods.includes(m) === !!event[m + 'Key'])
}
`,
  },
  'Count capacity in one place': {
    'capacity.js': `exports.free = (member, jobs) => {
  const mine = jobs.filter((j) => j.member === member.id)
  const offered = mine.filter((j) => j.state === 'offered').length
  const accepted = mine.filter((j) => j.state === 'accepted').length
  return Math.max(0, Math.min(member.slots - offered - accepted, member.daily - member.used - offered))
}
`,
    'scheduler.js': "const { free } = require('./capacity.js')\n// The first member that can take one more job, or undefined.\nexports.pick = (members, jobs) => members.find((m) => free(m, jobs) > 0)\n",
    'snapshot.js': `const { free } = require('./capacity.js')
// What the phone shows: how many members are free, and how many jobs they can take together.
exports.snapshot = (members, jobs) => ({
  free: members.filter((m) => free(m, jobs) > 0).length,
  jobs: members.reduce((n, m) => n + free(m, jobs), 0),
})
`,
  },
  'Send only real changes': {
    'feed.js': `exports.createFeed = () => {
  const listeners = new Map()
  let next = 0, rev = 0, last
  const latest = () => ({ rev, snapshot: JSON.parse(last) })
  const call = (id) => { try { listeners.get(id)?.(latest()) } catch { listeners.delete(id) } }
  return {
    publish(snapshot) {
      const json = JSON.stringify(snapshot)
      if (json === last) return false
      last = json
      rev++
      for (const id of [...listeners.keys()]) call(id)
      return true
    },
    subscribe(listener) {
      const id = next++
      listeners.set(id, listener)
      if (rev) call(id)
      return () => listeners.delete(id)
    },
  }
}
`,
  },
  'Make a one-time code': {
    'code.js': `const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
exports.Codes = class {
  constructor(now, random) { Object.assign(this, { now, random }) }
  issue() {
    const code = Array.from({ length: 6 }, () => alphabet[this.random(32)]).join('')
    this.live = { code, ends: this.now() + 300000, wrong: 0 }
    return code
  }
  use(text) {
    if (typeof text !== 'string' || text.length !== 6 || [...text].some((c) => !alphabet.includes(c))) return 'malformed'
    if (!this.live || this.now() >= this.live.ends) return (this.live = undefined), 'expired'
    if (text === this.live.code) return (this.live = undefined), 'ok'
    if (++this.live.wrong < 5) return 'wrong'
    this.live = undefined
    return 'locked'
  }
}
`,
  },
  'Send bursts as one update': {
    'batch.js': `exports.batch = (send, ms, setTimer = setTimeout) => {
  let items = [], running
  const start = () => {
    const mine = (running = {})
    setTimer(() => { if (running === mine) fire() }, ms)
  }
  const fire = () => {
    running = undefined
    if (!items.length) return
    const now = items
    items = []
    try { send(now) } catch { items = [...now, ...items]; start() }
  }
  const push = (item) => { items.push(item); if (!running) start() }
  push.flush = fire
  return push
}
`,
  },
  'Read a stream in pieces': {
    'events.js': `exports.createReader = (onEvent) => {
  let rest = '', data = null, size = 0
  return {
    feed(chunk) {
      rest += chunk
      let at
      while ((at = rest.indexOf('\\n')) >= 0) {
        const line = rest.slice(0, at).replace(/\\r$/, '')
        rest = rest.slice(at + 1)
        size += at + 1
        if (line === '') {
          const text = data
          data = null
          size = 0
          if (text) onEvent(text.join('\\n'))
        } else if (/^data(:|$)/.test(line)) (data ??= []).push(line.slice(5).replace(/^ /, ''))
        if (size > 1000000) throw Error('Event too large')
      }
      if (size + rest.length > 1000000) throw Error('Event too large')
    },
  }
}
`,
  },
  'Refuse a folder that holds the project': {
    'folder.js': `const { win32 } = require('node:path')
const tidy = (p) => {
  const s = p.replace(/\\//g, '\\\\')
  if (!/^([a-z]:\\\\|\\\\\\\\[^\\\\]+\\\\[^\\\\]+)/i.test(s)) throw Error('Not an absolute path: ' + p)
  return win32.normalize(s).toLowerCase().replace(/\\\\+$/, '') + '\\\\'
}
exports.apart = (team, project) => {
  const [a, b] = [tidy(team), tidy(project)]
  return !a.startsWith(b) && !b.startsWith(a)
}
`,
  },
  'Show an honest success rate': {
    'history.js': `exports.summarize = (runs) => {
  const by = new Map()
  for (const r of runs) {
    const agent = r.agent || 'Unknown agent'
    by.set(agent, [...(by.get(agent) ?? []), r])
  }
  return [...by]
    .map(([agent, rs]) => {
      const ended = rs.filter((r) => ['merged', 'blocked', 'cancelled'].includes(r.status))
      const merged = rs.filter((r) => r.status === 'merged')
      const ms = merged.map((r) => r.ms).filter(Number.isFinite).sort((a, b) => a - b)
      const mid = ms.length >> 1
      return {
        agent,
        runs: rs.length,
        rate: ended.length ? Math.round((100 * merged.length) / ended.length) + '%' : 'Not known yet',
        time: ms.length ? (ms.length % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2) : null,
      }
    })
    .sort((a, b) => b.runs - a.runs || (a.agent < b.agent ? -1 : 1))
}
`,
  },
  'Write a length of time': {
    'time.js': `exports.clock = (seconds) => {
  if (!Number.isFinite(seconds)) return 'Not known'
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return s + ' s'
  const m = Math.floor(s / 60)
  if (m < 60) return m + ' min' + (s % 60 ? ' ' + (s % 60) + ' s' : '')
  return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '')
}
`,
  },
  'Turn Markdown into safe HTML': {
    'inline.js': `exports.inline = (text) => {
  const code = []
  const kept = text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/\`([^\`]+)\`/g, (_, c) => '\\u0000' + (code.push(c) - 1) + '\\u0000')
  return kept
    .replace(/\\[([^\\]]+)\\]\\(([^)\\s]*)\\)/g, (_, t, to) => (/^(https:\\/\\/|\\/|#)/.test(to) ? '<a href="' + to + '">' + t + '</a>' : t))
    .replace(/\\*\\*(?=\\S)(.+?)\\*\\*/g, '<strong>$1</strong>')
    .replace(/\\u0000(\\d+)\\u0000/g, (_, i) => '<code>' + code[i] + '</code>')
}
`,
  },
  'Name uploaded files safely': {
    'names.js': `exports.safeNames = (names) => {
  const used = new Set()
  const split = (n) => { const at = n.lastIndexOf('.'); return at > 0 ? [n.slice(0, at), n.slice(at)] : [n, ''] }
  return names.map((raw) => {
    let n = raw.split(/[\\\\/]/).pop().replace(/[<>:"|?*\\u0000-\\u001f\\u007f]/g, '_').replace(/[\\s.]+$/, '').replace(/^ +/, '') || 'file'
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(n.split('.')[0])) n = '_' + n
    let [stem, ext] = split(n)
    if (n.length > 100) stem = stem.slice(0, 100 - ext.length)
    let out = stem + ext
    for (let i = 2; used.has(out.toLowerCase()); i++) out = stem + ' (' + i + ')' + ext
    used.add(out.toLowerCase())
    return out
  })
}
`,
  },
  'Order steps that depend on each other': {
    'order.js': `exports.order = (steps) => {
  const ids = new Set()
  for (const s of steps) { if (ids.has(s.id)) throw Error('Repeated step ' + s.id); ids.add(s.id) }
  for (const s of steps) for (const d of s.depends ?? []) if (!ids.has(d)) throw Error('Unknown step ' + d)
  const waves = [], done = new Set()
  let left = steps
  while (left.length) {
    const files = new Set(), wave = []
    for (const s of left) {
      const own = s.files.map((f) => f.toLowerCase())
      if (!(s.depends ?? []).every((d) => done.has(d)) || own.some((f) => files.has(f))) continue
      own.forEach((f) => files.add(f))
      wave.push(s.id)
    }
    if (!wave.length) throw Error('Steps wait for each other: ' + left.map((s) => s.id).join(', '))
    wave.forEach((id) => done.add(id))
    left = left.filter((s) => !done.has(s.id))
    waves.push(wave)
  }
  return waves
}
`,
  },
  'Keep shared words in one list': {
    'pages.js': `exports.pages = [
  { id: 'tasks', name: 'Tasks', hint: 'Start and follow work' },
  { id: 'outputs', name: 'Outputs', hint: 'Review and merge' },
  { id: 'browser', name: 'Browser', hint: 'See what your agents read' },
  { id: 'settings', name: 'Settings', hint: 'Agents, power and approval' },
]
`,
    'sidebar.js': "const { pages } = require('./pages.js')\nexports.sidebar = () => pages.map(({ id, name }) => ({ id, name }))\n",
    'palette.js': "const { pages } = require('./pages.js')\nexports.search = (text) => pages.filter((c) => (c.name + ' ' + c.hint).toLowerCase().includes(text.toLowerCase())).map((c) => 'Go to ' + c.name)\n",
    'title.js': "const { pages } = require('./pages.js')\nexports.titleFor = (id) => { const p = pages.find((p) => p.id === id); return p ? p.name + ' · Medusa' : 'Medusa' }\n",
  },
  'Count what a patch changes': {
    'patch.js': `exports.stat = (diff) => {
  const out = []
  let now, old = 0, fresh = 0
  for (const line of diff.split(/\\r?\\n/)) {
    if (now && (old > 0 || fresh > 0)) {
      if (line.startsWith('+')) { now.added++; fresh--; continue }
      if (line.startsWith('-')) { now.removed++; old--; continue }
      if (!line.startsWith('\\\\')) { old--; fresh--; }
      continue
    }
    const hunk = /^@@ -\\d+(?:,(\\d+))? \\+\\d+(?:,(\\d+))? @@/.exec(line)
    if (line.startsWith('diff --git ')) out.push((now = { file: / b\\/(.*)$/.exec(line)?.[1] ?? '', added: 0, removed: 0 }))
    else if (hunk) { old = Number(hunk[1] ?? 1); fresh = Number(hunk[2] ?? 1) }
    else if (/^\\+\\+\\+ b\\//.test(line)) now.file = line.slice(6)
    else if (line.startsWith('rename to ')) now.file = line.slice(10)
  }
  return out
}
`,
  },
}
