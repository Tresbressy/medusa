# Privacy and network use

Medusa has **no telemetry**. It doesn't collect analytics, usage statistics or crash reports, and there's no Medusa account or server that receives your data.

Everything Medusa stores stays on your computer: run history and settings in a local SQLite database in your user profile, and copies of files you attach to a run.

## Every network connection Medusa makes

| What | Where it goes | When | What is sent |
| --- | --- | --- | --- |
| Update check | GitHub, the `agnsha/medusa-releases` release feed | When the app starts, then every 4 hours | A normal request for the release list. Downloads only start when you choose to update. |
| Voice typing model | Hugging Face, a pinned revision of `lmz/candle-whisper` | The first time you use voice typing | A download request. Your voice is transcribed on your own computer and never leaves it. |
| Agent CLIs | Whichever service each CLI you set up uses (for example Anthropic, OpenAI, Cursor or Google) | During a run | Your task, project files and prompts, sent **by that CLI** under your own account and its maker's terms. Medusa doesn't add anything of its own. |
| Phone link | Your phone, on your local network only | While the phone link is on | Run status and the actions you take. The desktop only answers private network addresses and refuses Windows "Public" networks. The link uses plain HTTP on your LAN, protected by a per-phone token. |
| Local model (team compute) | Ollama on your own computer (`127.0.0.1:11434`) | Only if you offer local compute to your team | The task text and shared project context. |
| Team workspace | The shared folder your team chose, synced by your own sync service | When you sync | Signed requests, offers and results. Everyone with access to that folder can read them. |
| Organization API calls | `api.anthropic.com` or `api.openai.com`, with your organization's key | Only after an owner or manager approves a paid request | The approved task. |
| Links you click | Your web browser | When you click a link such as a usage page | Nothing beyond opening the page. |

The Android app connects only to your own desktop over the local network. Its voice typing runs on the phone.

## Your choices

- Turn off the phone link in Settings at any time. Signing out a phone revokes its token.
- Voice typing and team features are off until you use them.
- Uninstalling Medusa leaves your project files untouched. Delete the Medusa folder in your user profile to remove its local data.

If Medusa ever adds diagnostics, they will be **off by default**, listed here before release, and you'll be able to see exactly what would be sent.

Questions: open a Discussion. Security issues: see [SECURITY.md](SECURITY.md).
