# Connecting other agents and editors

Medusa connects to other tools in two directions. Both are on the **Connections** page, under Desktop.

- **Your editor or agent uses Medusa.** An app such as VS Code or OpenCode connects over the Model Context Protocol (MCP), and can then ask for a run, follow it, pause or stop it, and read its changes.
- **More agents work in your runs.** Any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP) can take tasks beside Claude Code, Codex, Cursor and Antigravity.

The status below says what was really tried. The Connections page says the same, and shows an app as connected only once that app has called Medusa.

**None of this has been run on Windows yet.** The tests ran on Linux on 2026-12-23, against a stand-in model instead of a paid one. That proves that the programs work together. It says nothing about how well a given model uses the tools.

## Apps that use Medusa

| App | Status | How it is set up |
| --- | --- | --- |
| OpenCode 1.19.6 | Tested with the real program: status, start, diff | Its `opencode.json` |
| Claude Code 2.1.357 | Tested with the real program: status, start, diff | `claude mcp add` |
| Codex 0.180.0 | Tested with the real program: status, start, diff | `codex mcp add` |
| Gemini CLI 0.74.1 | Tested with the real program: status, start, diff | `~/.gemini/settings.json` |
| Qwen Code 0.31.0 | Tested with the real program: status, start, diff | `~/.qwen/settings.json` |
| Kilo Code 7.11.2 | Tested with the real program: status, start, diff | Its `kilo.json` |
| Kimi Code 2.9.1 | Tested with the real program: status, start, diff | `~/.kimi-code/mcp.json` |
| Cline 3.0.77 (its command line) | Tested with the real program: status, start | `cline_mcp_settings.json` |
| VS Code | Partly tested. Its open-source build (1.151) read the settings, asked for trust, started the connection and found all four tools. No chat used them, because that needs a Copilot sign-in. | `Code/User/mcp.json` |
| Cursor, Claude Desktop, Antigravity, GitHub Copilot CLI, Windsurf (Devin), Zed, Kiro, Factory Droid, Junie, Visual Studio, LM Studio | Built from their documentation, not tested | Their own settings file |
| JetBrains AI Assistant | Built from its documentation, not tested | Paste the settings Medusa shows |
| Another app | Any app that starts an MCP server by command, such as Goose or Continue. Not tested one by one. | Paste the settings Medusa shows |

Not possible:

- **Web apps such as ChatGPT and claude.ai in a browser.** They need an address on the internet, and Medusa answers only on this PC.
- **Roo Code.** It has shut down.

## Agents that work in a run

| Agent | Status | Role |
| --- | --- | --- |
| OpenCode, Gemini CLI, Qwen Code, Kilo Code, Kimi Code | Tested with the real programs: wrote inside the worktree, and were refused commands, files outside it and edits while planning | Plan, review and work |
| Cline | Starts and opens a session. Its first task needs a Cline account, so nothing past that is tested. | Work |
| GitHub Copilot, Goose, Kiro, Auggie, Factory Droid, Junie, Mistral Vibe, Grok Build, Qoder, OpenHands | Built from their documentation, not tested | Work |
| Other agent | Any command that speaks ACP, such as an adapter for Amp or Pi. Not tested one by one. | Work |

An agent leads (plans and reviews) only when its read-only mode has been tested.

## What a connected app can and can't do

- The connection is **off** until you turn it on, and it answers only on `127.0.0.1`. Each app has its own key, made anew each time Medusa opens and kept in Medusa's own folder, not in the app's settings.
- Every run it asks for opens a question in Medusa with the **whole goal**. The default answer is no. After a no, the same app can't ask again for a minute.
- A run that an app asked for never gets **Full access**, even when your project uses it.
- It can pause, resume or stop only runs that it asked for itself. It can't approve a plan, unblock a run, merge, change settings or see runs of other projects.
- Agents that Medusa itself starts get none of these tools, so a run can't start another run.
- **Disconnect** removes Medusa's entry and the key. Medusa keeps a copy of a settings file from before its change, in `connect-backups` in its data folder.

These limits cover the connection. An app on your PC still has whatever other access you gave that app.

Agents that join a run follow its access level. Without Full access they can edit files in their own worktree, but run no commands and open no web pages. For an agent marked as not tested, that rests on the agent asking before it acts, as its documentation says it does.

## Adding one

- **An app:** one row in [apps.ts](../src/apps.ts), with where its settings are and their shape. Leave `tried` out until the real program has called `medusa_status`.
- **An agent:** its name in `moreProviders` in [types.ts](../src/types.ts), and one row in [agents.ts](../src/agents.ts) with its command. Leave `tried` and `lead` out until it has done a task, and refused a command and an edit while planning.

Then update the tables above.
