# Changelog

Notable changes to Medusa, newest first. Each release follows [RELEASING.md](RELEASING.md). Versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- When an agent runs out of usage partway through a task, Medusa hands its unfinished change to the next available agent, which picks up where it stopped. The cut-off attempt no longer counts against the task, and the checklist shows which agent's work was picked up.
- Agents share decisions. A worker can note a decision, such as a name, an interface or a library, and once the lead accepts its change every later worker is told to follow it. The run page lists them under "Decisions the agents share".
- **Save a recap image** on a finished run saves a 1080 × 1920 picture of what the agents did, sized for a story or a short video.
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
- The run's cost and the benchmark split tokens into full-price input, cache writes, cache reads and output, and by planning, workers and reviews. Cursor's usage is now counted, and the benchmark has a fourth task that changes several files.
- Releases now need an approval before they publish, and each one includes a `SHA256SUMS` file.
- CI checks every pull request for a sign-off, leaked secrets, dependency licences and known security advisories.

### Fixed

- The shared browser told a new agent call a page was "unchanged since you last read it" when only an earlier call of the same agent had read it.

## 1.2.1

Team pooling and a first-handoff guide. Earlier releases are listed on the [releases page](https://github.com/agnsha/medusa-releases/releases).
