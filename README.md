# Medusa for Windows

Install the newest `Medusa-Setup` from [Releases](https://github.com/agnsha/medusa/releases/latest) for the standard installer. The builds are unsigned. Close hides the window. Quit from the tray.

Launch [Medusa 1.1.1](release/workspace-usage/win-unpacked/Medusa.exe) from this checkout and keep its directory intact. Open **Desktop > Team workspace** for shared tasks and usage. Use **Desktop > Team settings** to set up a team.

## Updates

Medusa looks for a new release when it opens and every four hours. When there is one, the sidebar shows **Download update**. Keep working while it downloads, then click **Restart to update**. **Settings > Updates** checks at once. The repository is private, so Medusa uses the GitHub sign-in that Git keeps on your PC, and that account needs access to this repository. If there is none, **Check for updates** opens GitHub's sign-in.

To publish an update, raise `version` in `package.json`, commit and push, then run `$env:GH_TOKEN = gh auth token; npm run release` in PowerShell.

## Team workspace

Select a trusted Git project from the header repository selector (or **More options** / **Ctrl+K**). Open **Desktop > Team settings** to host or join a workspace and manage keys, members, policy and shared context, then open **Desktop > Team workspace** (or press **Ctrl+K** and select **Go to Team workspace**) for task routing, lending, the queue, volunteer offers, activity and pause controls. Use the updated app on all PCs. Existing workspaces start with sharing and automatic sync off.

- **Shared organization calls** lets a member lend unused daily calls. The owner sets a separate borrowing limit for each recipient. Requests use the recipient's allocation first, then an eligible lender's allocation. The project ceiling always applies. Lending 2 of 5 leaves at least 3 for your own requests if you have not spent any. These are call counts, not transferable ChatGPT or Claude subscriptions. Lenders do not provide credentials.
- **Save worker offer** publishes your availability, UTC hours, assignment slots and daily limit. Volunteer tasks require acceptance. Open a draft in **Chat** for your local tools, review any finished run in **Outputs**, and send a text response or a reviewed Git patch. Compute requires a running local Ollama server on loopback port 11434 and an installed GGUF model. The worker sends only the task and project context to the model. It has no shell or file tools.
- **Submit a task** defaults to Org API for owner or manager review. After each successful submission the form returns to that default. Choose Auto to try available local models first, then volunteers, then organization assessment with approval. Choose a specific route to prevent fallback. Use the line option to distribute up to eight independent tasks. Open a local draft in **Chat** for personal work without publishing the request.
- **Sync workspace** exchanges signed changes. The owner schedules tasks. Each PC processes at most one model request per sync. Optional 30-second sync runs while the desktop app is running with that project selected. One member action may await acknowledgment at a time. Unaccepted offers expire after an hour. An assignment counts toward the daily limit even if released. Accepted work stays assigned until returned or released.
- **Quick pause** stops new local contributions and withdraws lending when the owner receives the update. The owner can pause the pool globally. Changes propagate through sync. In-flight requests can finish. Revoke shared folder access separately when removing someone.
- **Review in worktree** imports a volunteer patch into a separate worktree on the same base commit. Only tracked text edits up to 48 KiB are supported. Inspect the entire diff before publishing or testing. An optional integration check runs with local permissions. Use **Outputs** to review local runs, diffs and test logs, and merge separately. A changed base requires a refreshed patch.
- **Phone remote** (open from **Desktop > Phone remote** or **Settings > Phone remote**) shows pool capacity and requests on the Desktop tab. A paired phone can pause sharing, accept volunteer offers and authorize individual assessments according to the paired desktop's role. Only enable this on a trusted network.

The **Desktop > Team workspace** dashboard keeps the latest 100 activity entries. All folder readers can see shared tasks, results, patches and offers. Keep secrets out of these files. Set provider-side spending limits before enabling paid requests.

## Set up a team

1. Each person selects their own trusted local Git checkout with a committed branch from the header repository selector, then opens **Desktop > Team settings**. Each checkout has a public project key. Verify these keys with each other outside the shared folder.
2. The owner chooses **Create workspace** and selects a new, private folder synchronized across the team, outside every repository. Use a service with authenticated access and restrict it to approved members. Medusa does not operate a sync server.
3. On the owner PC open **Organization keys** and save dedicated OpenAI and Anthropic API keys. Skip keys for volunteer or local-model work. OpenAI is required for organization assessment. Anthropic is used for eligible coding comparisons. The local key vault uses Electron safeStorage under your Windows profile. Keep this PC and its SQLite data private. For managed deployments MEDUSA_ORG_OPENAI_KEY and MEDUSA_ORG_ANTHROPIC_KEY are optional process-level fallbacks across projects. Clearing local keys does not remove those fallbacks.
4. The owner saves shared project notes, a workspace daily call cap and each person's public key, display name and daily call cap. A cap of zero stops spending. Remove someone from the sync folder separately to revoke read access.
5. Members paste the owner's public project key into **Join a workspace** in **Desktop > Team settings** and choose their synced copy of the folder. Once added, open **Desktop > Team workspace** (or **Ctrl+K** > **Go to Team workspace**) to sync, lend calls, offer volunteer/compute capacity, or submit one task or batch at a time. The owner controls membership, borrowing limits and credentials in **Desktop > Team settings**; managers can change project policy and context there and approve individual assessments in **Desktop > Team workspace**.
6. In **Desktop > Team workspace**, the owner clicks **Sync workspace** to receive signed requests. For organization work, the owner can authorize an assessment directly. Manager and phone approvals run on the next owner sync. Each accepted request uses the shared context as of owner import. API responses are shared with everyone who can read the folder. Members click **Sync workspace** to see results.
7. Still in **Desktop > Team workspace**, the owner can accept Astra's answer or approve an eligible premium comparison. Choose between randomized answers. Any member can open a completed plan as a local draft in **Chat**, inspect it, start a separate native-agent run (tracked in **Tasks**), and review the changes in **Outputs**. This step uses the local user's own account permissions.

### Spending and routing

- Each provider request reserves one call from the member and project counters before network access. Failed calls keep their reservation. Counters roll over at the next reservation after midnight UTC. One assessment and one premium approval cost two calls. Each request has a 4,096 output-token cap. Configure monetary limits separately with each provider.
- [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) at low effort assesses every team request. At least 4/5 technical complexity and three independent work units are required for premium eligibility. A member cannot choose a model. The owner can decline or approve the recommendation.
- The shortlist is based on dated [Arena coding](https://arena.ai/leaderboard/agent/code) and [frontend](https://arena.ai/leaderboard/code/webdev/frontend) snapshots from December 12–13, 2026. Opus 5.5 challenges coding plans and Astra Max challenges visual plans. These comparisons evaluate text plans. They do not test rendered graphics. No live leaderboard feed is used.
- With three or more comparisons and at least two-thirds wins in a category, the challenger becomes preferred for approved premium work in that category. The initial Astra Low call and owner approval still apply.
- Project notes and task results provide shared context. Provider context windows, personal subscriptions, login sessions and token balances remain separate. See [Claude Code integration rules](https://code.claude.com/docs/en/legal-and-compliance).

### Trust boundaries

Ed25519 signatures verify messages. Shared files are readable by anyone with folder access. Keep secrets, personal information and sensitive source out of submissions and notes. Signing does not prevent deletion, denial of service or delays by the storage provider. Use one owner installation per workspace. Keep backups of the local profile and preserve checkout paths. Archive completed tasks to keep the queue below 40. The owner accepts signed requests up to seven days old.

The Rust organization service returns text only. Shared patches require local import. A synced task cannot directly start a native agent or terminal. Review drafts for unsafe instructions before starting local execution. Git worktrees separate changes but cannot sandbox local processes. Only use trusted repositories, CLI configurations and test commands. Never give native workers access to organization credentials through project files.

## Local agents

Sign in with the official provider tools. Enable trusted profiles in **Accounts**, then **Run settings**. Unknown quota is blocked unless explicitly allowed, except for Claude Code, which reports usage only while it works. A missing native identity requires manual confirmation. Select active accounts in the provider itself before refreshing. One active worker per provider is supported. ChatGPT handoff copies your objective and opens its website.

Medusa defaults to Astra Low for a default Codex profile when discovered. Local runs use Git worktrees and review changes before an explicit fast-forward merge. A clean original branch is required. Select an integration check or review manually. Fresh worktrees do not copy ignored dependencies. The planner reads AGENTS.md (rules, first) and TASKS.md (shared work, whose assigned paths it leaves alone); long files are trimmed around a `[trimmed N characters]` marker to fit the lead's prompt, noted in the activity, and never stop a run. Pausing waits for a batch boundary. Review preserved worktrees and any processes after interruption before resuming.

## Shortcuts, history and notifications

Press **Ctrl+K** for the command palette: go to any page (such as **Go to Team workspace** or **Go to Team settings**), start a new task, switch theme, refresh usage or open a recent run. **History** lists past runs with duration, agent calls and success rate per provider. A run's checklist has a step per planned task: who has it and what it is doing right now while it runs, a one-sentence result and the time once the lead accepts the work, and the reason in plain words when it is blocked, with a running count such as "3 of 7 done". Open a step for its files, acceptance check, assignment and diff. A run's live activity feed shows each working agent, its elapsed time and remaining quota. Windows notifies you when a run is ready to merge, is blocked or has merged while Medusa is in the background.

## Phone remote

Open **Settings > Phone remote** and turn it on. Medusa listens on port 47821 of your local network. Pair the Android app in [mobile](mobile/README.md) with the address and token shown there. The phone sees runs of the selected repository only, with the same live checklist (each step reaches it within about a quarter second of changing), and can start, pause, resume, cancel and merge them. It is plain HTTP: use it only on a network you trust. A new token disconnects paired phones. The API is documented in [mobile/API.md](mobile/API.md).

## Development

Use Windows x64 with Node 22.23 or newer, Git, stable Rust MSVC, Visual Studio C++ build tools and CMake. Run `npm ci`, then `node node_modules/electron/install.js` if the runtime is missing. Run `npm test`, `npm run smoke`, `npm run package` and `node smoke.mjs --packaged`. Use `npm start` for development.

The Rust component signs and verifies team messages, calls organization APIs, validates assessments and gates premium eligibility. Electron and TypeScript handle the desktop, local SQLite state, Windows key protection, call reservations, approval UI, native workers and Git integration. Tests simulate paid calls. Validate access and billing with a small authorized request before deploying to a team.

## Testing a team handoff

Use a private synced folder and only exchange **public** keys. Folder readers can see shared tasks and responses. Remove access at the storage provider when removing a teammate. Keep local credentials and private work out of shared tasks.

For automatic updates, turn on sync on each participating computer while the project is selected. This allows approved calls and opted-in local inference. Folder events trigger updates, with a 30-second fallback. If the owner's copy is offline, changes still need to reach it. Use **Sync workspace** for a manual retry. Check the shared balance and your own borrowing limit separately. Organization calls buy assessments, while a volunteer receives work for review.

For an isolated Windows test, point MEDUSA_BUILD_DIR to the folder containing win-unpacked and run `node smoke-team.mjs`. It uses two disposable profiles on one PC and no organization keys. Use `node smoke.mjs --packaged` for the wider app checks.

## Business accounts and shared budgets

Open **Desktop → Team workspace → Business accounts** in a connected workspace. Start with a private test folder. Each participating computer should run this version, since earlier owners do not enforce the monetary budget.

1. The owner sets a company domain, monthly USD cap and fixed internal reservation rates for assessments and premium calls. Confirm provider access and configure keys in Team settings on the owner PC.
2. Add teammates by public project key. Under **Verify a teammate’s work email**, select a member, generate a one-time code and send it privately to their work inbox. Medusa does not send email. The member enters the code from the same signed project, then syncs with the owner. Codes expire after 30 minutes. Alternatively the owner can verify the address independently before allocating funds.
3. Associate the work address with the correct member and assign a monthly allocation and borrowing limit. Email confirmation alone never grants a budget. Each member decides how much to contribute and how much to keep. The workspace folder contains addresses, amounts, jobs and answers readable by anyone with folder access.
4. Approved organization calls must satisfy daily call limits and monthly monetary limits. Changing prices requires reapproval of queued assessments. The owner reserves funds before calling a provider. A failed call can still cost money, so failed or interrupted dispatches retain reservations. Check the provider invoice independently.

These are internal USD accounting limits. They do not issue credits, reconcile provider invoices, transfer personal allowances or import subscription balances. Use provider-side controls for actual financial limits. Project signatures authenticate members. Email invitations are not corporate single sign-on. Local computing and volunteer work remain separate.
