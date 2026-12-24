# Privacy policy

Last updated: 23 December 2026

This policy covers the Medusa desktop app, the Medusa Android app and the Medusa website. Medusa is open source software made by the people listed in [AUTHORS](AUTHORS). Contact: [PRIVACY CONTACT EMAIL].

## The short version

- **We don't collect your data.** Medusa has no telemetry, analytics, crash reports, ads or tracking, and there's no Medusa account. The maintainers run no server that receives anything from the app.
- **What the app stores stays on your computer and phone.**
- **We never see, sell or share your plans.** Your plans, prompts and code are never sent to the maintainers or anyone else. They go only to the agent services you set up yourself and, if you use team mode, to the team folder you chose.
- **The app connects to other services only to do what you ask:** your AI agents, the web pages they open in the shared browser, the update feed, the voice model download, and your own phone or team folder. Each connection is listed below.
- **The website sets no cookies and loads nothing from other sites.**

## What the desktop app stores on your computer

All of this is kept in the Medusa folder in your user profile. Nothing is copied anywhere else.

| What | Why |
| --- | --- |
| Run history, plans, settings and schedules, in a local SQLite database | So you can see and resume your work |
| Copies of files you attach to a run | So the agents can read them |
| A masked form of each agent account's email address (for example `a•••@example.com` with a short fingerprint) | To tell your agent accounts apart. Medusa never reads or copies the agents' login files. |
| Phone pairing tokens: only a one-way hash of each phone's token, plus your PC's certificate and private key for the phone link, encrypted with Windows' own data protection | So paired phones can connect, without the saved list being usable to sign in |
| The voice typing model, once downloaded | So voice typing works offline |

Your project files stay where they are. Medusa works in git worktrees inside your own repository.

## Every network connection the desktop app makes

| What | Where it goes | When | What is sent |
| --- | --- | --- | --- |
| Update check | GitHub, the `agnsha/medusa-releases` release feed | When the app starts, then every 4 hours | A normal request for the release list. Downloads start only when you choose to update. |
| Voice typing model | Hugging Face, a pinned revision of `lmz/candle-whisper` | The first time you use voice typing | A download request. Your voice is transcribed on your own computer and never leaves it. |
| Agent CLIs | The service each agent CLI that you set up uses, such as Anthropic, OpenAI, Cursor or Google | During a run | Your task, project files and prompts, sent **by that CLI** under your own account and its maker's terms. Medusa adds nothing of its own. |
| Phone link | Your phone, on your local network only | While the phone link is on | Run status, the actions you take, and a recap picture when you share one from the phone. The desktop answers only on the network you approve for that session, and you approve each new phone on your PC. The link is encrypted (TLS). Your phone checks your PC's certificate, and each phone has its own token. |
| Local model (team compute) | Ollama on your own computer (`127.0.0.1:11434`) | Only if you offer local compute to your team | The task text and shared project context |
| Share my GPU | Friends you invite, over Tailscale only | While you have sharing switched on | Their prompts arrive, and your Ollama's answers go back. Medusa keeps a count of requests per friend and none of the text. It listens on your Tailscale address and nowhere else. |
| A model shared with you | Your friend's PC over Tailscale, or `openrouter.ai` with your team's key | During a run, once you connect an invite, and every few minutes to read what is left | Your task, project files and prompts, sent by the Codex CLI. Your friend's PC or OpenRouter and the model's host can read them. |
| Team key pool | `openrouter.ai`, with the team owner's management key | When the owner opens Accounts, or gives, limits or takes away a key | Each member's name and monthly limit |
| Team workspace | The shared folder your team chose, synced by your own sync service | When you sync | Signed requests, offers and results, encrypted for the team members who should read them. The folder's host and anyone else with access to it can see file names, sizes, dates and which members can read each file, but not what is inside. |
| Organization API calls | `api.anthropic.com` or `api.openai.com`, with your organization's key | Only after an owner or manager approves a paid request | The approved task |
| Shared browser | The web pages your agents ask it to open, from your own computer | During a run, when an agent opens a page (you can switch it off on the Browser page) | A normal page request, like any browser. Its cookies are kept only until Medusa closes, it downloads nothing, and it refuses camera, microphone, location and notification requests. Its tools answer only on `127.0.0.1`, to the agents of your run. |
| Connected apps | The editors and agents you connect, on your own computer (`127.0.0.1`) | Only while **Let other apps use Medusa** is on (it starts off) | The folder path, goals, steps, notes and changes of the open project's runs, when the app asks for them. The app may pass them to its own AI service under its maker's terms. |
| Post on X or Bluesky | `x.com` or `bsky.app`, in your web browser | When you choose Post on X or Post on Bluesky while sharing a recap or a race | A draft post you can edit, in the address: agent names, task counts, times and tokens, never your goal. The picture is copied to your clipboard and goes nowhere until you paste it. |
| Links you click | Your web browser | When you click a link, such as a usage page | Nothing beyond opening the page |

