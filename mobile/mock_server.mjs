// Fake Medusa LAN API (API.md) for testing the phone remote. No deps.
// Run: node mock_server.mjs   (env: PORT=47821, TOKEN=test-token)
import http from 'node:http';
import fs from 'node:fs';

const PORT = Number(process.env.PORT || 47821);
const TOKEN = process.env.TOKEN || 'test-token';
const now = () => Date.now();
// One white pixel, standing in for a run's recap.
const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

const HOUR = 3600000;
// Usage windows as the desktop sends them (API.md, agents[].limits); `left` is the tightest window.
const win = (window, label, left, resetIn) => ({ window, label, left, reset: resetIn == null ? null : now() + resetIn });
const state = {
  app: 'Medusa', version: 1, root: 'C:/code/medusa-demo', access: 'auto', power: 'high', refreshing: false, saved: [], schedules: [], bench: null, stones: [],
  connections: [{ app: 'OpenCode', live: true, used: true }, { app: 'VS Code', live: false, used: true }],
  agents: [
    { id: 'codex-default', provider: 'Codex', label: 'Codex', model: 'gpt-6.3-astra', ready: true, status: 'Ready', left: 64,
      limits: [win('5h', '5-hour', 64, 2 * HOUR + 10 * 60000), win('week', 'Weekly', 81, 3 * 24 * HOUR + 5 * HOUR)] },
    { id: 'claude-default', provider: 'Claude Code', label: 'Claude', model: 'opus-5.5', ready: true, status: 'Ready', left: 18,
      limits: [win('5h', '5-hour', 18, 47 * 60000), win('week', 'Weekly', 52, 5 * 24 * HOUR), win('opus weekly', 'Opus weekly', 70, 5 * 24 * HOUR)] },
    { id: 'antigravity-default', provider: 'Antigravity', label: 'Antigravity', model: 'gemini-3-pro', ready: true, status: 'Ready', left: 90,
      limits: [win('5h', '5-hour', 90, null)] },
    { id: 'cursor-default', provider: 'Cursor', label: 'Cursor', model: 'auto', ready: false, status: 'Not signed in', left: null, limits: [] },
  ],
  runs: [],
  events: [],
};

let seq = 0;
function makeRun(goal, titles, status = 'active') {
  const id = `r${++seq}`;
  return {
    id, goal, status, note: '', created: now(), branch: `medusa/${id}`,
    tasks: titles.map((title, i) => ({
      id: `${id}-t${i + 1}`, title, status: 'queued', worker: i % 2 ? 'Claude Code' : 'Codex',
      skill: ['Frontend', 'Backend', 'Tests'][i % 3], attempts: 0, started: null,
      // the checklist fields (API.md "Run checklist"): null until they apply
      agent: null, step: null, result: null, reason: null, finished: null,
      // set in stone (API.md "Set in stone")
      stone: null, stopped: [],
    })),
  };
}
function log(message, run) {
  state.events.push({ at: now(), message, run });
  state.events = state.events.slice(-40);
}

const done = makeRun('Fix login redirect loop', ['Reproduce bug', 'Patch auth guard'], 'ready');
const doneResults = ['Reproduced the loop: the guard redirects to /login while the session cookie is still being set.',
  'The auth guard now waits for the session to load before it redirects.'];
done.tasks.forEach((t, i) => {
  Object.assign(t, { status: 'accepted', attempts: 1, started: now() - 600000, agent: t.worker,
    result: doneResults[i], finished: now() - 480000 + i * 60000 });
});
state.runs.unshift(done);
// A run that stopped: the phone shows the note, the desktop's reason, as the main line (id r3).
const stuck = makeRun('Upgrade the build to Node 24', [], 'blocked');
stuck.note = 'No eligible lead. Check account links, usage and run settings.';
state.runs.unshift(stuck);
log('Preparing run', stuck.id);
log(stuck.note, stuck.id);
// The live checklist (id r3): two steps done with results, one running with a live line, one blocked with its
// reason, three to do. It advances every 2 s so the phone can watch steps tick off.
const dark = makeRun('Add dark mode', ['Theme tokens', 'Settings toggle', 'Persist choice', 'Code block colours',
  'Visual tests', 'Contrast check', 'Theming guide']);
Object.assign(dark.tasks[0], { status: 'accepted', attempts: 1, started: now() - 900000, agent: 'Codex',
  result: 'Added light and dark colour tokens in theme.ts and switched the app shell to use them.', finished: now() - 700000 });
Object.assign(dark.tasks[1], { status: 'accepted', attempts: 1, started: now() - 650000, agent: 'Claude Code',
  result: 'Settings has a Dark mode switch that applies the theme at once.', finished: now() - 400000 });
