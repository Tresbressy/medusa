# Medusa remote API (LAN)

The desktop app serves this when **Settings > Phone remote** is on. Port `47821`, all interfaces.
Every request needs the pairing token shown in Settings:
`Authorization: Bearer <token>` (the events stream also accepts `?token=<token>`).
Wrong, missing, signed-out or expired token: `401`. Plain HTTP on the local network only.
The only exceptions are the two public pairing routes, `GET /pair` and `POST /api/pair` (see [Pairing](#pairing)).

## GET /api/state

Returns a `Snapshot`:

```json
{
  "app": "Medusa",
  "version": 1,
  "root": "C:/code/repo",
  "access": "auto",
  "power": "high",
  "refreshing": false,
  "agents": [
    { "id": "codex-default", "provider": "Codex", "label": "Codex", "model": "gpt-6.3-astra",
      "ready": true, "status": "Ready", "left": 64,
      "limits": [
        { "window": "5h", "label": "5-hour", "left": 64, "reset": 1797250000000 },
        { "window": "week", "label": "Weekly", "left": 81, "reset": 1797600000000 }
      ] }
  ],
  "connections": [ { "app": "OpenCode", "live": true, "used": true } ],
  "runs": [
    { "id": "r1", "goal": "Add dark mode", "by": null, "status": "active", "note": "Working on 1 task", "created": 1797240000000,
      "branch": "medusa/r1",
      "progress": { "done": 1, "total": 4 },
      "lead": "Claude Code · opus · high",
      "tasks": [
        { "id": "t1", "title": "Theme tokens", "status": "running", "worker": "Codex",
          "skill": "Frontend", "attempts": 1, "started": 1797240100000,
          "agent": "Codex", "step": "Editing theme.ts", "result": null, "reason": null, "finished": null },
        { "id": "t2", "title": "Settings toggle", "status": "accepted", "worker": "Claude Code",
          "skill": "Frontend", "attempts": 1, "started": 1797240050000,
          "agent": "Claude Code", "step": null, "reason": null, "finished": 1797240400000,
          "result": "Settings has a Dark mode switch that applies the theme at once." },
        { "id": "t3", "title": "Code block colours", "status": "blocked", "worker": "Codex",
          "skill": "Frontend", "attempts": 2, "started": 1797240200000,
          "agent": "Codex", "step": null, "result": null, "finished": null,
          "reason": "The lead turned it down: code blocks still use the light palette." },
        { "id": "t4", "title": "Visual tests", "status": "queued", "skill": "Testing", "attempts": 0,
          "agent": null, "step": null, "result": null, "reason": null, "finished": null }
      ] }
  ],
  "events": [ { "at": 1797240100000, "message": "Codex started Theme tokens", "run": "r1" } ],
  "rev": 42
}
```

- `connections` lists the editors and agents on the PC that were set up to use Medusa over MCP, empty while that is
  switched off. `live` is true while the app is open and has reached Medusa, `used` once it has called it. A run one of
  them asked for names it in `runs[].by`, `null` otherwise. The phone shows these and can't change them.
- `agents[].left` is percent quota left, or `null` when unknown. `status` is the reason it is unavailable, or `Ready`.
- `agents[].limits` lists the agent's usage windows, at most four: `5h` first, then `week`, then any others
  (when there are more than four, the tightest window takes the last place, so it is never left out).
  Each is `{ window, label, left, reset }`: `window` is `"5h"`, `"week"` or a short lowercase name of another
  limit (e.g. `"opus weekly"`), `label` is what to call it (`"5-hour"`, `"Weekly"`, `"Opus weekly"`), `left` is
  percent left 0–100 or `null` when unknown, and `reset` is when it resets in epoch milliseconds or `null`.
  The desktop maps its provider limits onto windows: Codex `… 5h` / `… 7d` (300 / 10080 minute windows) and
  Claude's `five_hour` / `seven_day`, `weekly`. Several limits for one window (per model group) count as the
  tightest one. `left` is always the smallest `limits[].left` (`null` when none is known). The list is empty when nothing is
  known. Desktops before this field send none: phones read a missing, `null` or malformed `limits` as empty,
  and skip any entry they cannot read.
- `runs[].note` is the desktop's line about the run: what it is doing, or for a `blocked` run why it stopped
  (for example `No eligible lead. Check account links, usage and run settings.`). Fix the cause and `resume`.
- `runs[].awaiting` is `"plan"` or `null`: `"plan"` while a run on Ask for approval is paused with its plan
  waiting for the user's approval; `resume` approves it. Desktops before this field send none: read it as `null`.
- `runs[].warning` is a string or `null`: set after planning when the plan takes paths that the repository's
  TASKS.md assigns to someone else (`TASKS.md assigns planned paths to someone else: t2 src/a.ts (Ana)`). It never
  stops the run. Desktops before this field send none: read a missing `warning` as `null`.
- `events` are the run's milestones (planned, a step started, review requested, accepted, blocked …), never the
  agents' individual tool calls: those only move a step's live `step` line. Obvious credentials are redacted from
  events, `step`, `result` and `reason`.
- `saved` is the selected repository's kept goals, newest first, at most 12 strings. `schedules` is its goals
  the desktop starts by itself, soonest first, at most 10: `{ "id", "goal", "at": <epoch ms of the next start>,
  "daily": <bool> }`. A schedule starts only while the desktop app is open and nothing else is running there; a
  `daily` one then moves on a day. Desktops before these fields send none: read a missing one as empty.
- `runs` newest first, at most 20. `events` newest last, at most 40.
- `runs[].spent` is `{ "usd", "tokens" }` or `null`: what the run's agent calls cost so far, as the CLIs report it
  (Claude Code prices each call in dollars, Codex reports tokens only, so `usd` can be `0`). Desktops before this
  field send none.
- `bench` is the desktop's last benchmark (started on the PC's Intelligence page), or `null` before the first and
  from older desktops: `{ "running", "at", "power", "agent", "error", "done", "tasks", "lines" }`. Three small coding
  tasks are each done by one plain agent call (`agent`, on its CLI's default model) and by a whole Medusa run at
  `power`, then scored by hidden checks. `done` of `tasks` have both sides measured; `error` is why it stopped, or
  `null`. `lines` are the results as the desktop words them, measured and never estimated, at most three and empty
  until the first task is done: `{ "label": "Cost" | "Time" | "Checks passed", "value": "40% more", "detail":
  "Medusa $0.42, plain call $0.30" }`.
- `stones` is the selected repository's work set in stone, newest first, at most 50 (see "Set in stone"). Desktops before
  this field send none: read a missing one as "can't", and leave the feature out.
- Run `status`: `planning | active | paused | blocked | testing | ready | cancelled | merged`.
- Task `status`: `queued | running | reviewing | accepted | blocked`.
- `rev` is a whole number that goes up by one each time the snapshot's content changes. It starts from the desktop's
  clock (epoch milliseconds) each time the remote is switched on, a per-boot epoch, so a `rev` from before a restart
  never matches the new one; compare `rev`s for equality only. A snapshot with the same `rev` as the last one adds
  nothing. See the long-poll below.

### Run checklist

Each run's `tasks` are its checklist, in plan order: one step per task the lead planned. The desktop's orchestrator
ticks a step off when a worker finishes and the lead accepts the work. Every field below is always present and is
`null` when it does not apply to the step's state, so a phone never shows a stale line:

| field | type | when set |
|---|---|---|
| `agent` | string or `null` | who has the step, as people say it: the provider, plus the profile name when it has one (`"Codex"`, `"Codex · Work"`). Set while `running` / `reviewing` (the worker that did it), once `accepted` and when `blocked` (who had it last); `null` while `queued`. |
| `step` | string or `null` | the step's live progress line, at most 80 characters (`"Running npm test"`, `"Editing theme.ts"`, `"Claude Code is reviewing the change"`). Only while `running` or `reviewing`. Agent noise such as usage updates is left out. |
| `result` | string or `null` | what the step delivered: one plain sentence of at most 140 characters, from the worker's summary or the lead's review, never a diff or code. Only once `accepted`. |
| `reason` | string or `null` | why the step's latest attempt stopped, in plain words, at most 140 characters (`"The lead turned it down: …"`, `"The agent ran out of time."`, `"Stopped before it finished."` after a stop or a crash). Set when `blocked`, and while `queued` to be tried again after a failed attempt or to be reviewed again after the lead could not review it (`"The lead answered without a verdict; it will review again."`). |
| `finished` | epoch ms or `null` | when the lead accepted it. Only once `accepted`. |

`attempts` counts tries, retries included (a step blocks after its second failed try; Resume sets it back to 0).
`worker`, `skill` and `started` are unchanged; `worker` is absent until the step was first assigned.

`runs[].progress` is `{ "done": <accepted steps>, "total": <steps> }`, for a summary such as "3 of 7 done".
A run that is still planning has `{ "done": 0, "total": 0 }` and no steps.

Desktops before the checklist send none of these fields: read a missing `agent`, `step`, `result`, `reason`,
`finished` or `progress` as `null` (count `progress` from `tasks`), and a missing `rev` as 0.

### Set in stone

Finished work the user has frozen: no agent can change it until it is released. The desktop holds the lines and checks
every change against them; the phone only asks, shows and releases. `stones[]` is `{ "id", "seed", "title", "at": <epoch
ms>, "detail": "src/login.tsx · 42 lines", "held": <times it stopped a change>, "note": "Held 2 times", "worn": <bool> }`,
in the desktop's words and never with the lines themselves. `worn` means none of its lines are in the project any more,
so it holds nothing. `seed` is what the stone's veins are drawn from, `<run id>:<task id>` for a step, so both apps draw
the same stone.

Each task also has `stone` (the id of the stone it is set in, or `null`), `settable` (whether it can be set: accepted, in
a run that was not cancelled) and `stopped` (the ids of the stones its latest try ran into, usually empty). A step blocked
by one goes on after `unstone` and then `resume`.

### Live updates

A change on the desktop (a step starts, moves on, is accepted or blocks) reaches a connected phone within about
250 ms: the events stream pushes the new snapshot at most every 250 ms, and only when its content changed. A phone
that cannot keep the stream open can long-poll `GET /api/state?since=<rev>` instead (below).

### Long-poll: `GET /api/state?since=<rev>`

With `since` equal to the desktop's current `rev`, the request is held until the snapshot changes and then answers
with the new snapshot (within about 250 ms of the change), or after 25 s with the unchanged one. Any other `since`
(older, from before a desktop restart, or malformed) answers at once, like a plain `GET /api/state`. Turning the
remote off answers held requests with `503`. Responses use `Cache-Control: no-store`.

## GET /api/events

Server-Sent Events. Sends `data: <Snapshot JSON>` right away and after every change
(at most every 250 ms, and never twice for the same `rev`). A `: ping` comment every 15 s keeps the connection open.

## POST /api/hear

Voice typing. Body: the recording, raw 16 kHz mono 16-bit little-endian samples (`Content-Type: application/octet-stream`),
two minutes at most (`413` beyond that). The desktop's own speech model (Whisper tiny.en, about 42 MB, downloaded once
on first use) writes it down, punctuated and with fillers like "um" taken out, and answers `{ "text": "..." }`;
silence gives `""`. The first request after the desktop starts may take longer while the model loads or downloads.
Errors are `{ "error": "..." }` with `500`. An older desktop answers `404`.

## POST /api/action

Body `{ "op": "...", "run": "<run id>", "goal": "<text>", "files": [{ "name": "a.pdf", "data": "<base64>" }] }`.

| op | needs | does |
|---|---|---|
| `start` | `goal` and/or `files` | starts a run in the selected repo with the saved settings; up to 3 `files` of 10 MB each are saved on the desktop, outside the repo, and named in the goal |
| `pause` / `resume` / `cancel` | `run` | same as the desktop buttons |
| `merge` | `run` (status `ready`) | asks at the PC, then fast-forward merges the run; answers at once with `note` (below) |
| `refresh` | - | refreshes agent quotas |
| `again` | `run` (status `merged` or `cancelled`) | starts a new run with the same goal and the saved settings |
| `save` / `unsave` | `goal` | keeps a goal for the selected repo (newest first, at most 12) or forgets it |
| `schedule` | `goal`, `at` (epoch ms), `daily` (bool) | asks at the PC, then the desktop starts `goal` at `at` (at most 10 per repo); answers at once with `note` |
| `unschedule` | `id` | removes a schedule |
| `stone` | `run`, `task` (a `settable` one) | sets what that step wrote in stone; `400` when later work has changed all of it |
| `unstone` | `id` | releases a stone, so agents may change that work again (a merge is still confirmed at the PC) |
| `access` | `level`: `ask` or `auto` (`full` is refused: `Turn on Full access on your PC`) | sets how far the selected repo's agents go without asking, remembered for that repo: `ask` keeps them in their worktree, offline, and the lead fails anything risky; `auto` (the default) has the lead fail only real bugs and real risk; `full` lets them use the internet and any file, and the lead checks only that the task is done |
| `power` | `level`: `low`, `medium`, `high` or `max` | sets the selected repo's thinking power, remembered for that repo: the next run, started from the phone or the PC, picks its models and effort by it (`high` is the default). The lead stays on a strong model at every level (Claude Code: Opus, Fable at `max`) and only thinks less lower down; workers get lighter models too (Claude Code: Haiku, Sonnet, Opus, Fable from `low` to `max`). Each Claude Code pick has a second model to fall back to; Codex uses a light (workers only) or strongest model only when its account lists one, else its default |
| `poolPause` | `root`, `revision` | pauses this member's contributions |
| `poolAccept` | `root`, `revision`, `id` | volunteers for a task without starting a native run |
| `poolRelease` | `root`, `revision`, `id` | declines or returns an assigned volunteer task |
| `poolAnswer` | `root`, `revision`, `id`, `answer` | returns text for an accepted volunteer task |
| `poolApprove` | `root`, `revision`, `id` | authorizes one paid organization assessment at owner sync |

Returns `{ "ok": true }` or `{ "error": "message" }` with status `400`. `merge` and `schedule` return
`{ "ok": true, "note": "Confirm on your PC" }`: the PC shows a question, and the change shows in a later snapshot
only if it is confirmed there. A phone shows `note` instead of its own "done" line.

## GET /api/recap?run=<run id>&goal=<0|1>&cost=<0|1>

A finished run's recap for the phone to share, drawn by the desktop with the code behind its own share sheet:
`{ "png": "<base64 PNG, 1080 × 1920>", "text": "<the post's words>" }`, with `Cache-Control: no-store`. The goal is in
the picture only with `goal=1` exactly, and tokens and cost unless `cost=0`. Repository, branch, file and account names
are never in it, and `text` never holds the goal. A picture takes a second or two and the desktop draws one at a time.
`404` (`Run not found`) for a run it no longer lists, `409` while the run is not finished or nothing in it was done, and
`500` with `{ "error": "..." }` when it can't be drawn. Desktops before this route answer `404` with `Not found`.

## GET /api/diff?run=<run id>&task=<task id>

One step's changes, which the snapshot leaves out to stay small: `{ "diff": "<unified diff>", "cut": <bool> }`,
the first 60 000 characters, `cut` when there was more. `404` with `{ "error": "Task not found" }` for a run or
step the desktop no longer lists. Needs the bearer token like every other route.

The authenticated snapshot can include `pool` for the selected project. It contains numeric
`revision`, `remaining` (daily calls), `volunteers` and `compute`, booleans `sharing` and `canApprove`,
and `jobs` with `id`, `goal`, `stage`, `canAccept`, `canApprove`, `canRelease` and `canAnswer`.
Treat missing permissions as false. The phone shows these under Desktop.
Confirm each action before sending. Use the snapshot's `root` and `pool.revision`, distinct from the
stream's `rev`. Stale projects, revisions and unavailable actions are rejected. Success acknowledges
the request. Changes may still need workspace sync.

## Pairing

The phone scans a QR code on the desktop, the browser opens a landing page, and its **Open Medusa** link hands
host and code to the app, which trades the code for the token. The app's own scanner reads the same QR directly and
skips the landing page; it accepts exactly `http://<LAN IPv4>:<port>/pair?code=<code>` (or the `medusa://pair` link
below) under the same rules as the link. No token is ever in a URL or QR code.

### Pairing challenge

- Desktop-generated, six uppercase characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
- One active challenge per server, valid for 300 seconds.
- Single use. Five incorrect well-formed guesses invalidate it globally.
- Regeneration invalidates the previous challenge immediately.
- No public endpoint issues challenges.

### `GET /pair?code=K7MW3P`

Public browser landing page. QR contents:

```text
http://192.168.1.20:47821/pair?code=K7MW3P
```

Returns `200 text/html; charset=utf-8` with the submitted code, desktop address, manual instructions and an
**Open Medusa** button targeting:

```text
intent://pair?host=192.168.1.20:47821&code=K7MW3P#Intent;scheme=medusa;package=dev.medusa.remote;end
```

A real user-tapped link, because [Chrome can block automatic intent redirects](https://developer.chrome.com/docs/android/intents).
The app receives `medusa://pair?host=192.168.1.20:47821&code=K7MW3P` and accepts only that shape: host a private
LAN IPv4 literal (10/8, 172.16/12, 192.168/16) with a port, a code in the alphabet above, each parameter once,
nothing else.

- Derive the address from the accepted socket's local IPv4 address and listening port. Never interpolate arbitrary `Host` headers.
- Validate syntax before rendering. Missing/malformed code returns `400`.
- GET neither checks challenge validity nor consumes attempts. This prevents browser previews from redeeming codes and avoids a guessing oracle.
- Set `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and a restrictive CSP. No external assets, token, analytics or request URL logging.

### `POST /api/pair`

Public, `Content-Type: application/json`, maximum 1 KiB body. The phone sends no `Authorization` header and follows no redirects.

```json
{"code":"K7MW3P"}
```

| HTTP | JSON response | Meaning |
|---|---|---|
| 200 | `{"token":"<a new token for this phone>"}` | Challenge consumed |
| 400 | `{"error":"invalid_request"}` | Malformed JSON or invalid code format |
| 401 | `{"error":"invalid_code"}` | Incorrect guess, attempts remaining |
| 410 | `{"error":"code_expired"}` | Expired, consumed, invalidated or absent challenge |
| 413 | `{"error":"body_too_large"}` | Body exceeds limit |
| 415 | `{"error":"unsupported_media_type"}` | Expected JSON |
| 429 | `{"error":"too_many_attempts"}` | Fifth incorrect guess, challenge invalidated |

Responses use `Cache-Control: no-store`. Subsequent attempts after a `429` return `410` until regeneration.

Validate the fixed-length ASCII format, then use [Node's `timingSafeEqual`](https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b)
on equal-length buffers. Check expiry, compare, increment attempts or consume synchronously before sending the
response. Concurrent successful exchanges must be impossible.

After success, the phone uses the existing bearer-authenticated SSE and action endpoints. On any failure it keeps
its previous host, port, token and live connection.

**Security boundary:** retain the trusted-Wi-Fi warning. The one-time code limits reuse, but
[plain HTTP permits interception](https://developer.android.com/privacy-and-security/risks/cleartext-communications)
of the returned bearer token. Pairing does not provide transport encryption.

Each pairing returns a token for that phone alone (48 hex characters, like the manual token). It works for 30 days
from pairing, and the PC can sign one phone out under Paired phones in settings, which also closes its open
connections. After that, or after 30 days, every request answers `401` and the phone asks to pair again. Making a
new token in settings signs out every phone. The manual token in settings keeps working until it is replaced.
