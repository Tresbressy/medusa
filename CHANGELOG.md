# Changelog

Notable changes to Medusa, newest first. Each release follows [RELEASING.md](RELEASING.md). Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

**If you use the Team workspace, update every computer in it at the same time.** Shared files are now encrypted. Older copies can't read them, and this version refuses files that aren't encrypted.

### Added

- **Set in stone:** press and hold a finished step, on the PC or the phone, and it turns to stone: no agent can change the lines it wrote until you release it. Medusa checks every agent's change against them before it costs a review, again before it is accepted, and once more before a merge, so it holds for races and teammates' patches too. An agent that breaks one is told which lines to leave and gets another try. The **Set in stone** page lists everything that is held and how often it stopped a change, and can freeze whole files. You can still change the lines yourself.
- The phone link is encrypted, and you approve each new phone on your PC after checking that both show the same number. It works on Wi-Fi that Windows calls Public. You allow your network again after your PC sleeps or restarts, Medusa closes or the network changes. **Phones paired before this need the new app and pair once more.**
- **Connections:** start, follow and stop Medusa runs from other apps, such as VS Code, OpenCode, Claude Code, Codex and Gemini CLI, over one MCP connection. It is off until you turn it on, answers only on your PC, and every run an app asks for waits for your yes. Your phone's Desktop tab shows which apps are connected. [docs/CONNECTIONS.md](docs/CONNECTIONS.md) says which apps were tested and which weren't.
- More agents can work in a run: OpenCode, Gemini CLI, Qwen Code, Kilo Code and Kimi Code, and, untested so far, Cline, GitHub Copilot, Goose, Kiro, Auggie, Factory Droid, Junie, Mistral Vibe, Grok Build, Qoder, OpenHands or any other agent that speaks the Agent Client Protocol.
- The Team workspace encrypts every file it writes to the shared folder. The team file opens only for the owner and active members, and a member's own requests open only for the owner. The service that syncs the folder can't read tasks, notes or patches. A member set to 0 calls loses access from the owner's next sync, and their computer drops its copy of the team.
- The owner of a team can choose its two premium models with `MEDUSA_TEAM_CODING_MODEL` and `MEDUSA_TEAM_VISUAL_MODEL`. The [README](README.md#spending-and-routing) says how. Leave them unset to keep today's models.
- The phone shows what each run cost, as the PC does.
- When an agent runs out of usage partway through a task, Medusa hands its unfinished change to the next available agent, which picks up where it stopped. The cut-off attempt no longer counts against the task, and the checklist shows which agent's work was picked up.
- Agents share decisions. A worker can note a decision, such as a name, an interface or a library, and once the lead accepts its change every later worker is told to follow it. The run page lists them under "Decisions the agents share".
- **Share a recap** on a finished run makes a 1080 × 1920 picture of what the agents did, sized for a story or a short video, with the project's address inside the picture. Post on X or Bluesky opens a draft in your browser with the picture copied, or copy or save it. The goal is left out until you turn it on, and repository, branch, file and account names are never drawn.
- **Share a recap from the phone:** a finished run opens the same picture on the phone, with the goal off until you turn it on, and one tap hands it to Android's own share sheet.
- When one agent finishes work after another hits its usage limit, the recap leads with it ("Codex finished 2 tasks after Claude Code hit its usage limit").
- **Race two agents** on the Intelligence page gives two agents the same goal at the same time, each in its own worktree. It compares time, tokens, cost and test results, and another call compares the two changes without knowing whose they are. You can share the result as a picture, or review either change in Outputs and merge it from there.
- **Save a replay for reviewers** writes a run to one HTML file with the plan, every diff and the agents' decisions, to attach to a pull request. It runs no script, loads nothing, and leaves out credentials and your PC's folder paths.
- The merge question has a box, off until you tick it, that makes a merge commit with the line `Orchestrated-by: Medusa`. Medusa remembers your answer, and never adds the line to any other commit.
- **Share my GPU** on the Accounts page lets friends run open models from the Ollama on your PC, over Tailscale. Each friend gets an invite of their own with a daily number of requests, and you can remove one at any time. Their requests run one at a time, and your Ollama itself stays closed to them.
- **Team key pool** on the Accounts page: a team's owner connects one OpenRouter account and gives each member a key with a monthly limit in dollars, which OpenRouter enforces. A key travels as an invite that only that member can open.
- **Open model**, a new provider for the models shared with you either way. It runs through the Codex CLI with no OpenAI account. See [Shared models](docs/SHARED-MODELS.md).
- Usage rings: the bottom-left corner shows each signed-in agent with a ring for how much of its 5-hour limit is left. Hover for the reset time, or select it to open Accounts.
- Keyboard shortcuts for new runs, pages, settings, the sidebar and usage. Ctrl+/ lists them all, and the command palette shows each command's shortcut.
- The taskbar button shows the progress of the work under way and flashes when a run is ready or needs you, and the window title shows how many tasks are done.
- A shared browser: Claude Code and Codex open web pages in one browser that every agent on the run sees, instead of each fetching its own. A page an agent already read comes back as one line, and agents can search a page instead of reading all of it, which saves tokens. The Browser page shows the shared page, what each agent did and roughly how many tokens it saved. **Watch live** opens the window, and the switch on that page turns it off.
- After your first merged run, Medusa asks once whether you'd like to star the project on GitHub. Either answer, Star on GitHub or Not now, means it won't ask again.
- **Export results** on the Intelligence page saves the last benchmark as a report with a "Where Medusa loses" section, the raw numbers as JSON, and each task's raw log.
- `THIRD_PARTY_NOTICES.md` lists every open source package that ships inside Medusa, with its licence, and the installer now includes it.
- [PRIVACY.md](PRIVACY.md) lists every network connection Medusa makes, says plainly that your plans are never shared, and covers India's Digital Personal Data Protection Act, 2023. [TERMS.md](TERMS.md) and [TRADEMARKS.md](TRADEMARKS.md) cover use of the app and the name, and the website now has Privacy and Terms pages. [COMMITMENTS.md](COMMITMENTS.md) sets out the project's open source promises.
- Contributor guides: [CONTRIBUTING.md](CONTRIBUTING.md), a code of conduct, a security policy, issue forms, and docs on [architecture](docs/ARCHITECTURE.md), [building](docs/BUILDING.md), [the benchmark](docs/BENCHMARK.md) and [updates](docs/UPDATES.md).

- Agents know more about each other's work. The plan settles the names and formats that several tasks share, before anyone starts. Each worker sees what the agents beside it were asked for, and gets the files and names that the tasks before its own really delivered, read from their patches. The lead reviews against the shared decisions and against what it turned down before.
- Each worker gets a short skill for its kind of task, such as reproducing a fault before fixing it.

### Changed

- Every agent call opens smaller: a Claude Code worker with 56% fewer tokens and Codex with 21% fewer, because the tools and instructions nobody can use in a run are left out. Your own skills, memory and MCP servers stay. [docs/TOKENS.md](docs/TOKENS.md) has what was measured, what was tried and dropped, and what still needs a paid run.
- A short goal that names one or two files goes straight to one worker, without a planning call. The lead still reviews the patch. Ask for approval, Max power and runs with attached files are always planned.
- The planner sees every folder of the repository instead of the first files by name, and TASKS.md takes at most 4,000 characters, with every path it assigns kept in when it is cut.
- A run started from a teammate's plan or answer always asks for your approval before any worker starts, even when the project is set to **Full access**. Running it again asks too. Goals you type yourself keep the project's setting.
- The phone app fills the whole screen, with its header right under the status bar or notch. On a tablet, the composer and tab bar stay in a centred column. Its sizes and colours now match the PC.
- Both apps use the Inter typeface, which now ships with the PC app, and the same calmer motion.
- New runs use 3 workers unless you pick another number, instead of 4, because more than 2 or 3 mostly adds token cost. Repositories with saved run settings keep theirs, and **Max workers** in Run settings still goes up to 4.
- Runs use fewer tokens:
  - The lead reviews a small patch (up to 6,000 characters in at most 3 files) on a lighter model at medium effort. Large patches, Max power and a model you chose on the account still get the lead's own model.
  - A patch the lead turns down goes to the retry, which fixes it instead of starting over.
  - Workers are told to make the smallest change that fully does the task, the planner to use the fewest tasks, and the lead fails a patch that adds a dependency or feature the task did not ask for.
  - Claude Code calls keep the same system prompt in every worktree, so later calls read the prompt cache. Planning and review calls get only the read tools, none of your own MCP servers, and at most 40 turns. An older Claude Code that refuses these flags runs the call without them.
  - The planning prompt carries at most 12,000 characters of AGENTS.md and TASKS.md, and says when the file list is cut. The reviewer no longer gets a patch the worker pasted into its summary, and only workers get the shared browser.
- The run's cost and the benchmark split tokens into full-price input, cache writes, cache reads and output, and by planning, workers and reviews. Cursor's usage is now counted.
- The benchmark has 30 tasks. Four are the short benchmark, and the other 26 are changes Medusa itself needed, cut down to a few files each. You choose the short one or all 30, and **Stop** keeps what is already measured.
- Each release on the update feed includes a `SHA256SUMS` file, so you can check the installer you downloaded. The next version number comes from the titles of the merged pull requests.
- CI checks every pull request for a sign-off, leaked secrets, dependency licences and known security advisories.

### Fixed

- A Claude Code worker could not open the files you attached to a run, because they lie outside its worktree. It may now read that folder and nothing else outside.
- Planning and review calls on Claude Code ran in plan mode, which told the lead to write a plan file and ask you questions instead of answering. They now run with the read tools only.
- The token meter counts the cache writes that newer Codex versions report.
- The benchmark uses one agent for both sides. With two agents turned on, Medusa's side could look cheaper than it was. Its raw logs now hold everything the agent printed and the code it wrote, and leave out your account and folder names.
- The phone app no longer flashes white while it opens, or leaves an empty band above its header.
- The recap no longer counts a patch the review sent back as work picked up after a usage limit.
- The shared browser told a new agent call a page was "unchanged since you last read it" when only an earlier call of the same agent had read it.

## 1.2.1 (19 December 2026)

### Added

- Team pooling: send a task to a teammate, use an available local AI model, or share approved organization API calls. Each person controls their hours, their daily limits and when to pause. The desktop and the phone show the capacity left after pending offers and active work.
- A guide to a first volunteer handoff, which needs no paid API key.

There was no 1.2.0 release.

## 1.1.1 (16 December 2026)

### Changed

- Updates download faster.

## 1.1.0 (16 December 2026)

This version had to be installed by hand. Later updates arrive inside the app.

### Added

- An update button.
- The Home logo draws itself.

### Fixed

- Claude Code connects.
- The three-dots menu closes properly.
- Labels can no longer be selected.