Object.assign(dark.tasks[2], { status: 'running', attempts: 1, started: now() - 90000, agent: 'Codex', step: 'Editing the files' });
Object.assign(dark.tasks[3], { status: 'blocked', attempts: 2, started: now() - 300000, worker: 'Antigravity', agent: 'Antigravity',
  reason: 'The lead turned it down: code blocks still use the light palette in dark mode.' });
state.runs.unshift(dark);
log('Codex → Persist choice', dark.id);
log('Run "Fix login redirect loop" is ready to merge', done.id);

// What a working step says while it runs, then what the lead writes when it accepts it (like the desktop's
// checklist: a live line from the agent's progress, one plain sentence of at most 140 characters once done).
const LINES = ['Reading the existing code', 'Editing the files', 'Running npm test'];
const result = (t) => `${t.title} is in place and its checks pass.`;
// Every 2 s move the working step of each active run one line forward: through its progress lines, to review, to
// done; then the next step to do starts. With nothing left to start the run is ready, or blocked if a step is.
setInterval(() => {
  for (const run of state.runs) {
    if (run.status !== 'active') continue;
    const t = run.tasks.find((x) => x.status === 'running' || x.status === 'reviewing');
    if (t && t.status === 'running') {
      const i = LINES.indexOf(t.step);
      if (i < LINES.length - 1) t.step = LINES[i + 1];
      else {
        Object.assign(t, { status: 'reviewing', step: 'Claude Code is reviewing the change' });
        log(`Review requested · ${t.title}`, run.id);
      }
      continue;
    }
    if (t) {
      Object.assign(t, { status: 'accepted', step: null, reason: null, result: result(t), finished: now() });
      log(`Accepted · ${t.title}`, run.id);
      continue;
    }
    const next = run.tasks.find((x) => x.status === 'queued');
    if (next) {
      Object.assign(next, { status: 'running', started: now(), attempts: next.attempts + 1, agent: next.worker,
        step: 'Starting work', reason: null });
      log(`${next.worker} → ${next.title}`, run.id);
    } else if (run.tasks.some((x) => x.status === 'blocked')) {
      run.status = 'blocked';
      run.note = 'Task needs attention. Inspect feedback and reassign or retry.';
      log(run.note, run.id);
    } else {
      run.status = 'ready';
      log(`Run "${run.goal}" is ready to merge`, run.id);
    }
  }
  if (state.runs.some((r) => r.status === 'active')) {
    const codex = state.agents[0];
    codex.limits[0].left = Math.max(5, codex.limits[0].left - 1);
    codex.left = Math.min(...codex.limits.map((l) => l.left));
  }
  changed();
}, 2000);

// The snapshot as sent: each run with its checklist progress, and `rev`, which moves on every change. Like the
// desktop, it starts from the clock (a per-boot epoch), so a `since` from before a restart is answered at once.
let rev = Date.now();
const snap = () => ({
  ...state,
  runs: state.runs.map((r) => ({ ...r, tasks: r.tasks.map((t) => ({ ...t, settable: t.status === 'accepted' && r.status !== 'cancelled' })), progress: { done: r.tasks.filter((t) => t.status === 'accepted').length, total: r.tasks.length } })),
  rev,
});
const clients = new Set();
const waiters = new Set(); // long-polls: GET /api/state?since=<rev>
let pending = null;
function changed() {
  if (pending) return;
  pending = setTimeout(() => { // at most every 250 ms, like the real app
    pending = null;
    rev += 1;
    const body = JSON.stringify(snap());
    for (const wake of [...waiters]) wake(body);
    for (const res of clients) res.write(`data: ${body}\n\n`);
  }, 250);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 15000);

// Only the events stream takes the token in the URL (EventSource cannot set headers), like the desktop.
function authed(req, url) {
  const query = url.pathname === '/api/events' ? url.searchParams.get('token') : null;
  return req.headers.authorization === `Bearer ${TOKEN}` || query === TOKEN;
}
function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

// Pairing (API.md "Pairing"): one challenge, 300 s, single use, 5 wrong guesses kill it. Type "r" + Enter to regenerate.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TTL = Number(process.env.PAIR_TTL || 300) * 1000;
let pair = null;
function regen(code) {
  code ||= Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
  pair = { code, expires: now() + TTL, wrong: 0 };
  console.log(`pairing code ${code} (valid ${TTL / 1000} s)  link: medusa://pair?host=<this PC's LAN IP>:${PORT}&code=${code}`);
}
regen(process.env.CODE);
process.stdin.on('data', (d) => { if (String(d).trim() === 'r') regen(); });
const validCode = (c) => typeof c === 'string' && c.length === 6 && [...c].every((x) => ALPHABET.includes(x));
const noStore = { 'Cache-Control': 'no-store' };

