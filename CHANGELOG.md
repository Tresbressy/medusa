# Changelog

Notable changes to Medusa, newest first. Each release follows [RELEASING.md](RELEASING.md). Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- When an agent runs out of usage partway through a task, Medusa hands its unfinished change to the next available agent, which picks up where it stopped. The cut-off attempt no longer counts against the task, and the checklist shows which agent's work was picked up.
- Agents share decisions. A worker can note a decision, such as a name, an interface or a library, and once the lead accepts its change every later worker is told to follow it. The run page lists them under "Decisions the agents share".
- **Share a recap** on a finished run makes a 1080 × 1920 picture of what the agents did, sized for a story or a short video, with the project's address inside the picture. Post on X or Bluesky opens a draft in your browser with the picture copied, or copy or save it. The goal is left out until you turn it on, and repository, branch, file and account names are never drawn.
- When one agent finishes work after another hits its usage limit, the recap leads with it ("Codex finished 2 tasks after Claude Code hit its usage limit").
- **Race two agents** on the Intelligence page gives two agents the same goal at the same time, each in its own worktree. It compares time, tokens, cost and test results, and another call compares the two changes without knowing whose they are. You can share the result as a picture, or review either change in Outputs and merge it from there.
- **Save a replay for reviewers** writes a run to one HTML file with the plan, every diff and the agents' decisions, to attach to a pull request. It runs no script, loads nothing, and leaves out credentials and your PC's folder paths.
- The merge question has a box, off until you tick it, that makes a merge commit with the line `Orchestrated-by: Medusa`. Medusa remembers your answer, and never adds the line to any other commit.
- The phone link is encrypted. The QR code now carries the fingerprint of your PC's own certificate, and your phone talks to that PC and nothing else. Typing the 6-character code works too: phone and PC each prove they know it without sending it. **Phones paired before this need the new app and pair once more.**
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

### Changed

- Runs use fewer tokens:
  - The lead reviews a small patch (up to 6,000 characters in at most 3 files) on a lighter model at medium effort. Large patches, Max power and a model you chose on the account still get the lead's own model.
  - A patch the lead turns down goes to the retry, which fixes it instead of starting over.
  - Workers are told to make the smallest change that fully does the task, the planner to use the fewest tasks, and the lead fails a patch that adds a dependency or feature the task did not ask for.
  - Claude Code calls keep the same system prompt in every worktree, so later calls read the prompt cache. Planning and review calls get only the read tools, none of your own MCP servers, and at most 40 turns. An older Claude Code that refuses these flags runs the call without them.
  - The planning prompt carries at most 12,000 characters of AGENTS.md and TASKS.md, and says when the file list is cut. The reviewer no longer gets a patch the worker pasted into its summary, and only workers get the shared browser.
- The run's cost and the benchmark split tokens into full-price input, cache writes, cache reads and output, and by planning, workers and reviews. Cursor's usage is now counted.
- The benchmark has 30 tasks. Four are the short benchmark, and the other 26 are changes Medusa itself needed, cut down to a few files each. You choose the short one or all 30, and **Stop** keeps what is already measured.
- Releases now need an approval before they publish, and each one includes a `SHA256SUMS` file.
- CI checks every pull request for a sign-off, leaked secrets, dependency licences and known security advisories.

### Fixed

- The recap no longer counts a patch the review sent back as work picked up after a usage limit.
- The shared browser told a new agent call a page was "unchanged since you last read it" when only an earlier call of the same agent had read it.

## 1.2.1

Team pooling and a first-handoff guide. Earlier releases are listed on the [releases page](https://github.com/agnsha/medusa-releases/releases).
