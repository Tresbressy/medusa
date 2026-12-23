<p align="center"><img src="website/assets/medusa.svg" alt="" width="72"></p>

<h1 align="center">Medusa</h1>

<p align="center"><b>One lead AI agent plans and reviews. Your coding agents do the work in parallel.</b><br>
Free and open source desktop app for Windows, with an Android companion.</p>

<p align="center">
<a href="https://github.com/Tresbressy/medusa-releases/releases/latest">Download</a> ·
<a href="docs/FAQ.md">FAQ</a> ·
<a href="docs/ARCHITECTURE.md">How it works</a> ·
<a href="CONTRIBUTING.md">Contribute</a>
</p>

<p align="center"><img src="docs/demo.gif" alt="The Medusa window during a sample run: four tasks on a plan are handed to Codex, Claude Code and Cursor, ticked off one by one with a sentence on what each did, and the run ends ready to merge." width="900"></p>
<p align="center"><sub>A sample run in the real Medusa window. The agents' steps are filled in for the recording.</sub></p>

Medusa runs the coding agent CLIs you already use (Claude Code, Codex, Cursor and Antigravity) as a team. A lead agent turns your goal into a plan, hands each part to a worker in its own git worktree, and reviews every change before it reaches an integration branch. Nothing touches your branch until you approve the merge.