function pairPage(req, res, url) {
  const codes = url.searchParams.getAll('code'); // exactly one, like the desktop
  const code = codes.length === 1 ? codes[0] : null;
  if (!validCode(code)) { res.writeHead(400, { 'Content-Type': 'text/plain', ...noStore }); return res.end('bad code'); }
  const host = `${req.socket.localAddress.replace(/^::ffff:/, '')}:${req.socket.localPort}`;
  const intent = `intent://pair?host=${host}&code=${code}#Intent;scheme=medusa;package=dev.medusa.remote;end`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", ...noStore });
  res.end(`<!doctype html><meta name=viewport content="width=device-width"><body style="font:18px sans-serif;background:#262624;color:#faf9f5;padding:24px">
<h1>Pair Medusa</h1><p>Desktop ${host}, code <b>${code}</b></p>
<p><a href="${intent}" style="display:inline-block;background:#d97757;color:#262624;padding:14px 22px;border-radius:24px;text-decoration:none">Open Medusa</a></p>
<p>Or type the IP, port and code in the app.</p></body>`);
}

function exchange(req, res) {
  // media type compared like the desktop: before any parameters, case-insensitive
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return send(res, 415, { error: 'unsupported_media_type' }, noStore);
  const chunks = [];
  let size = 0; // bytes, not characters: the limit is 1 KiB on the wire
  req.on('data', (c) => { size += c.length; if (size <= 1024) chunks.push(c); });
  req.on('end', () => {
    if (size > 1024) return send(res, 413, { error: 'body_too_large' }, noStore);
    let code;
    try { code = JSON.parse(Buffer.concat(chunks).toString('utf8')).code; } catch { /* fall through */ }
    if (!validCode(code)) return send(res, 400, { error: 'invalid_request' }, noStore);
    if (!pair || now() >= pair.expires) return send(res, 410, { error: 'code_expired' }, noStore);
    if (code !== pair.code) {
      if (++pair.wrong >= 5) { pair = null; return send(res, 429, { error: 'too_many_attempts' }, noStore); }
      return send(res, 401, { error: 'invalid_code' }, noStore);
    }
    pair = null; // single use
    send(res, 200, { token: TOKEN }, noStore);
  });
}

// Finished work no agent may change. The desktop checks each agent's change against its lines; here nothing changes any.
function setInStone(run, task) {
  const t = run.tasks.find((x) => x.id === task);
  if (!t || t.status !== 'accepted' || run.status === 'cancelled') return 'Only finished work can be set in stone';
  if (t.stone) return null;
  t.stone = Math.random().toString(16).slice(2, 10);
  state.stones = [{ id: t.stone, seed: `${run.id}:${t.id}`, title: t.title, at: now(), detail: 'src/theme.ts · 12 lines', held: 0, note: 'Nothing has tried to change it', worn: false }, ...state.stones];
  log(`Set in stone · ${t.title}`, run.id);
  changed();
  return null;
}

