// Fake Medusa LAN API (API.md) for testing the phone remote. No deps.
// Run: node mock_server.mjs   (env: PORT=47821, TOKEN=test-token)
import http from 'node:http';

const PORT = Number(process.env.PORT || 47821);
const TOKEN = process.env.TOKEN || 'test-token';
const now = () => Date.now();

const FLOW = ['queued', 'running', 'reviewing', 'accepted'];
const HOUR = 3600000;
// Usage windows as the desktop sends them (API.md, agents[].limits); `left` is the tightest window.
const win = (window, label, left, resetIn) => ({ window, label, left, reset: resetIn == null ? null : now() + resetIn });
const state = {
  app: 'Medusa', version: 1, root: 'C:/code/medusa-demo', refreshing: false,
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
    })),
  };
}
function log(message, run) {
  state.events.push({ at: now(), message, run });
  state.events = state.events.slice(-40);
}

const done = makeRun('Fix login redirect loop', ['Reproduce bug', 'Patch auth guard'], 'ready');
done.tasks.forEach((t) => { t.status = 'accepted'; t.attempts = 1; t.started = now() - 600000; });
state.runs.unshift(done);
// A run that stopped: the phone shows the note, the desktop's reason, as the main line (id r3).
const stuck = makeRun('Upgrade the build to Node 24', [], 'blocked');
stuck.note = 'No eligible lead. Check account links, usage and run settings.';
state.runs.unshift(stuck);
log('Preparing run', stuck.id);
log(stuck.note, stuck.id);
state.runs.unshift(makeRun('Add dark mode', ['Theme tokens', 'Settings toggle', 'Persist choice', 'Visual tests']));
log('Run "Fix login redirect loop" is ready to merge', done.id);

// Every 2 s move the first unfinished task of each active run one step forward.
setInterval(() => {
  for (const run of state.runs) {
    if (run.status !== 'active') continue;
    const t = run.tasks.find((x) => x.status !== 'accepted');
    if (!t) { run.status = 'ready'; log(`Run "${run.goal}" is ready to merge`, run.id); continue; }
    t.status = FLOW[FLOW.indexOf(t.status) + 1];
    if (t.status === 'running') { t.started = now(); t.attempts += 1; }
    log(`${t.worker} ${t.status === 'running' ? 'started' : t.status === 'reviewing' ? 'finished, reviewing' : 'accepted'} ${t.title}`, run.id);
  }
  if (state.runs.some((r) => r.status === 'active')) {
    const codex = state.agents[0];
    codex.limits[0].left = Math.max(5, codex.limits[0].left - 1);
    codex.left = Math.min(...codex.limits.map((l) => l.left));
  }
  changed();
}, 2000);

const clients = new Set();
let pending = null;
function changed() {
  if (pending) return;
  pending = setTimeout(() => { // at most every 250 ms, like the real app
    pending = null;
    const msg = `data: ${JSON.stringify(state)}\n\n`;
    for (const res of clients) res.write(msg);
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

function act({ op, run: id, goal }) {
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
  const run = state.runs.find((r) => r.id === id);
  if (!run) return 'unknown run';
  const next = { pause: ['paused', ['planning', 'active', 'testing']], resume: ['active', ['paused', 'blocked']],
    cancel: ['cancelled', ['planning', 'active', 'paused', 'blocked', 'testing', 'ready']], merge: ['merged', ['ready']] }[op];
  if (!next) return `unknown op ${op}`;
  if (!next[1].includes(run.status)) return `cannot ${op} a ${run.status} run`;
  run.status = next[0];
  run.note = op === 'resume' ? '' : run.note;
  log(`Run "${run.goal}" ${next[0]}`, run.id);
  return null;
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/pair') return pairPage(req, res, url); // the only public routes
  if (req.method === 'POST' && url.pathname === '/api/pair') return exchange(req, res);
  if (!authed(req, url)) return send(res, 401, { error: 'unauthorized' });
  if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, state);
  if (req.method === 'GET' && url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(state)}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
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
