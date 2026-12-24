// The benchmark's tasks (bench.ts): what each side is asked, the files it starts from, and the hidden checks that score
// it. Every task has five checks, and tests/bench-tasks.test.ts proves that each can be passed and that the starting
// files don't pass by themselves.
export type Task = {
  name: string
  goal: string
  files: Record<string, string>
  checks: string[]
  // Where in Medusa the task comes from. Shown in the export; the agents never see it.
  from?: string
}

// Each check is one expression run with the project folder as cwd; it passes when it is true and does not throw.
export const tasks: Task[] = [
  {
    name: 'Write a new module',
    goal: 'Create slug.js (CommonJS) exporting slugify(text): lowercase it, turn every run of characters that are not a-z or 0-9 into one dash, and trim dashes from both ends.',
    files: {},
    checks: [
      `require('./slug.js').slugify('Hello World') === 'hello-world'`,
      `require('./slug.js').slugify('  Many   spaces  ') === 'many-spaces'`,
      `require('./slug.js').slugify('Café & Crème!') === 'caf-cr-me'`,
      `require('./slug.js').slugify('--a--b--') === 'a-b'`,
      `require('./slug.js').slugify('') === ''`,
    ],
  },
  {
    name: 'Fix a bug',
    goal: 'sum.js throws on an empty list and joins numeric strings as text. Fix it so sum(list) returns the numeric total of numbers and numeric strings, 0 for an empty list, and throws a TypeError for anything that is not a number.',
    files: { 'sum.js': 'module.exports = (xs) => xs.reduce((a, b) => a + b)\n' },
    checks: [
      `require('./sum.js')([1, 2, 3]) === 6`,
      `require('./sum.js')([]) === 0`,
      `require('./sum.js')(['2', 3]) === 5`,
      `require('./sum.js')([1.5, '0.5']) === 2`,
      `(() => { try { require('./sum.js')([1, 'x']) } catch (e) { return e instanceof TypeError } })()`,
    ],
  },
  {
    name: 'Add a feature',
    goal: 'Add remove(id) and clearDone() to the todo list in todo.js. remove returns true when it removed an item and false otherwise; clearDone removes every done item and returns how many it removed. Ids must never be reused.',
    files: {
      'todo.js': `let items = [], next = 1
exports.add = (title) => { const t = { id: next++, title, done: false }; items.push(t); return t.id }
exports.done = (id) => { const t = items.find((t) => t.id === id); if (t) t.done = true }
exports.list = () => items.map((t) => ({ ...t }))
`,
    },
    checks: [
      `(() => { const t = require('./todo.js'); const a = t.add('a'); return t.remove(a) === true && t.list().length === 0 })()`,
      `require('./todo.js').remove(999) === false`,
      `(() => { const t = require('./todo.js'); t.done(t.add('b')); t.add('c'); return t.clearDone() === 1 && t.list().length === 1 })()`,
      `(() => { const t = require('./todo.js'); const ids = t.list().map((x) => x.id); return !ids.includes(t.add('d')) && t.add('e') > 3 })()`,
      `require('./todo.js').clearDone() === 0`,
    ],
  },
  {
    // Touches several files, so planning, review and retries cost what they cost on real work.
    name: 'Change several files',
    goal: 'price.js and cart.js round money with Math.round(x * 100) / 100, which rounds 1.005 down to 1. Add money.js exporting round2(x), which rounds half away from zero to two decimals (1.005 to 1.01, -1.005 to -1.01), and make price.js and cart.js use it.',
    files: {
      'price.js': 'exports.withTax = (price, rate) => Math.round(price * (1 + rate) * 100) / 100\n',
      'cart.js': 'exports.total = (items) => Math.round(items.reduce((sum, i) => sum + i.price * i.qty, 0) * 100) / 100\n',
    },
    checks: [
      `require('./money.js').round2(1.005) === 1.01`,
      `require('./money.js').round2(-1.005) === -1.01`,
      `require('./price.js').withTax(1, 0.005) === 1.01`,
      `require('./cart.js').total([{ price: 1.005, qty: 1 }]) === 1.01`,
      `require('fs').readFileSync('./price.js', 'utf8').includes('money') && require('fs').readFileSync('./cart.js', 'utf8').includes('money')`,
    ],
  },
  // The rest are changes Medusa itself needed, cut down to a few plain JavaScript files. `from` names the original;
  // some of the starting files here are simpler or more broken than Medusa's ever were.
  {
    name: 'Merge two PATHs',
    from: 'src/providers.ts, mergePath: finding an agent CLI that was installed while Medusa was open',
    goal: 'Create path.js exporting mergePath(current, saved). Both are Windows PATH strings, folders separated by ";". Return one PATH string: the folders of current, then those of saved that are not there yet, in order. Two folders are the same when they differ only in letter case or in trailing backslashes; keep the spelling that came first. Trim spaces around a folder and drop empty ones.',
    files: {},
    checks: [
      `require('./path.js').mergePath('C:\\\\a;C:\\\\b', 'C:\\\\c') === 'C:\\\\a;C:\\\\b;C:\\\\c'`,
      `require('./path.js').mergePath('C:\\\\A', 'c:\\\\a;C:\\\\a\\\\;D:\\\\x') === 'C:\\\\A;D:\\\\x'`,
      `require('./path.js').mergePath(' C:\\\\a ; ;', ';C:\\\\b;') === 'C:\\\\a;C:\\\\b'`,
      `require('./path.js').mergePath('', '') === ''`,
      `require('./path.js').mergePath('C:\\\\a;C:\\\\a', 'C:\\\\b;c:\\\\B') === 'C:\\\\a;C:\\\\b'`,
    ],
  },
  {
    name: 'Keep a server on the private network',
    from: 'src/remote.ts, privateIP (a9c5dd7): the phone link must never answer the internet',
    goal: 'allow.js decides whether a peer address may connect, but it matches text, so 10.evil.com and 172.200.0.1 pass and IPv6 is refused. Fix allowed(ip) so it returns true only for: IPv4 127/8, 10/8, 172.16/12, 192.168/16 and 169.254/16; the same addresses written as IPv4-mapped IPv6 (::ffff:10.0.0.5, any letter case); and IPv6 ::1, fc00::/7 and fe80::/10. Anything else, including text that is not an address or has a number over 255, returns false.',
    files: { 'allow.js': "exports.allowed = (ip) => ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('172.') || ip === '127.0.0.1'\n" },
    checks: [
      `['127.0.0.1', '127.9.9.9', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.20', '169.254.3.4'].every(require('./allow.js').allowed)`,
      `!['172.15.0.1', '172.32.0.1', '172.200.0.1', '192.169.1.1', '8.8.8.8', '11.0.0.1', '100.64.0.1'].some((ip) => require('./allow.js').allowed(ip))`,
      `!['10.evil.com', '10.0.0', '10.0.0.256', '10.0.0.1.2', '', 'localhost'].some((ip) => require('./allow.js').allowed(ip))`,
      `['::ffff:10.0.0.5', '::FFFF:192.168.1.1', '::1', 'fe80::1', 'fd12:3456::1', 'fc00::1'].every((ip) => require('./allow.js').allowed(ip))`,
      `!['::ffff:8.8.8.8', '2001:db8::1', '::2', 'ff02::1', 'fec0::1'].some((ip) => require('./allow.js').allowed(ip))`,
    ],
  },
  {
    name: 'Read odd command output',
    from: 'src/remote.ts, publicFrom: PowerShell prints one network as an object and several as a list',
    goal: 'networks.js reads the JSON a PowerShell command prints and returns the names of the public networks. The command prints a list for several networks, a single object for one, and nothing for none, and the category is the number 0 or the text "Public". Today it only handles a list with numbers. Fix publicNames(output) for all of these. It returns an array of names (InterfaceAlias), skips entries that are null or have no name, and still throws when the output is not JSON.',
    files: { 'networks.js': 'exports.publicNames = (output) => JSON.parse(output).filter((n) => n.NetworkCategory === 0).map((n) => n.InterfaceAlias)\n' },
    checks: [
      `require('./networks.js').publicNames('[{"InterfaceAlias":"Wi-Fi","NetworkCategory":0},{"InterfaceAlias":"Ethernet","NetworkCategory":1}]').join() === 'Wi-Fi'`,
      `require('./networks.js').publicNames('{"InterfaceAlias":"Wi-Fi","NetworkCategory":"Public"}').join() === 'Wi-Fi'`,
      `require('./networks.js').publicNames('').length === 0 && require('./networks.js').publicNames(' \\r\\n').length === 0`,
      `require('./networks.js').publicNames('[null,{"NetworkCategory":0},{"InterfaceAlias":"A","NetworkCategory":0},{"InterfaceAlias":"B","NetworkCategory":"Private"}]').join() === 'A'`,
      `(() => { try { require('./networks.js').publicNames('Access denied') } catch { return true } })()`,
    ],
  },
  {
    name: 'Tell a rate limit from a line number',
    from: 'src/providers.ts (7a4e8f6): any 429 in a message was taken for a rate limit',
    goal: 'limits.js calls every message that contains 429 a rate limit, so "error at line 429" counts as one. Fix isRateLimit(message): it is true when the message says "rate limit" or "usage limit" (any letter case, a space, dash or underscore between the words), says "too many requests" (any case), or gives 429 as an HTTP status, which means 429 directly follows the word HTTP, status, code or error, with only spaces, colons, quotes, slashes, dots, version digits such as "/1.1", or the words "code" and "status" between them. Everything else is false.',
    files: { 'limits.js': 'exports.isRateLimit = (message) => /429|rate limit/.test(message)\n' },
    checks: [
      `['Rate limit reached', 'rate_limit_error', 'usage-limit hit', 'Too Many Requests'].every((m) => require('./limits.js').isRateLimit(m))`,
      `['HTTP 429', 'HTTP/1.1 429', 'status: 429', '{"status":429}', 'Error 429', 'status code 429'].every((m) => require('./limits.js').isRateLimit(m))`,
      `!['error at line 429', 'src/app.ts:429:10', 'wrote 429 bytes', 'test 429 passed'].some((m) => require('./limits.js').isRateLimit(m))`,
      `!['HTTP 4290', 'status 14290', 'limit the rate', 'ok', ''].some((m) => require('./limits.js').isRateLimit(m))`,
      `require('./limits.js').isRateLimit('line 429: HTTP status 429')`,
    ],
  },
  {
    name: 'Shorten a line without breaking a word',
    from: 'src/checklist.ts, clip: step results on the phone are at most 140 characters',
    goal: 'Create clip.js exporting clip(text, max). First turn every run of white space and control characters into one space and trim the ends. If the result fits in max characters, return it. Otherwise cut it so that, with a "…" added, it is at most max characters: cut at the last space that fits, but if that would leave fewer than half of max characters, cut inside the word instead. Remove spaces and any of , ; : - left at the end before the "…". Never cut an emoji (a surrogate pair) in half.',
    files: {},
    checks: [
      `require('./clip.js').clip('  a\\n\\tb\\u0007 c ', 10) === 'a b c'`,
      `require('./clip.js').clip('Added a dark theme toggle', 18) === 'Added a dark…'`,
      `require('./clip.js').clip('Supercalifragilistic', 10) === 'Supercali…'`,
      `require('./clip.js').clip('Fixed the cart, then stopped', 18) === 'Fixed the cart…'`,
      `(() => { const s = require('./clip.js').clip('\\u{1f600}'.repeat(6), 6); return s.endsWith('…') && s.length <= 6 && !/[\\ud800-\\udbff](?![\\udc00-\\udfff])/.test(s) })()`,
    ],
  },
  {
    name: 'Keep keys out of a log',
    from: 'src/checklist.ts, redact: agent output is shown on the phone and must not carry a credential',
    goal: 'Create redact.js exporting redact(text). Replace each credential with [redacted] and leave everything else as it is. A credential is: a token that starts with sk-, ghp_, gho_ or github_pat_ followed by at least 16 letters, digits, dashes or underscores; whatever follows "Bearer " (any case) up to the next space, quote or comma, keeping the word Bearer; the value after a name ending in password, secret, token or api_key or apikey (any case) and an = or : sign (spaces allowed), up to the next space, quote or comma, where the value may be in single or double quotes, keeping the name, the sign and the quotes; and the password part of a web address like https://user:pass@host, keeping the user name. A value that is empty stays empty.',
    files: {},
    checks: [
      `require('./redact.js').redact('key sk-abcdefghijklmnop1234 and ghp_ABCDEFGHIJKLMNOPQRST end') === 'key [redacted] and [redacted] end'`,
      `require('./redact.js').redact('Authorization: Bearer abc.def-ghi, next') === 'Authorization: Bearer [redacted], next'`,
      `require('./redact.js').redact('DB_PASSWORD=hunter2 api_key: "xyz 1" MY_TOKEN = abc') === 'DB_PASSWORD=[redacted] api_key: "[redacted]" MY_TOKEN = [redacted]'`,
      `require('./redact.js').redact('git clone https://me:s3cret@github.com/a/b') === 'git clone https://me:[redacted]@github.com/a/b'`,
      `['The task-sk-short token helped', 'password reset page works', 'https://example.com:8080/a@b', 'sk-1234'].every((s) => require('./redact.js').redact(s) === s)`,
    ],
  },
  {
    name: 'Match files to owners',
    from: 'src/work.ts, owns: warning when a plan takes files TASKS.md gives to someone else',
    goal: 'Create owns.js exporting owns(scope, file), both relative paths. Compare without regard to letter case, treat \\ as /, and ignore a leading ./ on either. A scope ending in / owns everything below that folder. A scope with * is a pattern: * matches any characters except /, and ** matches any characters including /. Any other scope owns the file with exactly that path, and, if it has no dot in its last part, also everything below it as a folder. Characters such as . + ( ) in a scope mean themselves.',
    files: {},
    checks: [
      `(() => { const { owns } = require('./owns.js'); return owns('src/', 'src/a/b.ts') && owns('SRC\\\\ui.tsx', './src/ui.tsx') && !owns('src/', 'srcs/a.ts') })()`,
      `(() => { const { owns } = require('./owns.js'); return owns('src/*.css', 'src/ui.css') && !owns('src/*.css', 'src/a/ui.css') && !owns('src/*.css', 'src/uixcss') })()`,
      `(() => { const { owns } = require('./owns.js'); return owns('mobile/**', 'mobile/src/lib.rs') && owns('**/*.md', 'docs/a/b.md') && !owns('mobile/**', 'mobiles/x') })()`,
      `(() => { const { owns } = require('./owns.js'); return owns('website', 'website/site.js') && owns('website', 'website') && !owns('src/ui.tsx', 'src/ui.tsx/x') && !owns('web', 'website/a') })()`,
      `(() => { const { owns } = require('./owns.js'); return owns('app/(home)/a+b.ts', 'app/(home)/a+b.ts') && !owns('src/a.ts', 'src/axts') })()`,
    ],
  },
  {
    name: 'Read a table from Markdown',
    from: 'src/work.ts, assignments: Medusa reads who owns what from a project\'s TASKS.md',
    goal: 'Create table.js exporting rows(markdown). Find the first Markdown table (a header line, then a line of dashes such as |---|:-:|) and return its data rows as an array of objects keyed by the header names. Cells are trimmed, and *, _ and ` are removed from headers and cells. Outer pipes are optional. \\| inside a cell is a plain |. Missing cells are "", and extra cells are dropped. The table ends at the first line without a pipe. Text in a fenced code block (```) is not a table. Return [] when there is no table.',
    files: {},
    checks: [
      `JSON.stringify(require('./table.js').rows('# T\\n\\n| Piece | Owner |\\n|---|---|\\n| **A** app | \`Ana\` |\\n| B | Bo |\\n\\nEnd | x')) === '[{"Piece":"A app","Owner":"Ana"},{"Piece":"B","Owner":"Bo"}]'`,
      `JSON.stringify(require('./table.js').rows('a | b\\n:-: | ---\\n1 | 2')) === '[{"a":"1","b":"2"}]'`,
      `JSON.stringify(require('./table.js').rows('| a | b |\\n|---|---|\\n| 1 |\\n| 1 | 2 | 3 |\\n| x \\\\| y | z |')) === '[{"a":"1","b":""},{"a":"1","b":"2"},{"a":"x | y","b":"z"}]'`,
      `JSON.stringify(require('./table.js').rows('\`\`\`\\n| a |\\n|---|\\n| 1 |\\n\`\`\`\\n\\n| b |\\n|---|\\n| 2 |')) === '[{"b":"2"}]'`,
      `require('./table.js').rows('no | table\\nhere | either').length === 0 && require('./table.js').rows('').length === 0`,
    ],
  },
  {
    name: 'Write and read CSV',
    from: '.github/scripts/traffic.mjs, csv: the archive of the repository\'s traffic',
    goal: 'csv.js breaks when a value holds a comma, a quote or a line break. Fix stringify(rows) and parse(text). rows is an array of arrays. stringify quotes a value only when it needs it (it holds a comma, a quote, \\n or \\r), doubles quotes inside it, writes null and undefined as nothing, joins rows with \\n and ends with one \\n. parse gives back an array of arrays of strings, understands quoted values with line breaks inside, accepts \\r\\n or \\n between rows, and does not add a row for a final line break. parse("") is [].',
    files: {
      'csv.js': `exports.stringify = (rows) => rows.map((r) => r.join(',')).join('\\n')
exports.parse = (text) => text.split('\\n').map((l) => l.split(','))
`,
    },
    checks: [
      `require('./csv.js').stringify([['a', 1], ['x,y', 'say "hi"'], [null, undefined]]) === 'a,1\\n"x,y","say ""hi"""\\n,\\n'`,
      `JSON.stringify(require('./csv.js').parse('a,b\\r\\n1,2\\n')) === '[["a","b"],["1","2"]]'`,
      `JSON.stringify(require('./csv.js').parse('"x,y","say ""hi""","two\\nlines"\\n,')) === '[["x,y","say \\\\"hi\\\\"","two\\\\nlines"],["",""]]'`,
      `(() => { const { parse, stringify } = require('./csv.js'); const rows = [['a,b', 'c"d', 'e\\nf', 'g\\rh', ''], ['1', ' 2 ', '', '', '3']]; return JSON.stringify(parse(stringify(rows))) === JSON.stringify(rows) })()`,
      `require('./csv.js').parse('').length === 0 && require('./csv.js').stringify([]) === ''`,
    ],
  },
  {
    name: 'Update one row of a report',
    from: '.github/scripts/metrics.mjs, upsert: one row a day in the launch metrics',
    goal: 'Create sheet.js exporting upsert(text, header, row). text is a CSV file whose first column is a date (YYYY-MM-DD); header and row are single CSV lines. Return the new file: the header first, then the rows sorted by date, oldest first, with row in place of an older row for the same date. An empty text gives the header and the row. If the first line of text is a different header, keep its rows and write the new header. Blank lines are dropped, \\r\\n becomes \\n, and the file ends with one \\n.',
    files: {},
    checks: [
      `require('./sheet.js').upsert('', 'date,n', '2026-12-20,5') === 'date,n\\n2026-12-20,5\\n'`,
      `require('./sheet.js').upsert('date,n\\n2026-12-20,5\\n', 'date,n', '2026-12-20,6') === 'date,n\\n2026-12-20,6\\n'`,
      `require('./sheet.js').upsert('date,n\\r\\n2026-12-22,7\\r\\n\\r\\n2026-12-20,5', 'date,n', '2026-12-21,6') === 'date,n\\n2026-12-20,5\\n2026-12-21,6\\n2026-12-22,7\\n'`,
      `require('./sheet.js').upsert('day,count\\n2026-12-20,5\\n', 'date,n', '2026-12-21,6') === 'date,n\\n2026-12-20,5\\n2026-12-21,6\\n'`,
      `require('./sheet.js').upsert('2026-12-20,5\\n', 'date,n', '2026-12-19,6') === 'date,n\\n2026-12-19,6\\n2026-12-20,5\\n'`,
    ],
  },
  {
    name: 'Sum up usage limits',
    from: 'src/windows.ts: each provider names its 5-hour and weekly limits differently',
    goal: 'Create windows.js exporting windows(limits). Each limit is { name, left, reset }, where left is percent left or null when unknown. Names that contain "5h", "5-hour" or "five_hour" (any case) belong to the window "5h"; names that contain "7d", "weekly", "week" or "seven_day" belong to "week"; any other name is a window of its own, in lower case and trimmed. Return one { window, left, reset } for each window: the entry with the least left of the known ones, or left null when none is known, with that entry\'s reset (null when missing). Limit left to 0-100. Order: "5h", "week", then the others in the order they first appear.',
    files: {},
    checks: [
      `JSON.stringify(require('./windows.js').windows([{ name: 'primary 7d', left: 80, reset: 9 }, { name: 'primary 5h', left: 40, reset: 5 }])) === '[{"window":"5h","left":40,"reset":5},{"window":"week","left":80,"reset":9}]'`,
      `JSON.stringify(require('./windows.js').windows([{ name: 'a Weekly', left: 30, reset: 1 }, { name: 'seven_day', left: 20, reset: 2 }, { name: 'week', left: null }])) === '[{"window":"week","left":20,"reset":2}]'`,
      `JSON.stringify(require('./windows.js').windows([{ name: ' Credits ', left: null }, { name: 'Five_Hour', left: 0 }])) === '[{"window":"5h","left":0,"reset":null},{"window":"credits","left":null,"reset":null}]'`,
      `JSON.stringify(require('./windows.js').windows([{ name: '5-hour', left: 140 }, { name: 'week', left: -3 }]).map((w) => w.left)) === '[100,0]'`,
      `require('./windows.js').windows([]).length === 0`,
    ],
  },
  {
    name: 'Load what can be loaded',
    from: 'src/store.ts (1da9e9f): loading saved runs past a damaged row',
    goal: 'store.js loads saved runs, and one damaged row makes the whole load throw. Fix load(rows, warn): rows is an array of { id, data } with data as JSON text. Return the runs that can be read, in order. Skip a row whose data is not JSON, or is not an object with a string goal and a tasks array, and call warn(id) once for each. If two rows hold the same run id (the id inside the data), keep the later one in the earlier one\'s place. A run that was active, planning or testing when the app closed comes back as paused with the note "Medusa closed during this run". warn may be missing.',
    files: { 'store.js': 'exports.load = (rows) => rows.map((r) => JSON.parse(r.data))\n' },
    checks: [
      `(() => { const bad = []; const r = require('./store.js').load([{ id: 'a', data: '{"id":"a","goal":"x","status":"ready","tasks":[]}' }, { id: 'b', data: '{bad' }], (id) => bad.push(id)); return r.length === 1 && r[0].id === 'a' && r[0].status === 'ready' && bad.join() === 'b' })()`,
      `(() => { const bad = []; const r = require('./store.js').load(['null', '[]', '7', '{"id":"d","goal":1,"tasks":[]}', '{"id":"e","goal":"x"}'].map((data, i) => ({ id: 'r' + i, data })), (id) => bad.push(id)); return r.length === 0 && bad.join() === 'r0,r1,r2,r3,r4' })()`,
      `require('./store.js').load(['active', 'planning', 'testing', 'merged'].map((status, i) => ({ id: String(i), data: JSON.stringify({ id: String(i), goal: 'g', status, tasks: [], note: 'n' }) }))).map((r) => r.status + ':' + r.note).join('|') === 'paused:Medusa closed during this run|paused:Medusa closed during this run|paused:Medusa closed during this run|merged:n'`,
      `require('./store.js').load([{ id: '1', data: '{"id":"a","goal":"old","tasks":[]}' }, { id: '2', data: '{"id":"b","goal":"b","tasks":[]}' }, { id: '3', data: '{"id":"a","goal":"new","tasks":[]}' }]).map((r) => r.goal).join() === 'new,b'`,
      `require('./store.js').load([{ id: 'x', data: '' }]).length === 0`,
    ],
  },
  {
    name: 'Match keyboard shortcuts',
    from: 'src/shortcuts.ts: keyboard shortcuts for pages, a new run and settings',
    goal: 'Create keys.js exporting matches(shortcut, event). shortcut is text such as "Ctrl+Shift+K", "Ctrl+," or "?"; event has key, ctrlKey, shiftKey, altKey and metaKey, any of which may be missing (false). The last part is the key and the parts before it are the modifiers Ctrl, Shift, Alt and Meta, in any order and letter case. Letters compare without regard to case. All modifiers must be exactly those named, except that Shift is ignored when the key is not a letter, a digit or a named key like Enter and the shortcut does not name Shift (since typing "?" needs Shift). "Ctrl++" means Ctrl and the plus key.',
    files: {},
    checks: [
      `(() => { const { matches: m } = require('./keys.js'); return m('Ctrl+Shift+K', { key: 'K', ctrlKey: true, shiftKey: true }) && m('shift+ctrl+k', { key: 'k', ctrlKey: true, shiftKey: true }) })()`,
      `(() => { const { matches: m } = require('./keys.js'); return !m('Ctrl+K', { key: 'K', ctrlKey: true, shiftKey: true }) && !m('Ctrl+K', { key: 'k', ctrlKey: true, altKey: true }) && !m('Ctrl+K', { key: 'k' }) && !m('K', { key: 'k', metaKey: true }) })()`,
      `(() => { const { matches: m } = require('./keys.js'); return m('?', { key: '?', shiftKey: true }) && m('Ctrl+,', { key: ',', ctrlKey: true }) && !m('Shift+?', { key: '?' }) })()`,
      `(() => { const { matches: m } = require('./keys.js'); return m('Ctrl++', { key: '+', ctrlKey: true, shiftKey: true }) && m('+', { key: '+' }) && !m('Ctrl++', { key: '+' }) })()`,
      `(() => { const { matches: m } = require('./keys.js'); return m('Enter', { key: 'Enter' }) && !m('Enter', { key: 'Enter', shiftKey: true }) && m('Ctrl+1', { key: '1', ctrlKey: true }) && !m('Ctrl+1', { key: '1', ctrlKey: true, shiftKey: true }) })()`,
    ],
  },
  {
    name: 'Count capacity in one place',
    from: 'src/pool-capacity.ts (5e2088f): the phone showed a free volunteer whose only slot was taken',
    goal: 'scheduler.js and snapshot.js each count a member\'s free capacity in their own way, and both are wrong: snapshot.js ignores work already accepted, and scheduler.js ignores offers waiting for an answer. Create capacity.js exporting free(member, jobs), and make both files use it instead of counting themselves. A member has slots (how many jobs at once), daily (how many jobs a day) and used (jobs already counted today). For that member\'s jobs (job.member === member.id), "offered" and "accepted" jobs take a slot, and "offered" jobs also reserve one of the day\'s jobs, since accepted ones are already in used. free returns how many more jobs the member can take now, never below 0. Keep what the two files export.',
    files: {
      'scheduler.js': `// The first member that can take one more job, or undefined.
exports.pick = (members, jobs) =>
  members.find((m) => m.used < m.daily && jobs.filter((j) => j.member === m.id && j.state === 'accepted').length < m.slots)
`,
      'snapshot.js': `// What the phone shows: how many members are free, and how many jobs they can take together.
exports.snapshot = (members, jobs) => ({
  free: members.filter((m) => m.used < m.daily).length,
  jobs: members.reduce((n, m) => n + Math.min(m.slots, m.daily - m.used), 0),
})
`,
    },
    checks: [
      `require('./capacity.js').free({ id: 'a', slots: 3, daily: 10, used: 1 }, [{ member: 'a', state: 'accepted' }, { member: 'a', state: 'offered' }, { member: 'b', state: 'offered' }, { member: 'a', state: 'done' }]) === 1`,
      `require('./capacity.js').free({ id: 'a', slots: 5, daily: 3, used: 2 }, [{ member: 'a', state: 'offered' }]) === 0 && require('./capacity.js').free({ id: 'a', slots: 1, daily: 1, used: 4 }, []) === 0`,
      `(() => { const m = [{ id: 'a', slots: 1, daily: 5, used: 0 }, { id: 'b', slots: 1, daily: 5, used: 0 }]; const { pick } = require('./scheduler.js'); return pick(m, [{ member: 'a', state: 'offered' }]).id === 'b' && pick(m, [{ member: 'a', state: 'offered' }, { member: 'b', state: 'accepted' }]) === undefined })()`,
      `JSON.stringify(require('./snapshot.js').snapshot([{ id: 'a', slots: 1, daily: 5, used: 1 }, { id: 'b', slots: 2, daily: 5, used: 0 }], [{ member: 'a', state: 'accepted' }])) === '{"free":1,"jobs":2}'`,
      `['scheduler.js', 'snapshot.js'].every((f) => { const s = require('fs').readFileSync('./' + f, 'utf8'); return s.includes('capacity') && !s.includes('daily') })`,
    ],
  },
  {
    name: 'Send only real changes',
    from: 'src/remote.ts, body: a phone gets a new revision only when something changed',
    goal: 'feed.js sends every snapshot to every listener, even when nothing changed. Fix createFeed(). publish(snapshot) compares the snapshot\'s JSON with the last one published: if it is the same, do nothing and return false; if not, add 1 to the revision, call each listener with { rev, snapshot } and return true. subscribe(listener) calls the listener at once with the latest { rev, snapshot } if there is one, and returns a function that unsubscribes it. The first revision is 1. A listener that throws must not stop the others and is unsubscribed. A listener that unsubscribes itself or another while being called must not make anyone miss an update they are still subscribed to. Changing the snapshot object after publishing it must not change what a later comparison or a new listener sees.',
    files: {
      'feed.js': `exports.createFeed = () => {
  const listeners = []
  return {
    publish(snapshot) { for (const l of listeners) l({ snapshot }); return true },
    subscribe(listener) { listeners.push(listener); return () => listeners.splice(listeners.indexOf(listener), 1) },
  }
}
`,
    },
    checks: [
      `(() => { const f = require('./feed.js').createFeed(); const got = []; f.subscribe((x) => got.push(x.rev + ':' + x.snapshot.a)); return f.publish({ a: 1 }) === true && f.publish({ a: 1 }) === false && f.publish({ a: 2 }) === true && got.join() === '1:1,2:2' })()`,
      `(() => { const f = require('./feed.js').createFeed(); f.publish({ a: 1 }); f.publish({ a: 2 }); const got = []; f.subscribe((x) => got.push(x.rev + ':' + x.snapshot.a)); return got.join() === '2:2' })()`,
      `(() => { const f = require('./feed.js').createFeed(); let bad = 0, good = 0; f.subscribe(() => { bad++; throw Error('x') }); f.subscribe(() => good++); f.publish({ a: 1 }); f.publish({ a: 2 }); return bad === 1 && good === 2 })()`,
      `(() => { const f = require('./feed.js').createFeed(); const got = []; const off = f.subscribe(() => { got.push('a'); off() }); f.subscribe(() => got.push('b')); f.subscribe(() => got.push('c')); f.publish(1); f.publish(2); return got.join('') === 'abcbc' })()`,
      `(() => { const f = require('./feed.js').createFeed(); const s = { list: [1] }; f.publish(s); s.list.push(2); let seen; f.subscribe((x) => (seen = JSON.stringify(x.snapshot))); return seen === '{"list":[1]}' && f.publish(s) === true })()`,
    ],
  },
  {
    name: 'Make a one-time code',
    from: 'src/remote.ts, consumePair: pairing a phone with a six-character code',
    goal: 'Create code.js exporting a class Codes, made with new Codes(now, random): now() gives the time in milliseconds, and random(n) a whole number from 0 to n - 1. issue() makes a code of six characters, each picked with random(32) from ABCDEFGHJKLMNPQRSTUVWXYZ23456789, replaces any earlier code and returns the new one. use(text) returns "malformed" when text is not a string of six of those characters, without counting it as a try; "expired" when there is no code or 300000 ms have passed since it was issued; "ok" when it matches, which uses the code up; "wrong" when it does not; and "locked" on the fifth wrong try, after which the code is gone.',
    files: {},
    checks: [
      `(() => { const { Codes } = require('./code.js'); let i = 0; const c = new Codes(() => 0, () => i++); return c.issue() === 'ABCDEF' && c.use('ABCDEF') === 'ok' && c.use('ABCDEF') === 'expired' })()`,
      `(() => { const { Codes } = require('./code.js'); let t = 0; const c = new Codes(() => t, () => 31); const code = c.issue(); t = 299999; const early = c.use('AAAAAA'); t = 300000; return code === '999999' && early === 'wrong' && c.use(code) === 'expired' })()`,
      `(() => { const { Codes } = require('./code.js'); const c = new Codes(() => 0, () => 0); const code = c.issue(); const got = [1, 2, 3, 4, 5].map(() => c.use('BBBBBB')); return got.join() === 'wrong,wrong,wrong,wrong,locked' && c.use(code) === 'expired' })()`,
      `(() => { const { Codes } = require('./code.js'); const c = new Codes(() => 0, () => 0); c.issue(); return ['aaaaaa', 'AAAAA', 'AAAAAAA', 'AAAAA0', 'AAAAAI', 5, null, undefined].every((x) => c.use(x) === 'malformed') && c.use('AAAAAA') === 'ok' })()`,
      `(() => { const { Codes } = require('./code.js'); let n = 0; const c = new Codes(() => 0, () => n); const a = c.issue(); n = 1; const b = c.issue(); return c.use(a) === 'wrong' && c.use(b) === 'ok' && new Codes(() => 0, () => 0).use('AAAAAA') === 'expired' })()`,
    ],
  },
  {
    name: 'Send bursts as one update',
    from: 'src/remote.ts, push: at most one update to the phone every 250 ms',
    goal: 'Create batch.js exporting batch(send, ms, setTimer). It returns a function push(item). The first push starts a timer with setTimer(callback, ms); pushes while it runs only join the batch; when it fires, send is called once with an array of the items, oldest first, and the next push starts a new timer. If send throws, the error is not thrown out of the timer, and the items go in front of the next batch, which starts its own timer at once. push.flush() sends what is waiting right now (doing nothing when empty), and the timer that was running then sends nothing. setTimer is setTimeout when it is not given.',
    files: {},
    checks: [
      `(() => { const t = [], out = []; const p = require('./batch.js').batch((x) => out.push(x.join('')), 250, (f, ms) => t.push([f, ms])); p('a'); p('b'); const one = t.length === 1 && t[0][1] === 250 && !out.length; t[0][0](); p('c'); t[1][0](); return one && out.join() === 'ab,c' && t.length === 2 })()`,
      `(() => { const t = [], out = []; let bad = true; const p = require('./batch.js').batch((x) => { if (bad) { bad = false; throw Error('x') } out.push(x.join('')) }, 1, (f) => t.push(f)); p('a'); p('b'); t[0](); p('c'); t[1](); return out.join() === 'abc' && t.length === 2 })()`,
      `(() => { const t = [], out = []; const p = require('./batch.js').batch((x) => out.push(x.join('')), 1, (f) => t.push(f)); p('a'); p.flush(); t[0](); p.flush(); return out.join() === 'a' })()`,
      `(() => { const t = [], out = []; const p = require('./batch.js').batch((x) => out.push(x.join('')), 1, (f) => t.push(f)); p('a'); p.flush(); p('b'); const two = t.length === 2; t[0](); const early = out.join(); t[1](); return two && early === 'a' && out.join() === 'a,b' })()`,
      `(() => { const p = require('./batch.js').batch(() => {}, 1); p('a'); return typeof p.flush === 'function' })()`,
    ],
  },
  {
    name: 'Read a stream in pieces',
    from: 'mobile/src/api.rs, read_sse: live updates arrive cut at any byte',
    goal: 'events.js reads Server-Sent Events but expects each chunk to hold whole events. Fix createReader(onEvent) so feed(chunk), where chunk is a string cut anywhere, calls onEvent(text) once per event. An event ends at an empty line. Lines end in \\n or \\r\\n, and a \\r\\n can be split between two chunks. The text is the event\'s data: lines joined with \\n; one space after the colon is dropped. Lines that start with a colon and fields other than data are ignored, and an event without data calls nothing. If a single event grows past 1000000 characters, feed throws an Error whose message contains "too large".',
    files: { 'events.js': "exports.createReader = (onEvent) => ({ feed: (chunk) => chunk.split('\\n\\n').filter(Boolean).forEach((e) => onEvent(e.replace('data: ', ''))) })\n" },
    checks: [
      `(() => { const got = []; const r = require('./events.js').createReader((x) => got.push(x)); for (const c of 'data: {"a":1}\\n\\n: ping\\n\\ndata: two\\n\\n') r.feed(c); return got.join('|') === '{"a":1}|two' })()`,
      `(() => { const got = []; const r = require('./events.js').createReader((x) => got.push(x)); r.feed('data: a\\r'); r.feed('\\ndata:b\\r\\n\\r'); r.feed('\\ndata:  c\\n\\n'); return got.join('|') === 'a\\nb| c' })()`,
      `(() => { const got = []; const r = require('./events.js').createReader((x) => got.push(x)); r.feed('event: x\\nid: 1\\n\\n:data: no\\n\\nretry: 5\\ndata: yes\\n\\ndata: later'); return got.join('|') === 'yes' })()`,
      `(() => { const got = []; const r = require('./events.js').createReader((x) => got.push(x)); r.feed('data\\n\\ndata:\\n\\ndatabase: x\\n\\n'); return got.every((x) => x === '') && got.length >= 1 && got.length <= 2 })()`,
      `(() => { const r = require('./events.js').createReader(() => {}); try { for (let i = 0; i < 30; i++) r.feed('data: ' + 'x'.repeat(50000) + '\\n') } catch (e) { return /too large/.test(e.message) } })()`,
    ],
  },
  {
    name: 'Refuse a folder that holds the project',
    from: 'src/team.ts (cbcbee0): a drive root that holds the repository was accepted as the team folder',
    goal: 'folder.js checks that a team folder and the project folder are apart, but it compares text, so "C:\\" is accepted although the project is inside it, and "C:\\work2" is refused next to "C:\\work". Fix apart(team, project) for absolute Windows paths: return false when they are the same folder or one is inside the other, and true otherwise. Letter case, / instead of \\, repeated slashes, trailing slashes and the parts . and .. must not matter. \\\\server\\share paths count as roots of their own. If either path is not absolute, throw an Error.',
    files: { 'folder.js': 'exports.apart = (team, project) => !project.startsWith(team)\n' },
    checks: [
      `(() => { const { apart } = require('./folder.js'); return !apart('C:\\\\', 'C:\\\\code\\\\app') && !apart('C:\\\\code\\\\app', 'C:\\\\code') && !apart('c:/Code/App/', 'C:\\\\code\\\\app') })()`,
      `(() => { const { apart } = require('./folder.js'); return apart('C:\\\\work2', 'C:\\\\work') && apart('C:\\\\work', 'C:\\\\work2') && apart('D:\\\\', 'C:\\\\code') })()`,
      `(() => { const { apart } = require('./folder.js'); return !apart('C:\\\\a\\\\..\\\\code', 'C:\\\\\\\\code\\\\.\\\\app') && apart('C:\\\\code\\\\..\\\\team', 'C:\\\\code') })()`,
      `(() => { const { apart } = require('./folder.js'); return apart('\\\\\\\\nas\\\\team', '\\\\\\\\nas\\\\code') && !apart('\\\\\\\\NAS\\\\team', '//nas/team/app') })()`,
      `['code', '', '..\\\\x', 'C:code'].every((p) => { try { require('./folder.js').apart(p, 'C:\\\\code') } catch (e) { return e instanceof Error } })`,
    ],
  },
  {
    name: 'Show an honest success rate',
    from: 'src/history.tsx, summarize (26b74ca): usage history showed "Unknown%"',
    goal: 'history.js shows "NaN%" for an agent with no finished runs and counts runs that are still going. Fix summarize(runs). A run has agent, status and ms (how long it took, maybe missing). Return one object per agent, sorted by most runs and then by name: { agent, runs, rate, time }. runs counts all of the agent\'s runs. rate is the share of merged runs among those that are merged, blocked or cancelled, as text like "67%" (rounded), or "Not known yet" when there are none. time is the median ms of the merged runs that have one (the mean of the middle two when even), or null. A missing agent is "Unknown agent".',
    files: {
      'history.js': `exports.summarize = (runs) => {
  const by = {}
  for (const r of runs) (by[r.agent] ??= []).push(r)
  return Object.entries(by).map(([agent, rs]) => ({ agent, runs: rs.length, rate: Math.round((100 * rs.filter((r) => r.status === 'merged').length) / rs.filter((r) => r.status !== 'active').length) + '%' }))
}
`,
    },
    checks: [
      `JSON.stringify(require('./history.js').summarize([{ agent: 'A', status: 'merged', ms: 10 }, { agent: 'A', status: 'merged', ms: 30 }, { agent: 'A', status: 'blocked', ms: 99 }, { agent: 'A', status: 'active' }])) === '[{"agent":"A","runs":4,"rate":"67%","time":20}]'`,
      `JSON.stringify(require('./history.js').summarize([{ agent: 'A', status: 'active' }, { agent: 'A', status: 'paused' }])) === '[{"agent":"A","runs":2,"rate":"Not known yet","time":null}]'`,
      `require('./history.js').summarize([{ agent: 'C', status: 'ready' }, { agent: 'B', status: 'ready' }, { agent: 'A', status: 'ready' }, { agent: 'A', status: 'ready' }]).map((x) => x.agent).join('') === 'ABC'`,
      `require('./history.js').summarize([{ status: 'merged' }, { agent: '', status: 'cancelled' }]).map((x) => x.agent + x.runs + x.rate + x.time).join() === 'Unknown agent250%null'`,
      `require('./history.js').summarize([5, 1, 100].map((ms) => ({ agent: '__proto__', status: 'merged', ms })))[0]?.time === 5 && require('./history.js').summarize([]).length === 0`,
    ],
  },
  {
    name: 'Write a length of time',
    from: 'src/race.ts, clock: how long each agent took in a race',
    goal: 'time.js shows "60 s" for 59.6 seconds and "1 min 60 s" for 119.7. Fix clock(seconds): round to whole seconds first, then write "45 s", "2 min", "2 min 5 s", "1 h", "1 h 5 min" (from an hour up leave out the seconds, without rounding the minutes up). Negative numbers are written as 0 s, and anything that is not a finite number as "Not known".',
    files: { 'time.js': "exports.clock = (s) => (s < 60 ? Math.round(s) + ' s' : Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s')\n" },
    checks: [
      `[[45, '45 s'], [59.4, '59 s'], [59.6, '1 min'], [0, '0 s']].every(([s, t]) => require('./time.js').clock(s) === t)`,
      `[[119.7, '2 min'], [125, '2 min 5 s'], [120, '2 min'], [61, '1 min 1 s']].every(([s, t]) => require('./time.js').clock(s) === t)`,
      `[[3599.6, '1 h'], [3600, '1 h'], [3659, '1 h'], [3900, '1 h 5 min'], [7259.9, '2 h 1 min']].every(([s, t]) => require('./time.js').clock(s) === t)`,
      `[[-5, '0 s'], [-0.2, '0 s']].every(([s, t]) => require('./time.js').clock(s) === t)`,
      `[NaN, Infinity, undefined, null, '5'].every((s) => require('./time.js').clock(s) === 'Not known')`,
    ],
  },
  {
    name: 'Turn Markdown into safe HTML',
    from: 'website/legal.mjs, inline: the privacy page is written from PRIVACY.md',
    goal: 'Create inline.js exporting inline(text), which turns one line of Markdown into HTML. Escape & < > and " first, everywhere. Then: `code` becomes <code>code</code> and nothing inside it is changed further; **bold** becomes <strong>bold</strong>; [text](address) becomes <a href="address">text</a>, and text may hold bold or code. Only addresses that start with https://, /, or # become links; for any other address, write only the text. Marks without a partner stay as they are.',
    files: {},
    checks: [
      `require('./inline.js').inline('a & b < c "d"') === 'a &amp; b &lt; c &quot;d&quot;'`,
      `require('./inline.js').inline('**Bold** and \`**not** <b>\`') === '<strong>Bold</strong> and <code>**not** &lt;b&gt;</code>'`,
      `require('./inline.js').inline('See [the **terms**](/terms) or [site](https://a.b/?x=1&y=2).') === 'See <a href="/terms">the <strong>terms</strong></a> or <a href="https://a.b/?x=1&amp;y=2">site</a>.'`,
      `require('./inline.js').inline('[x](javascript:alert) [y](http://a.b) [z](#top)') === 'x y <a href="#top">z</a>'`,
      `require('./inline.js').inline('2 ** 3 and a \` tick and [no link]') === '2 ** 3 and a \` tick and [no link]'`,
    ],
  },
  {
    name: 'Name uploaded files safely',
    from: 'src/attach.ts: files sent from the phone are saved on the PC under their own names',
    goal: 'Create names.js exporting safeNames(names), which turns file names sent by a phone into names that are safe on Windows, one for each, in order. For each: keep only what follows the last / or \\; replace each of < > : " | ? * and control characters with _; remove spaces and dots from the end, and spaces from the start; if nothing is left, use "file". If the part before the first dot is a reserved name (CON, PRN, AUX, NUL, COM1 to COM9, LPT1 to LPT9, any case), put _ in front. If the name is longer than 100 characters, shorten the part before the last dot so the whole is 100, keeping the extension. If a name was already given (compared without regard to case), add " (2)", " (3)" and so on before the last dot, using the first number that is free.',
    files: {},
    checks: [
      `require('./names.js').safeNames(['../../etc/passwd', 'C:\\\\Users\\\\a.txt', 'a<b>:c?.png']).join('|') === 'passwd|a.txt|a_b__c_.png'`,
      `require('./names.js').safeNames(['a.txt', 'A.TXT', 'a.txt', 'a (2).txt']).join('|') === 'a.txt|A (2).TXT|a (3).txt|a (2) (2).txt'`,
      `require('./names.js').safeNames(['', '...', ' . ', 'dir/', 'x. .']).join('|') === 'file|file (2)|file (3)|file (4)|x'`,
      `require('./names.js').safeNames(['con', 'NUL.txt', 'com1.tar.gz', 'console.log']).join('|') === '_con|_NUL.txt|_com1.tar.gz|console.log'`,
      `(() => { const [a, b] = require('./names.js').safeNames(['x'.repeat(200) + '.jpeg', 'y'.repeat(101)]); return a === 'x'.repeat(95) + '.jpeg' && b === 'y'.repeat(100) })()`,
    ],
  },
  {
    name: 'Order steps that depend on each other',
    from: 'src/work.ts, plan: checking the steps a lead planned and what each waits for',
    goal: 'Create order.js exporting order(steps). Each step has an id, files (paths) and depends (ids of steps that must be done first; may be missing). Return the ids in waves, an array of arrays: each wave holds every step whose dependencies are all in earlier waves, in the order given, but a step waits for a later wave when an earlier step of the same wave has one of its files (compared without regard to case). Throw an Error naming the id for a step that depends on an unknown step ("Unknown step x"), for a repeated id ("Repeated step x"), and, when steps wait for each other, "Steps wait for each other: " followed by the ids of the steps left, in the order given, joined with ", ".',
    files: {},
    checks: [
      `JSON.stringify(require('./order.js').order([{ id: 'c', files: ['c'], depends: ['a', 'b'] }, { id: 'a', files: ['a'] }, { id: 'b', files: ['b'], depends: [] }])) === '[["a","b"],["c"]]'`,
      `JSON.stringify(require('./order.js').order([{ id: 'a', files: ['x.js'] }, { id: 'b', files: ['X.js', 'y'] }, { id: 'c', files: ['z'] }, { id: 'd', files: ['y'] }])) === '[["a","c","d"],["b"]]'`,
      `(() => { try { require('./order.js').order([{ id: 'a', files: [], depends: ['c'] }, { id: 'b', files: [] }, { id: 'c', files: [], depends: ['a'] }]) } catch (e) { return e.message === 'Steps wait for each other: a, c' } })()`,
      `(() => { const say = (s) => { try { require('./order.js').order(s) } catch (e) { return e.message } }; return say([{ id: 'a', files: [], depends: ['zz'] }]).includes('Unknown step zz') && say([{ id: 'a', files: [] }, { id: 'a', files: [] }]).includes('Repeated step a') })()`,
      `require('./order.js').order([]).length === 0 && (() => { try { require('./order.js').order([{ id: 'a', files: [], depends: ['a'] }]) } catch (e) { return e.message.endsWith(': a') } })()`,
    ],
  },
  {
    name: 'Keep shared words in one list',
    from: 'src/navigation.ts (7436c63): each sidebar page\'s name, icon and blurb in one list',
    goal: 'sidebar.js, palette.js and title.js each keep their own copy of the page names, and they no longer agree. Create pages.js exporting pages, an array of { id, name, hint }, and make the three files read it instead of keeping their own copy. The right names are those in sidebar.js and the right hints those in palette.js. Add a page, id "browser", name "Browser", hint "See what your agents read", between "outputs" and "settings", by adding it to pages.js only. What the three files export must keep working the same way; titleFor of an id that does not exist is still "Medusa".',
    files: {
      'sidebar.js': "const names = { tasks: 'Tasks', outputs: 'Outputs', settings: 'Settings' }\nexports.sidebar = () => Object.entries(names).map(([id, name]) => ({ id, name }))\n",
      'palette.js': `const commands = [
  { id: 'tasks', name: 'Runs', hint: 'Start and follow work' },
  { id: 'outputs', name: 'Outputs', hint: 'Review and merge' },
  { id: 'settings', name: 'Preferences', hint: 'Agents, power and approval' },
]
exports.search = (text) => commands.filter((c) => (c.name + ' ' + c.hint).toLowerCase().includes(text.toLowerCase())).map((c) => 'Go to ' + c.name)
`,
      'title.js': "exports.titleFor = (id) => (id === 'tasks' ? 'Tasks · Medusa' : id === 'outputs' ? 'Output · Medusa' : id === 'settings' ? 'Settings · Medusa' : 'Medusa')\n",
    },
    checks: [
      `JSON.stringify(require('./pages.js').pages) === '[{"id":"tasks","name":"Tasks","hint":"Start and follow work"},{"id":"outputs","name":"Outputs","hint":"Review and merge"},{"id":"browser","name":"Browser","hint":"See what your agents read"},{"id":"settings","name":"Settings","hint":"Agents, power and approval"}]'`,
      `JSON.stringify(require('./sidebar.js').sidebar()) === '[{"id":"tasks","name":"Tasks"},{"id":"outputs","name":"Outputs"},{"id":"browser","name":"Browser"},{"id":"settings","name":"Settings"}]'`,
      `require('./palette.js').search('settings').join() === 'Go to Settings' && require('./palette.js').search('AGENTS').join() === 'Go to Browser,Go to Settings' && require('./palette.js').search('runs').length === 0`,
      `['tasks', 'outputs', 'browser', 'settings', 'nope', '__proto__'].map(require('./title.js').titleFor).join('|') === 'Tasks · Medusa|Outputs · Medusa|Browser · Medusa|Settings · Medusa|Medusa|Medusa'`,
      `['sidebar.js', 'palette.js', 'title.js'].every((f) => { const s = require('fs').readFileSync('./' + f, 'utf8'); return s.includes('pages') && !/Outputs?\\b/.test(s) })`,
    ],
  },
  {
    name: 'Count what a patch changes',
    from: 'src/power.ts, reviewer: small patches are reviewed by a lighter model',
    goal: 'Create patch.js exporting stat(diff), which reads a git diff and returns an array of { file, added, removed }, one for each file, in order. file is the new path without b/ (the old path without a/ for a deleted file). Count the lines that start with + or - inside the hunks only, so the "---" and "+++" headers do not count, but an added line whose text is "++ x" does. A renamed or binary file with no hunks counts 0 and 0. "\\ No newline at end of file" does not count. Paths may contain spaces. Lines may end in \\r\\n. An empty diff gives [].',
    files: {},
    checks: [
      `JSON.stringify(require('./patch.js').stat('diff --git a/x.js b/x.js\\nindex 1..2 100644\\n--- a/x.js\\n+++ b/x.js\\n@@ -1,2 +1,3 @@\\n a\\n-b\\n+c\\n+++ d\\n')) === '[{"file":"x.js","added":2,"removed":1}]'`,
      `JSON.stringify(require('./patch.js').stat('diff --git a/old.js b/old.js\\ndeleted file mode 100644\\n--- a/old.js\\n+++ /dev/null\\n@@ -1 +0,0 @@\\n--- x\\n\\\\ No newline at end of file\\ndiff --git a/n.js b/n.js\\nnew file mode 100644\\n--- /dev/null\\n+++ b/n.js\\n@@ -0,0 +1 @@\\n+y\\n')) === '[{"file":"old.js","added":0,"removed":1},{"file":"n.js","added":1,"removed":0}]'`,
      `JSON.stringify(require('./patch.js').stat('diff --git a/a b.txt b/c d.txt\\nsimilarity index 100%\\nrename from a b.txt\\nrename to c d.txt\\ndiff --git a/i.png b/i.png\\nindex 1..2\\nBinary files a/i.png and b/i.png differ\\n')) === '[{"file":"c d.txt","added":0,"removed":0},{"file":"i.png","added":0,"removed":0}]'`,
      `JSON.stringify(require('./patch.js').stat('diff --git a/x b/x\\r\\n--- a/x\\r\\n+++ b/x\\r\\n@@ -1 +1 @@\\r\\n-a\\r\\n+b\\r\\n@@ -9 +9,2 @@\\r\\n c\\r\\n+diff --git a/z b/z\\r\\n')) === '[{"file":"x","added":2,"removed":1}]'`,
      `require('./patch.js').stat('').length === 0`,
    ],
  },
]

// The short benchmark: one task of each kind, for a first look that costs little.
export const quick = 4
