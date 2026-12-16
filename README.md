# Medusa for Windows

Install the newest `Medusa-Setup` from [Releases](https://github.com/agnsha/medusa/releases/latest). The builds are unsigned. Close hides the window. Quit from the tray.

## Updates

Medusa looks for a new release when it opens and every four hours. When there is one, the sidebar shows **Download update**. Keep working while it downloads, then click **Restart to update**. **Settings > Updates** checks at once. The repository is private, so Medusa uses the GitHub sign-in that Git keeps on your PC, and that account needs access to this repository. If there is none, **Check for updates** opens GitHub's sign-in.

To publish an update, raise `version` in `package.json`, commit and push, then run `$env:GH_TOKEN = gh auth token; npm run release` in PowerShell.

## Set up a team

1. Each person selects their own trusted local Git checkout with a committed branch. Open **Team workspace**. Each checkout has a public project key. Verify these keys with each other outside the shared folder.
2. The owner chooses **Create workspace** and selects a new, private folder synchronized across the team, outside every repository. Use a service with authenticated access and restrict it to approved members. Medusa does not operate a sync server.
3. On the owner PC open **Organization keys** and save dedicated OpenAI and Anthropic API keys. OpenAI is required for assessment. Anthropic is used for eligible coding comparisons. The local key vault uses Electron safeStorage under your Windows profile. Keep this PC and its SQLite data private. For managed deployments MEDUSA_ORG_OPENAI_KEY and MEDUSA_ORG_ANTHROPIC_KEY are optional process-level fallbacks across projects. Clearing local keys does not remove those fallbacks.
4. The owner saves shared project notes, a workspace daily call cap and each person's public key, display name and daily call cap. A cap of zero stops spending. Remove someone from the sync folder separately to revoke read access.
5. Members paste the owner's public project key into **Join a workspace** and choose their synced copy of the folder. Sync after the owner adds your key. Submit one task at a time. Only the owner has spending controls.
6. The owner clicks **Sync workspace** to receive signed requests and reviews the objective and context before authorizing an assessment. Each accepted request uses the shared context as of owner import. API responses are shared with everyone who can read the folder. Members click **Sync workspace** to see results.
7. The owner can accept Astra's answer or approve an eligible premium comparison. Choose between randomized answers. Any member can open a completed plan as a local draft, inspect it and start a separate native-agent run. This step uses the local user's own account permissions.

### Spending and routing

- Each provider request reserves one call from the member and project counters before network access. Failed calls keep their reservation. Counters roll over at the next reservation after midnight UTC. One assessment and one premium approval cost two calls. Each request has a 4,096 output-token cap. Configure monetary limits separately with each provider.
- [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) at low effort assesses every team request. At least 4/5 technical complexity and three independent work units are required for premium eligibility. A member cannot choose a model. The owner can decline or approve the recommendation.
- The shortlist is based on dated [Arena coding](https://arena.ai/leaderboard/agent/code) and [frontend](https://arena.ai/leaderboard/code/webdev/frontend) snapshots from December 12–13, 2026. Opus 5.5 challenges coding plans and Astra Max challenges visual plans. These comparisons evaluate text plans. They do not test rendered graphics. No live leaderboard feed is used.
- With three or more comparisons and at least two-thirds wins in a category, the challenger becomes preferred for approved premium work in that category. The initial Astra Low call and owner approval still apply.
- Project notes and task results provide shared context. Provider context windows, personal subscriptions, login sessions and token balances remain separate. See [Claude Code integration rules](https://code.claude.com/docs/en/legal-and-compliance).

### Trust boundaries

Ed25519 signatures verify messages. Shared files are readable by anyone with folder access. Keep secrets, personal information and sensitive source out of submissions and notes. Signing does not prevent deletion, denial of service or delays by the storage provider. Use one owner installation per workspace. Keep backups of the local profile and preserve checkout paths. Archive completed tasks to keep the queue below 40. The owner accepts signed requests up to seven days old.

The team service returns text only. It has no remote terminal, file editing or agent invocation endpoint. Review drafts for unsafe instructions before starting local execution. Git worktrees separate changes but cannot sandbox local processes. Only use trusted repositories, CLI configurations and test commands. Never give native workers access to organization credentials through project files.

## Local agents

Sign in with the official provider tools. Enable trusted profiles in **Accounts**, then **Run settings**. Unknown quota is blocked unless explicitly allowed, except for Claude Code, which reports usage only while it works. A missing native identity requires manual confirmation. Select active accounts in the provider itself before refreshing. One active worker per provider is supported. ChatGPT handoff copies your objective and opens its website.

Medusa defaults to Astra Low for a default Codex profile when discovered. Local runs use Git worktrees and review changes before an explicit fast-forward merge. A clean original branch is required. Select an integration check or review manually. Fresh worktrees do not copy ignored dependencies. The planner reads AGENTS.md (rules, first) and TASKS.md (shared work, whose assigned paths it leaves alone); long files are trimmed around a `[trimmed N characters]` marker to fit the lead's prompt, noted in the activity, and never stop a run. Pausing waits for a batch boundary. Review preserved worktrees and any processes after interruption before resuming.

## Shortcuts, history and notifications

Press **Ctrl+K** for the command palette: go to any page, start a new task, switch theme, refresh usage or open a recent run. **History** lists past runs with duration, agent calls and success rate per provider. A run's checklist has a step per planned task: who has it and what it is doing right now while it runs, a one-sentence result and the time once the lead accepts the work, and the reason in plain words when it is blocked, with a running count such as "3 of 7 done". Open a step for its files, acceptance check, assignment and diff. A run's live activity feed shows each working agent, its elapsed time and remaining quota. Windows notifies you when a run is ready to merge, is blocked or has merged while Medusa is in the background.

## Phone remote

Open **Settings > Phone remote** and turn it on. Medusa listens on port 47821 of your local network. Pair the Android app in [mobile](mobile/README.md) with the address and token shown there. The phone sees runs of the selected repository only, with the same live checklist (each step reaches it within about a quarter second of changing), and can start, pause, resume, cancel and merge them. It is plain HTTP: use it only on a network you trust. A new token disconnects paired phones. The API is documented in [mobile/API.md](mobile/API.md).

## Development

Use Windows x64 with Node 22.23 or newer, Git, stable Rust MSVC, Visual Studio C++ build tools and CMake. Run `npm ci`, then `node node_modules/electron/install.js` if the runtime is missing. Run `npm test`, `npm run smoke`, `npm run package` and `node smoke.mjs --packaged`. Use `npm start` for development.

The Rust component signs and verifies team messages, calls organization APIs, validates assessments and gates premium eligibility. Electron and TypeScript handle the desktop, local SQLite state, Windows key protection, call reservations, approval UI, native workers and Git integration. Tests simulate paid calls. Validate access and billing with a small authorized request before deploying to a team.