function act({ op, run: id, goal, level, at, daily, task, id: scheduleId }) {
  const text = typeof goal === 'string' ? goal.trim() : ''
  if (op === 'save' || op === 'unsave') {
    if (!text) return 'Write the goal first'
    state.saved = state.saved.filter((g) => g !== text)
    if (op === 'save') state.saved = [text, ...state.saved].slice(0, 12)
    changed()
    return null
  }
  if (op === 'schedule') {
    if (!text || !Number.isFinite(at) || typeof daily !== 'boolean') return 'goal, at and daily are required'
    state.schedules = [...state.schedules, { id: Math.random().toString(36).slice(2, 10), goal: text, at, daily }].sort((a, b) => a.at - b.at).slice(0, 10)
    changed()
    return null
  }
  if (op === 'unschedule') {
    state.schedules = state.schedules.filter((x) => x.id !== scheduleId)
    changed()
    return null
  }
  if (op === 'power') {
    if (!['low', 'medium', 'high', 'max'].includes(level)) return 'level is low, medium, high or max'
    state.power = level
    changed()
    return null
  }
  if (op === 'access') {
    if (level === 'full') return 'Turn on Full access on your PC';
    if (!['ask', 'auto'].includes(level)) return 'level is ask or auto';
    state.access = level;
    changed();
    return null;
  }
  if (op === 'refresh') {
    state.refreshing = true;
    setTimeout(() => {
      state.refreshing = false;
      for (const a of state.agents) {
        for (const l of a.limits) if (l.left !== null) l.left = Math.floor(Math.random() * 100);
        const known = a.limits.filter((l) => l.left !== null).map((l) => l.left);
        a.left = known.length ? Math.min(...known) : null;
      }
      changed();
    }, 1500);
    return null;
  }
  if (op === 'start') {
    if (!goal || !String(goal).trim()) return 'goal is required';
    const r = makeRun(String(goal).trim(), ['Plan', 'Implement', 'Test']);
    state.runs.unshift(r);
    state.runs = state.runs.slice(0, 20);
    log(`Started run "${r.goal}"`, r.id);
    return null;
  }
  if (op === 'unstone') {
    if (!state.stones.some((s) => s.id === scheduleId)) return 'Already released';
    state.stones = state.stones.filter((s) => s.id !== scheduleId);
    for (const t of state.runs.flatMap((r) => r.tasks)) if (t.stone === scheduleId) t.stone = null;
    changed();
    return null;
  }
  const run = state.runs.find((r) => r.id === id);
  if (!run) return 'unknown run';
  if (op === 'stone') return setInStone(run, task);
  if (op === 'again') {
    if (!['merged', 'cancelled'].includes(run.status)) return `cannot run a ${run.status} run again`;
    return act({ op: 'start', goal: run.goal });
  }
  const next = { pause: ['paused', ['planning', 'active', 'testing']], resume: ['active', ['paused', 'blocked']],
    cancel: ['cancelled', ['planning', 'active', 'paused', 'blocked', 'testing', 'ready']], merge: ['merged', ['ready']] }[op];
  if (!next) return `unknown op ${op}`;
  if (!next[1].includes(run.status)) return `cannot ${op} a ${run.status} run`;
  run.status = next[0];
  run.note = op === 'resume' ? '' : run.note;
  // Resume retries blocked steps from scratch, like the desktop; their reason goes once they start again.
  if (op === 'resume') for (const t of run.tasks) if (t.status === 'blocked') Object.assign(t, { status: 'queued', attempts: 0, reason: null });
  log(`Run "${run.goal}" ${next[0]}`, run.id);
  return null;
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/pair') return pairPage(req, res, url); // the only public routes
  if (req.method === 'POST' && url.pathname === '/api/pair') return exchange(req, res);
  if (!authed(req, url)) return send(res, 401, { error: 'unauthorized' });
  if (req.method === 'GET' && url.pathname === '/api/state') {
    const since = url.searchParams.get('since');
    if (since === null || !/^\d{1,15}$/.test(since) || Number(since) !== rev) return send(res, 200, snap(), noStore);
    const wake = (body) => { // held until the next change, 25 s at most, like the desktop
      clearTimeout(timer);
      waiters.delete(wake);
      res.writeHead(200, { 'Content-Type': 'application/json', ...noStore });
      res.end(body ?? JSON.stringify(snap()));
    };
    const timer = setTimeout(() => wake(), 25000);
    waiters.add(wake);
    req.on('close', () => { clearTimeout(timer); waiters.delete(wake); });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/diff') {
    const task = state.runs.find((r) => r.id === url.searchParams.get('run'))?.tasks.find((t) => t.id === url.searchParams.get('task'));
    if (!task) return send(res, 404, { error: 'Task not found' }, noStore);
    return send(res, 200, { diff: `diff --git a/README.md b/README.md\n@@ -1 +1,2 @@\n # Demo\n+${task.title}\n`, cut: false }, noStore);
  }
  if (req.method === 'GET' && url.pathname === '/api/recap') {
    const run = state.runs.find((r) => r.id === url.searchParams.get('run'));
    if (!run) return send(res, 404, { error: 'Run not found' }, noStore);
    if (!['ready', 'merged'].includes(run.status)) return send(res, 409, { error: 'The recap is ready once the run is' }, noStore);
    // the desktop draws the goal only when asked to; here RECAP_PNG and RECAP_GOAL_PNG can name real pictures to show
    const goal = url.searchParams.get('goal') === '1';
    const file = goal ? process.env.RECAP_GOAL_PNG : process.env.RECAP_PNG;
    const png = file ? fs.readFileSync(file) : BLANK_PNG;
    setTimeout(() => send(res, 200, { png: png.toString('base64'), text: 'Codex and Claude Code worked on one goal.' }, noStore), Number(process.env.RECAP_MS || 0));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(snap())}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/hear') {
    // stands in for the desktop's speech model: any sound is the same sentence, no sound is nothing
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const pcm = Buffer.concat(chunks);
      if (pcm.length > 120 * 16000 * 2) return send(res, 413, { error: 'Recording too long' });
      send(res, 200, { text: pcm.some((b) => b) ? 'Add a dark mode toggle to the settings page.' : '' });
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/action') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let err;
      try { err = act(JSON.parse(body || '{}')); } catch { err = 'bad json'; }
      if (err) return send(res, 400, { error: err });
      changed();
      send(res, 200, { ok: true });
    });
    return;
  }
  send(res, 404, { error: 'not found' });
}).listen(PORT, '0.0.0.0', () => console.log(`mock Medusa API on http://0.0.0.0:${PORT}  token=${TOKEN}`));