- **Lead and workers:** the lead plans and reviews, workers code in parallel without editing each other's files. Up to 3 work at once, and you can set 1 to 4 in Run settings.
- **Usage limits don't lose work:** when one agent runs out of usage mid-task, the next agent picks up its unfinished change instead of starting over. The checklist shows who picked it up.
- **Agents that agree with each other:** when one agent decides a name, an interface or a library, every agent that works after it is told, so parallel agents don't build clashing code.
- **A recap you can share:** turn any finished run into a vertical picture showing which agents did what, and post it, copy it or save it, or share it from your phone. Your goal stays out of it unless you turn it on.
- **Race two agents:** give two agents the same goal, compare time, tokens and tests side by side, and keep the change you prefer.
- **A replay for reviewers:** save a run as one HTML file with the plan and every diff, ready to attach to a pull request.
- **One browser for every agent:** Claude Code and Codex open web pages in a browser they share, so they all see the same page and none of them pays to read it twice. Watch it live from the Browser page.
- **Works with your editor and other agents:** ask for a run from VS Code, OpenCode, Claude Code or another app that supports MCP, and let agents such as OpenCode or Gemini CLI work in your runs. See [what is tested and what isn't](docs/CONNECTIONS.md).
- **Usage at a glance:** a ring beside each agent in the sidebar corner shows how much of its 5-hour limit is left. The taskbar button fills as tasks finish and flashes when a run needs you.
- **Keyboard shortcuts:** Ctrl+N starts a run, Ctrl+1 to Ctrl+4 switch pages, Ctrl+U shows account usage, and Ctrl+/ lists the rest.
- **A benchmark you can rerun:** compare Medusa with a single agent on cost and on hidden checks, on your own machine.
- **Phone companion:** follow a run's live checklist and pause, resume, merge or share a recap from your Android phone over your local network.
- **Team workspace:** ask teammates for help, borrow a teammate's local model, or share an organization's API budget, with signed messages through a folder your team already syncs.
- **Local voice typing:** speak your goal. Speech is transcribed on your own computer.
- **No telemetry.** Every network connection is listed in [PRIVACY.md](PRIVACY.md).

## Get started

| Platform | Download | Notes |
| --- | --- | --- |
| Windows x64 | [Medusa-Setup.exe](https://github.com/Tresbressy/medusa-releases/releases/latest) | Not code-signed yet: choose **More info**, then **Run anyway**. |
| Android | Build from source: see [mobile/README.md](mobile/README.md) | Pairs with the desktop app on your local network. A ready APK comes with the first public release. |

The draft [code signing policy](docs/CODE_SIGNING.md) says how Windows releases will be signed.

1. Install at least one agent CLI and sign in to it (Claude Code, Codex, Cursor or Antigravity). Medusa shows how if none is found.
2. Open Medusa, pick a Git repository with at least one commit, and type what you want done.
3. Watch the checklist, review the changes, and approve the merge.

**Requirements:** Windows x64, Git, and your own subscription to at least one agent CLI. Medusa itself is free.

## How it compares

| | Medusa | Running agents in separate terminals |
| --- | --- | --- |
| Planning and splitting work | Lead agent | You |
| Review before merge | Lead agent, then you | You |
| Conflicting edits | Separate worktrees, reviewed patches | Up to you |
| Mixing vendors (Claude Code, Codex, Cursor) | Yes | Yes |
| Follow from your phone | Yes | No |
| Measured against a single agent | Built-in benchmark | No |

Medusa isn't always better than one agent. Run the benchmark on your own machine and see, and read [how it works](docs/BENCHMARK.md). See the [FAQ](docs/FAQ.md) for more.

We built Medusa so you can work with several coding agents in one app without opening a separate terminal for each one. When you work as a team, you can pool resources by sharing a local AI model or using your organization’s shared budget for AI requests.

Plan tasks, review changes and choose what to merge. Each teammate controls what they contribute. Personal accounts and token balances stay separate.

## Try Medusa

Medusa is free to use. Coding providers may require accounts and charge for usage.

**[Watch the 45-second walkthrough](docs/demo/Medusa-cart-walkthrough.mp4)** · [Captions](docs/demo/Medusa-cart-walkthrough.srt) · [Share feedback](https://github.com/Tresbressy/medusa/issues/new?template=feedback.yml)

The walkthrough replays a Medusa run with scripted agents. The separate Git worktrees, code changes, tests and final merge prompt come from the actual run.

**Try the [empty-cart example](examples/empty-cart/README.md).** Run it offline with Git and Node.js 22 or newer. The first test passes while the empty cart is still blank. The independent check shows what the test missed. You can try this part without an AI account.

## Team pooling

**Start with a volunteer task.** You need two people, two Windows PCs with Git, a local copy of the same project on each PC and a private folder that syncs between them. You can complete the example below without an AI account, a local model or an organization API key.

- The **owner** creates the workspace, adds members, sets limits and runs the scheduler. The owner’s PC must sync for requests to move forward. A **manager** can also approve assessments and change shared project policy and context.
- A **member** can request help, offer help or both. A **worker** is a member who offers time or local computing capacity.
- The **shared folder** carries encrypted, signed requests, offers and results. Your **Git checkout** is your local working copy of the code. Keep these separate. Pooling does not sync your whole repository or merge anyone’s edits. Use Git to exchange project revisions.
- Every file in the folder is encrypted for the team members who should read it, so the storage provider and anyone else with folder access can't read tasks, project notes, answers, patches or business account details. Signatures show who sent each file. Still never put passwords, private keys or tokens in task text: members and the organization's AI provider read it.

### Set up a team

1. **Both people** open their own trusted Git checkout using the repository selector at the top of Medusa. Choose a branch with at least one commit. Open **Desktop > Team settings** and use **Copy public key**. This identifies your checkout. Exchange only public keys and verify them with each other over a separate trusted channel.
2. **Owner** creates an empty private folder outside all Git checkouts using a folder sync service the team controls. Give only approved teammates access. In **Create workspace**, click **Choose folder and create** and select that folder. Medusa does not provide the folder sync service.
3. **Member** waits for the folder to sync, then pastes the owner’s public key under **Join a workspace** and clicks **Choose shared folder and join**. Select the local copy of the same shared folder.
4. **Owner** enters the member’s key and display name, sets a positive daily call cap and clicks **Save member**. A member cap of zero disables participation, including volunteering. Leave lending off and organization keys empty for the example. A positive cap alone does not make a paid request.
5. **Owner, then member** click **Sync workspace**. Open **Desktop > Team workspace** or press **Ctrl+K** and choose **Go to Team workspace**. Look for both names. Sharing and automatic sync start off.

### Try your first handoff

1. **Member** opens **Pool usage > Volunteer for tasks**. Set one assignment slot and a daily limit of one task. Set both UTC hours to 0 for all-day availability. Click **Save worker offer**. Sync the owner, then the member so the offer is acknowledged.
2. **Owner** opens **Submit a task**, selects **Volunteer** and picks the member under **Assign to**. Enter “What should the cart show when there are no items? Suggest one test.” Click **Sign and send to owner** and sync.
3. **Member** syncs, opens the offer and clicks **Accept task**. Sync the owner, then the member. Enter “Show an empty cart message. Test that checkout is disabled when the last item is removed.” Click **Send answer**.
4. **Owner** syncs and opens **Teammate response**. The job should show **Complete**. Sync the member again to see the final status. The slot is free again, but the member has used today’s one task. Increase the daily limit or wait until the next UTC day before offering more.

Allow the folder service to finish copying changes between steps. With automatic sync enabled, Medusa watches the folder and checks every 30 seconds as a fallback while the app is running with that project selected. Automatic sync can also start opted-in model work and approved API calls. Only one member action can wait for owner acknowledgment at a time.

### Choose where a request goes

| Route | What happens | What you need |
| --- | --- | --- |
| **Volunteer** | A person accepts and replies with text or a reviewed patch. Pick a specific teammate to keep the task with them, or leave it open to eligible volunteers. | An available volunteer. No automatic paid fallback. |
| **Compute** | A teammate’s local AI model answers automatically during sync. It sees the task and shared project context and has no file or shell tools. | A PC offering local compute. The task waits if none is free. |
| **Org API** | The owner’s PC sends the task and context to an external AI provider for a paid assessment after owner or manager approval. | Organization keys, available budget and approval. This is the default after every submission. |
| **Auto** | Medusa tries available compute first, then a volunteer. If neither is available, it requests approval for an organization assessment. | Choose this only if you are comfortable with all three routes. |

Choose a specific route to control where the request can go. You can submit up to eight independent tasks by putting one on each line and enabling the line option. For private work, open a local draft in **Chat** instead of sending it to the team.

### Offer capacity and control usage

Open **Team workspace > Pool usage**. Choose one worker mode, volunteer or compute. Lending organization calls is a separate choice.

- **Volunteer for tasks** when you want to review requests yourself. **Release task** gives up the assignment. An untargeted task can go to another worker. If the named volunteer declines a targeted task, the requester must choose someone else.
- **Share local compute** only on a PC where you want automatic model runs. Start Ollama on `127.0.0.1:11434`, check the installed model name with `ollama list`, enter a local GGUF model name and click **Save worker offer**. Cloud models are rejected. Each PC processes at most one model request per sync. This uses your PC’s resources.
- **Assignment slots** limit simultaneous work. **Daily limit** caps contributions across both worker modes. A pending offer reserves a slot and daily capacity. Acceptance counts once, even if you later release the task. A completed compute answer counts once. Two slots with one daily task left means only one open slot. Hours use UTC, can cross midnight and cover the full day when start and end match.
- **Pool organization calls** lets you enter how many unused calls you will lend per day. Click **Share organization calls**. Set lending to zero to stop future loans. A borrower uses their own allowance first, then an eligible lender’s, subject to the owner’s borrowing limit and workspace cap. For example, lending two of five unused calls leaves at least three for yourself. Personal ChatGPT and Claude subscriptions, logins and token balances stay separate.
- **Quick pause** stops new local contributions and requests withdrawal of lending and any business pledge. Sync with the owner to propagate the change. The owner can pause the whole pool. Work already in flight can finish. To remove someone, disable their membership and separately revoke their folder access.

### Review results and troubleshoot

- **Queued** means the task is waiting for a matching worker. Check the selected route, target, UTC hours, available slots, daily limits and pause controls. **Submitted** on the Org API route means approval is needed. Approved requests may still need an owner sync.
- **Offered** reserves capacity for up to an hour. **Accepted** work stays assigned until returned or released. If a compute offer expires or fails, check the contributing PC and any existing work before retrying. Medusa avoids silently running the same compute ticket twice.
- **Nothing changed after sync?** Check that both PCs selected the right project, the folder service finished syncing and the owner is online. Sync the owner and then the member. Check the latest 100 activity entries before resubmitting.
- **Got an answer?** Inspect it before opening it in **Chat**. Running a plan locally uses your own tools and permissions. Review results in **Outputs**. For code, use **Export tracked patch** and **Review in worktree**. A worktree is a separate checkout for inspection. Both sides need the same base commit. Only tracked text edits up to 48 KiB are supported. Review the diff before running checks or merging.
- **Using a phone?** A [paired Android phone](#phone-remote) can show capacity and requests, pause sharing, accept volunteer offers or authorize assessments according to the desktop user’s role. The phone is optional.

### Enable paid organization requests

Skip this section for volunteer-only or local-model teams. On the owner PC, open **Team settings > Organization keys**. Save a dedicated OpenAI API key for assessments and an Anthropic key for eligible coding comparisons. Set provider spending limits, a workspace daily cap and per-member caps and borrowing limits. Keep shared project notes suitable for sending to the provider. The owner imports context when receiving the request. Responses are visible to folder readers.

The owner PC protects stored keys with Electron safeStorage under its Windows profile. Keep that profile and its SQLite data private. Managed deployments can set `MEDUSA_ORG_OPENAI_KEY` and `MEDUSA_ORG_ANTHROPIC_KEY` as process-level fallbacks across projects. Clearing saved keys leaves those fallbacks in place. For monthly dollar limits see [Business accounts and shared budgets](#business-accounts-and-shared-budgets).

### Spending and routing

- Each provider request reserves one call from the member and project counters before network access. Failed calls keep their reservation. Counters roll over at the next reservation after midnight UTC. One assessment and one premium approval cost two calls. Each request has a 4,096 output-token cap. Configure monetary limits separately with each provider.
- [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) at low effort assesses approved Org API requests. At least 4/5 technical complexity and three independent work units are required for premium eligibility. A member cannot choose a model. The owner can decline or approve the recommendation.
- The shortlist is based on dated [Arena coding](https://arena.ai/leaderboard/agent/code) and [frontend](https://arena.ai/leaderboard/code/webdev/frontend) snapshots from December 12–13, 2026. Opus 5.5 challenges coding plans and Astra Max challenges visual plans. These comparisons evaluate text plans. They do not test rendered graphics. No live leaderboard feed is used.
- With three or more comparisons and at least two-thirds wins in a category, the challenger becomes preferred for approved premium work in that category. The initial Astra Low call and owner approval still apply.
- To use other models, set them on the owner PC and restart Medusa: `MEDUSA_TEAM_CODING_MODEL` replaces Opus 5.5 for coding comparisons, and `MEDUSA_TEAM_VISUAL_MODEL` replaces `gpt-6.3-astra` for both the first assessment and visual comparisons. Blank values keep the defaults.
- Project notes and task results provide shared context. Provider context windows, personal subscriptions, login sessions and token balances remain separate. See [Claude Code integration rules](https://code.claude.com/docs/en/legal-and-compliance).

### Trust boundaries

Ed25519 signatures verify messages. Every shared file is also encrypted (X25519, HKDF-SHA256 and AES-256-GCM) for its readers: the team file for the owner and active members, and each member's requests for the owner only. Anyone else with folder access, including the storage provider and a member set to 0 calls, sees ciphertext; a member set to 0 loses access from the owner's next sync, and their computer drops its copy of the team when it syncs. Folder access still shows file names, sizes, times and which member keys can read each file. Everyone in a workspace must run this version: older copies of Medusa can't read encrypted files, and this version refuses unencrypted ones. A member joins first, sends the owner their key, and sees the team after the owner adds them and syncs. Keep secrets, personal information and sensitive source out of submissions and notes, since tasks still go to the organization's AI provider. Signing does not prevent deletion, denial of service or delays by the storage provider. Use one owner installation per workspace. Keep backups of the local profile and preserve checkout paths. Archive completed tasks to keep the queue below 40. The owner accepts signed requests up to seven days old.

The Rust organization service returns text only. Shared patches require local import. A synced task cannot directly start a native agent or terminal. Review drafts for unsafe instructions before starting local execution. A run started from a teammate's task, answer or plan always uses **Ask for approval**, whatever the approvals pill says, so no worker starts before you approve its plan; running it again keeps that. Your own typed draft keeps your setting. Git worktrees separate changes but cannot sandbox local processes. Only use trusted repositories, CLI configurations and test commands. Never give native workers access to organization credentials through project files.

## Local agents

Sign in with the official provider tools. Enable trusted profiles in **Accounts**, then **Run settings**. Unknown quota is blocked unless explicitly allowed. A missing native identity requires manual confirmation. Select active accounts in the provider itself before refreshing. One active worker per provider is supported. ChatGPT handoff copies your objective and opens its website.

Medusa defaults to Astra Low for a default Codex profile when discovered. Local runs use Git worktrees and review changes before an explicit fast-forward merge. A clean original branch is required. Select an integration check or review manually. Fresh worktrees do not copy ignored dependencies. The planner reads AGENTS.md (rules, first) and TASKS.md (shared work, whose assigned paths it leaves alone); long files are trimmed around a `[trimmed N characters]` marker to fit the lead's prompt, noted in the activity, and never stop a run. Pausing waits for a batch boundary. Review preserved worktrees and any processes after interruption before resuming.

## Shortcuts, history and notifications

Press **Ctrl+K** for the command palette: go to any page (such as **Go to Team workspace** or **Go to Team settings**), start a new task, switch theme, refresh usage or open a recent run. **History** lists past runs with duration, agent calls and success rate per provider. A run's checklist has a step per planned task: who has it and what it is doing right now while it runs, a one-sentence result and the time once the lead accepts the work, and the reason in plain words when it is blocked, with a running count such as "3 of 7 done". Open a step for its files, acceptance check, assignment and diff. A run's live activity feed shows each working agent, its elapsed time and remaining quota. Windows notifies you when a run is ready to merge, is blocked or has merged while Medusa is in the background.

## Phone remote

Open **Settings > Phone remote** and approve your trusted home or office network for this session. Windows can stay on Public. Scan the invitation with the [Android app](mobile/README.md), compare the verification number and approve the phone on the PC. Paired phones can see code and control runs, including merging. Remove lost phones in Settings. Existing users must pair again. See the [LAN API](mobile/API.md).

## Development

Use Windows x64 with Node 22.23 or newer, Git, stable Rust MSVC, Visual Studio C++ build tools and CMake. Run `npm ci`, then `node node_modules/electron/install.js` if the runtime is missing. Run `npm test`, `npm run smoke`, `npm run package` and `node smoke.mjs --packaged`. Use `npm start` for development.

The Rust component signs and verifies team messages, calls organization APIs, validates assessments and gates premium eligibility. Electron and TypeScript handle the desktop, local SQLite state, Windows key protection, call reservations, approval UI, native workers and Git integration. Tests simulate paid calls. Validate access and billing with a small authorized request before deploying to a team.

## Testing a team handoff

For an isolated Windows test, point MEDUSA_BUILD_DIR to the folder containing win-unpacked and run `node smoke-team.mjs`. It uses two disposable profiles on one PC and no organization keys. Use `node smoke.mjs --packaged` for the wider app checks.

## Business accounts and shared budgets

Open **Desktop → Team workspace → Business accounts** in a connected workspace. Start with a private test folder. Each participating computer should run this version, since earlier owners do not enforce the monetary budget.

1. The owner sets a company domain, monthly USD cap and fixed internal reservation rates for assessments and premium calls. Confirm provider access and configure keys in Team settings on the owner PC.
2. Add teammates by public project key. Under **Verify a teammate’s work email**, select a member, generate a one-time code and send it privately to their work inbox. Medusa does not send email. The member enters the code from the same signed project, then syncs with the owner. Codes expire after 30 minutes. Alternatively the owner can verify the address independently before allocating funds.
3. Associate the work address with the correct member and assign a monthly allocation and borrowing limit. Email confirmation alone never grants a budget. Each member decides how much to contribute and how much to keep. The workspace folder holds addresses, amounts, jobs and answers, encrypted so only the owner and active members can read them.
4. Approved organization calls must satisfy daily call limits and monthly monetary limits. Changing prices requires reapproval of queued assessments. The owner reserves funds before calling a provider. A failed call can still cost money, so failed or interrupted dispatches retain reservations. Check the provider invoice independently.

These are internal USD accounting limits. They do not issue credits, reconcile provider invoices, transfer personal allowances or import subscription balances. Use provider-side controls for actual financial limits. Project signatures authenticate members. Email invitations are not corporate single sign-on. Local computing and volunteer work remain separate.

## Verify the sample and release

From the repository root, run `node --test scripts/starter.test.mjs` to exercise the starting bug, the fix and a regression in a temporary copy. Run `python scripts/build-public-demo.py` with Python 3.10+ to create the standalone ZIP, walkthrough, captions, combined kit and checksums under `dist/public-demo/`.

Run `node scripts/check-public-release.mjs` to check the latest stable release anonymously, or append a tag such as `v1.2.1`. It verifies Windows asset availability across GitHub and the configured update feed. It does not run the installer or verify its signature.

The **Free GitHub launch** workflow builds the kit on relevant pull requests. A manual run checks an existing stable release. To attach the kit, run from main at the release commit with **attach** selected. It requires matching version, commit and public assets. It cannot create a release or replace previously attached files.
