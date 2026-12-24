# Architecture

Medusa is three programs that work together, plus a website.

| Part | Language | What it does |
| --- | --- | --- |
| Desktop app (`src/`) | TypeScript, Electron, React | Plans a coding task with a lead agent, hands parts to worker agents, reviews their changes and merges them when you approve. Stores runs in local SQLite. |
| Team service (`team/`) | Rust | Signs and verifies team messages, enforces call budgets and makes approved organization API calls. Shipped next to the desktop app as `medusa-team.exe`. |
| Voice typing (`hear/`) | Rust (candle, Whisper tiny.en) | Turns speech into text on your computer. Shipped as `medusa-hear.exe`. The model downloads on first use. |
| Phone app (`mobile/`) | Rust (egui), Android | Watches and steers desktop runs over your local network. Voice typing runs on the phone with whisper.cpp. |
| Website (`website/`) | Node | The download and feature site. Independent of the apps. |

## How a run works

```text
You write a goal
      │
      ▼
Lead agent ──► plan (tasks, files, acceptance checks)
      │
      ├──► Worker A in its own git worktree ──► patch ─┐
      ├──► Worker B in its own git worktree ──► patch ─┼──► Lead reviews each patch
      └──► Worker C in its own git worktree ──► patch ─┘           │
                                                                    ▼
                                            Integration worktree, then checks
                                                                    │
                                                                    ▼
                                           You approve a fast-forward merge
```

A short goal that names one or two files skips the plan and goes to one worker. The lead still reviews it.

- **Agents are the CLIs you already use** (Claude Code, Codex, Cursor, Antigravity). Medusa launches them as separate processes under your own sign-in. It never calls model APIs for runs itself. Others join through one client for the Agent Client Protocol (`src/acp.ts`). The **Open model** provider is the Codex CLI pointed at a model someone shares with you, a friend's PC or a team OpenRouter key ([SHARED-MODELS.md](SHARED-MODELS.md)).
- **Other apps can ask, only you can approve.** An editor connected over MCP can ask for a run and follow it. Starting, approving a plan and merging stay with you ([CONNECTIONS.md](CONNECTIONS.md)).
- **Workers can't trample each other.** Each one works in a separate git worktree on its own branch. Only patches the lead accepts reach the integration worktree, and nothing touches your branch until you approve the merge.
- **You choose how much agents may do** with the access level on each project: ask before acting, run automatically, or full access.
- **Thinking power** picks lighter or stronger models per role: the lead stays strong, workers get lighter at low settings (`src/power.ts`).

## Where to look

[CODE_MAP.md](../CODE_MAP.md) maps each kind of change to the files that own it and the tests that cover it. The phone's API is specified in [mobile/API.md](../mobile/API.md). Network connections are listed in [PRIVACY.md](../PRIVACY.md).
