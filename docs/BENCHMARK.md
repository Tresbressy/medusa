# Benchmark

Medusa's benchmark answers one question: on the same task, is a Medusa run better than one plain call to the same agent? It measures what actually happened. Nothing in it is estimated.

## What it does

The benchmark runs four small JavaScript tasks from [`src/bench.ts`](../src/bench.ts): write a module, fix a bug, add a feature and change several files. Each task runs twice, in a fresh Git repository in a temporary folder:

1. **Plain call:** the task's goal goes to one agent once, on the CLI's default model, with full access.
2. **Medusa run:** the same goal goes through a full Medusa run (plan, workers, review) at the thinking power you have set.

Both sides use the same agent: the lead chosen in Run settings, or else the first allowed agent that is ready.

Afterwards, hidden checks score each side. These are five expressions per task, and the agents never see them. The checks run in their own Node process, outside the folder the agent worked in.

For each side the benchmark records:

| Measure | Where it comes from |
| --- | --- |
| Cost | The dollar cost the agent CLI reports. Codex and Cursor report only tokens, so the comparison uses tokens when no dollar figure was reported. Antigravity reports neither, so its cost reads **Not measured**. |
| Tokens | The token count the agent CLI reports. |
| Time | Wall-clock seconds from start to finish. |
| Checks passed | How many of the five hidden checks returned true. |

## Run it

You need Medusa on Windows, Git, and one agent CLI that is installed, signed in and has usage left.

1. Open Medusa and select a repository. The benchmark takes its agent and thinking power from that repository's settings and never touches its files.
2. Set the thinking power next to the goal box, and the lead in Run settings if you have more than one agent.
3. Go to **Intelligence**.
4. Choose **Run benchmark**. Medusa asks first, because the benchmark uses your agents' paid usage.
5. When it finishes, choose **Export results** and pick a folder. Export before you run it again: Medusa keeps only the last result, and the raw logs sit in a temporary folder until then.

The export creates a `medusa-bench-<date>` folder that holds:

- `REPORT.md`: the totals, every task's numbers, where the tokens went (full-price input, cache writes, cache reads and output, split by planning, workers and reviews), **Where Medusa loses**, and how to repeat the run.
- `results.json`: the same numbers, plus the app version, platform, thinking power, agent and the exact tasks and checks.
- `<task>-plain.log`: every line the agent CLI printed, then its final answer or error, then the change it made as a patch.
  Claude Code's first line names the model it used.
- `<task>-medusa.json`: the Medusa run as it was saved, with its plan, its tasks, each task's patch and model, and the review notes. Your masked account, the temporary folder's path and your home folder's path are left out.

## Rules for publishing a result

A benchmark only builds trust if a reader can check it. Before you quote a number in the README, a post or a talk:

- **Publish the whole export folder,** raw logs included. Don't share only the totals. Read the logs first: an agent CLI can print the names of your own tools and folders.
- **Keep the "Where Medusa loses" section,** even when it is short. If it is empty, say that it was one run.
- **Run it at least three times** on the same agent and power, and report every run, not the best one.
- **Name the agent, the model, the thinking power and the Medusa version,** and the agent CLI's version (`claude --version`), which the export doesn't record. These all change the result.
- **Expect different numbers.** Agents don't answer the same way twice, so repeating a run repeats the method, not the exact figures. Compare several runs.
- **Say what it doesn't cover:** four small JavaScript tasks, one agent at a time, and costs as the CLIs report them.

## What it doesn't tell you

- How Medusa does on a large codebase, or on languages other than JavaScript.
- How the different agents compare with each other. Each benchmark run uses one agent for both sides.
- Anything about quality beyond the five hidden checks per task.

To add a task, add it to `tasks` in `src/bench.ts` with its starting files and hidden checks, add its scripted answer to `right` and `which` in `tests/bench.test.ts`, and make sure that test still passes.