Like any internet request, these let the service at the other end see your IP address. GitHub, Hugging Face, OpenRouter and your agent providers handle that under their own privacy policies.

## The Android app

The Android app connects only to your own desktop, over your local network. It saves the desktop's address, its certificate and its pairing token on the phone, encrypted with a key kept in Android Keystore. Voice typing runs on the phone. When you share a recap, Android's share sheet gives the picture and a line of text to the app you pick, under that app's own terms. The text never holds your goal, and the picture holds it only if you turn that on. The phone keeps the picture in the app's cache and clears it when you share again a day or more later.

## The website

- The website sets no cookies, uses no analytics or tracking, and loads no scripts, fonts or images from other sites. Its security settings block such requests, including Cloudflare's own analytics script.
- The site is hosted on Cloudflare Pages. Like any web host, Cloudflare processes your IP address and request details to deliver the pages and protect the site, under [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).
- Downloads come from the website or from GitHub Releases, which count downloads.

## GitHub, Discord and email

If you open an issue, a discussion or a pull request, or join the Discord server, what you post is visible to that community under GitHub's or Discord's terms. The maintainers use GitHub's public numbers, such as stars, downloads and how quickly issues get a reply, to see how the project is doing. If you email us, we use your email only to reply.

## Your choices and rights

- Turn off the phone link in Settings at any time. Signing out a phone revokes its token.
- Voice typing and the team features stay off until you use them.
- Uninstalling Medusa leaves your project files untouched. To remove Medusa's local data, delete the Medusa folder in your user profile.
- We hold no personal data about Medusa's users, so there's nothing for us to show you, correct or delete. If you think we hold something about you, write to the contact above and we'll answer within 30 days.

## India: Digital Personal Data Protection Act, 2023

Medusa's maintainers are based in India, so this policy follows India's Digital Personal Data Protection Act, 2023.

- **The app:** the app doesn't send your personal data to the maintainers, so we don't process it. It stays on your own devices and goes only to the services listed above, under their own terms.
- **What we do hold:** if you email us, we use your name, address and message only to reply, keep them only as long as that takes, and never sell or share them.
- **Your rights:** you can ask us for a summary of any personal data we hold about you, have it corrected, completed, updated or erased, name someone to act for you, and raise a grievance. Write to [PRIVACY CONTACT EMAIL], and we'll answer within 30 days.
- **Complaints:** if you're not satisfied with our answer, you can complain to the Data Protection Board of India.

## Children

Medusa is a developer tool, it isn't directed at children, and it collects no data from anyone.

## Changes to this policy

If Medusa ever adds diagnostics, they will be **off by default** and listed here before the release that adds them, and you'll be able to see exactly what would be sent. Every change to this policy is recorded in its Git history and in [CHANGELOG.md](CHANGELOG.md), with a new date at the top.

Security issues: see [SECURITY.md](SECURITY.md).
