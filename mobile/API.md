# Medusa remote API (LAN)

The desktop app serves this when **Settings > Phone remote** is on. Port `47821`, all interfaces.
Every request needs the pairing token shown in Settings:
`Authorization: Bearer <token>` (the events stream also accepts `?token=<token>`).
Wrong or missing token: `401`. Plain HTTP on the local network only.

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
      "ready": true, "status": "Ready", "left": 64 }
  ],
  "runs": [
    { "id": "r1", "goal": "Add dark mode", "status": "active", "created": 1797240000000,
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
