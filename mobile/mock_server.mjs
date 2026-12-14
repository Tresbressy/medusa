// Fake Medusa LAN API (API.md) for testing the phone remote. No deps.
// Run: node mock_server.mjs   (env: PORT=47821, TOKEN=test-token)
import http from 'node:http';

const PORT = Number(process.env.PORT || 47821);
const TOKEN = process.env.TOKEN || 'test-token';
const now = () => Date.now();

const FLOW = ['queued', 'running', 'reviewing', 'accepted'];
const state = {
  app: 'Medusa', version: 1, root: 'C:/code/medusa-demo', refreshing: false,
  agents: [
    { id: 'codex-default', provider: 'Codex', label: 'Codex', model: 'gpt-6.3-astra', ready: true, status: 'Ready', left: 64 },
    { id: 'claude-default', provider: 'Claude Code', label: 'Claude', model: 'opus-5.5', ready: true, status: 'Ready', left: 38 },
    { id: 'cursor-default', provider: 'Cursor', label: 'Cursor', model: 'auto', ready: false, status: 'Not signed in', left: null },
  ],
  runs: [],
  events: [],
};

let seq = 0;
function makeRun(goal, titles, status = 'active') {
  const id = `r${++seq}`;
  return {
    id, goal, status, created: now(), branch: `medusa/${id}`,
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
  if (state.runs.some((r) => r.status === 'active')) state.agents[0].left = Math.max(5, state.agents[0].left - 1);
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

function authed(req, url) {
  return req.headers.authorization === `Bearer ${TOKEN}` || url.searchParams.get('token') === TOKEN;
}
function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function act({ op, run: id, goal }) {
  if (op === 'refresh') {
    state.refreshing = true;
    setTimeout(() => { state.refreshing = false; state.agents.forEach((a) => a.left !== null && (a.left = Math.floor(Math.random() * 100))); changed(); }, 1500);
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
  log(`Run "${run.goal}" ${next[0]}`, run.id);
  return null;
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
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
