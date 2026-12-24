# Frequently asked questions

**Does Medusa send my code anywhere?**
Medusa itself doesn't. The agent CLIs you set up (Claude Code, Codex and others) send your prompts and files to their own services under your own account, exactly as they do when you use them directly. Medusa has no telemetry. Every connection it makes is listed in [PRIVACY.md](../PRIVACY.md).

**Do I need to pay for Medusa?**
No. Medusa is free and open source. You use your own subscriptions to the agent CLIs.

**Which agents does it work with?**
Claude Code, Codex, Cursor and Antigravity, plus a ChatGPT handoff that copies your goal into the website. Adapters live in `src/providers.ts`, so adding another CLI is one table entry and its parser. OpenCode, Gemini CLI and other agents that speak the Agent Client Protocol can join from the Connections page, and apps such as VS Code can start a run from their side. [CONNECTIONS.md](CONNECTIONS.md) lists each one and whether it was tested.

**Can I use open models?**
Yes, when someone shares one with you. A friend can share models from the Ollama on their PC over Tailscale, or your team's owner can give you an OpenRouter key with a monthly limit. Both run through the Codex CLI and need no OpenAI account. See [Shared models](SHARED-MODELS.md).

**How do parallel agents avoid editing the same files?**
Each worker gets its own git worktree and branch. The lead agent plans which files each task touches, reviews every patch before it lands in an integration worktree, and nothing reaches your branch until you approve a fast-forward merge.

**Why not just run agents in tmux with git worktrees?**
You can, and for some people that's enough. Medusa adds the planning and reviewing you'd otherwise do by hand, a live checklist of who is doing what, a phone app to follow and steer runs, team sharing, and a benchmark so you can check, with your own agents, whether it beats a single agent.

**Is it better than one agent?**
Sometimes, and not always. Run the built-in benchmark on the Intelligence page to compare Medusa with a single plain agent call on cost and on hidden checks. Export results saves a report with a "Where Medusa loses" section and the raw logs, and [docs/BENCHMARK.md](BENCHMARK.md) explains the method.

**Why does Windows show a SmartScreen warning?**
The installer isn't code-signed yet. Choose **More info**, then **Run anyway**. We plan to apply for free code signing for open source projects once the first public release is out.

**Why is the Android app so large?**
It includes a speech-to-text model so voice typing works on the phone without sending audio anywhere.

**Is there a macOS or Linux version?**
The desktop app is Windows only for now. Its tests run on Linux and macOS, so ports are possible. Say in Discussions if you need one.

**Can an agent break my project?**
Agents work in separate worktrees, not on your branch. Choose **Ask** as the project's access level to approve each plan before work starts. Merges always wait for you.
