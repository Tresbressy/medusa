# Medusa remote API (LAN)

The desktop app serves this when **Settings > Phone remote** is on. Port `47821`, all interfaces.
Every request needs the pairing token shown in Settings:
`Authorization: Bearer <token>` (the events stream also accepts `?token=<token>`).
Wrong or missing token: `401`. Plain HTTP on the local network only.
The only exceptions are the two public pairing routes, `GET /pair` and `POST /api/pair` (see [Pairing](#pairing)).

## GET /api/state

Returns a `Snapshot`:

```json
{
  "app": "Medusa",
  "version": 1,
  "root": "C:/code/repo",
  "refreshing": false,
  "agents": [
    { "id": "codex-default", "provider": "Codex", "label": "Codex", "model": "gpt-6.3-astra",
      "ready": true, "status": "Ready", "left": 64,
      "limits": [
        { "window": "5h", "label": "5-hour", "left": 64, "reset": 1797250000000 },
        { "window": "week", "label": "Weekly", "left": 81, "reset": 1797600000000 }
      ] }
  ],
  "runs": [
    { "id": "r1", "goal": "Add dark mode", "status": "active", "note": "Working on 1 task", "created": 1797240000000,
      "branch": "medusa/r1",
      "tasks": [
        { "id": "t1", "title": "Theme tokens", "status": "running", "worker": "Codex",
          "skill": "Frontend", "attempts": 1, "started": 1797240100000 }
      ] }
  ],
  "events": [ { "at": 1797240100000, "message": "Codex started Theme tokens", "run": "r1" } ]
}
```

- `agents[].left` is percent quota left, or `null` when unknown. `status` is the reason it is unavailable, or `Ready`.
- `agents[].limits` lists the agent's usage windows, at most four: `5h` first, then `week`, then any others.
  Each is `{ window, label, left, reset }`: `window` is `"5h"`, `"week"` or a short lowercase name of another
  limit (e.g. `"opus weekly"`), `label` is what to call it (`"5-hour"`, `"Weekly"`, `"Opus weekly"`), `left` is
  percent left 0–100 or `null` when unknown, and `reset` is when it resets in epoch milliseconds or `null`.
  The desktop maps its provider limits onto windows: Codex `… 5h` / `… 7d` (300 / 10080 minute windows) and
  Claude's `five_hour` / `seven_day`, `weekly`. Several limits for one window (per model group) count as the
  tightest one, as `left` does, so `left` is the smallest `limits[].left`. The list is empty when nothing is
  known. Desktops before this field send none: phones read a missing, `null` or malformed `limits` as empty,
  and skip any entry they cannot read.
- `runs[].note` is the desktop's line about the run: what it is doing, or for a `blocked` run why it stopped
  (for example `No eligible lead. Check account links, usage and run settings.`). Fix the cause and `resume`.
- `runs` newest first, at most 20. `events` newest last, at most 40.
- Run `status`: `planning | active | paused | blocked | testing | ready | cancelled | merged`.
- Task `status`: `queued | running | reviewing | accepted | blocked`.

## GET /api/events

Server-Sent Events. Sends `data: <Snapshot JSON>` right away and after every change
(at most every 250 ms). A `: ping` comment every 15 s keeps the connection open.

## POST /api/action

Body `{ "op": "...", "run": "<run id>", "goal": "<text>" }`.

| op | needs | does |
|---|---|---|
| `start` | `goal` | starts a run in the selected repo with the saved settings |
| `pause` / `resume` / `cancel` | `run` | same as the desktop buttons |
| `merge` | `run` (status `ready`) | fast-forward merges the run |
| `refresh` | - | refreshes agent quotas |

Returns `{ "ok": true }` or `{ "error": "message" }` with status `400`.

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
| 200 | `{"token":"<existing desktop bearer token>"}` | Challenge consumed |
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
of the returned bearer token. Pairing does not provide transport encryption or individual device revocation.
