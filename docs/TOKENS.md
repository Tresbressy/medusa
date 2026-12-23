# Where a run's tokens go

What Medusa sends to the agents, what each saving is worth, and what was tried and left out. Measured on 2026-12-23. Update the numbers when you change a prompt or a flag.

## How this was measured

Nothing here used a paid account or a real model. The real CLIs (Claude Code 2.1.357, Codex 0.180.0) ran on Linux against a stand-in for the model on 127.0.0.1, which logged each request and answered with fixed text. Both versions of Medusa ran the same scripted runs, in a copy of this repository.

- Tokens are counted with OpenAI's `o200k` tokenizer. That is close for Codex. Claude's own count differs, so read its numbers as before and after, not as a bill.
- The count is each call's **opening request**. A real call takes many turns and sends the opening again on every one, mostly as cheap cache reads. What the agent reads and writes comes on top, and Medusa doesn't change that part.
- The scripted answers are the same on both sides, so these numbers say nothing about how good a model's work is.

## Whole runs

| Run | Before | After | Change |
| --- | ---: | ---: | ---: |
| Four tasks, one patch turned down, Claude Code leads | 101,282 | 71,937 | −29% |
| The same, Codex leads | 134,547 | 98,483 | −27% |
| Small goal, Claude Code only | 28,395 | 10,957 | −61% |
| Small goal, Codex only | 38,888 | 18,371 | −53% |

## Each change

| Change | Before | After | What stays |
| --- | ---: | ---: | --- |
| Claude Code worker, opening | 12,554 | 5,547 | Editing, search, shell and web tools, your skills, memory and MCP servers |
| Claude Code plan or review, opening | 5,250 | 4,560 | Read, Grep and Glob, now without plan mode's order to write a plan file and ask questions |
| Codex worker, opening | 11,378 | 8,937 | Every tool except starting its own agents, and the same sandbox |
| Codex plan or review, opening | 11,190 | 8,749 | The same |
| Plan prompt, Claude Code leads | 4,297 | 3,296 | AGENTS.md as before |
| Plan prompt, Codex leads | 4,297 | 2,443 | AGENTS.md once, as Codex loads it itself |
| File list in the plan prompt | 1,311, 69 of 288 files missing | 1,218, none missing | Media files are counted, not named |
| Small goal | 3 calls | 2 calls | The lead's review |
| Links of a web page (two real pages) | 3,834 | 2,482 | The numbers `browser_click` takes |
| Shared browser's tool list | 284 | 209 | All five tools. Both CLIs load it only when it is needed, so it isn't in the opening |

Workers' prompts grew from about 285 to 495 tokens and reviews from about 345 to 475. That pays for what agents now know about each other, and it is counted in the whole runs above.

The older versions Claude Code 2.1.100 and 2.1.220 and Codex 0.145 take the same settings. Codex 0.120 refuses one of them, so Medusa runs that call again without them, on the same model.

## What agents tell each other

- **Settled in the plan:** the lead lists names, signatures and formats that several tasks share, and which task owns each.
- **Partners:** each worker sees what the agents beside it were asked for and which paths they own. In [a study of two agents in one codebase](https://arxiv.org/html/2611.00314v1), Claude passed 57% of tasks that fit together when it knew nothing of its partner, 60% when it knew one existed, 63% when the two could message each other, and 83% when each also had the other's requirement word for word. The costs were 1.14, 1.21, 1.43 and 1.31 times those of one agent doing both. Medusa gives the requirement without the messages, which the study didn't test.
- **Finished work:** a task gets the files and declared names from the patches it builds on. Checked on this repository's history: of 60 names that later commits used, the note held 53, in 146 tokens on average.
- **Reviews:** the lead sees the shared decisions, what it turned down before, and that its files are from before the patch.
- **One short skill per task:** in [SkillsBench](https://arxiv.org/html/2602.12670v4) skills people wrote raised pass rates by 11.6 points on software tasks, and short ones did far better than long ones. Medusa's own have not been measured on a model.

## Small goals

`direct.ts` skips planning when a goal of up to 800 characters names one or two files. On the 30 tasks of the larger benchmark (#49), 26 of the 27 that one file solves go straight to a worker, and the 3 that need several files are all planned. The rule was tuned on those tasks, so expect it to do a little worse on others. When it is wrong, one worker does work that could have been split, with the whole repository open to it.

## Tried and left out

| Idea | Why not |
| --- | --- |
| Show the reviewer moved and deleted files by name only | Saved 0.02% on 161 real patches |
| Turn off Claude Code's memory (about 540 tokens a call) | Agents would lose what you taught Claude about the repository |
| Keep your own MCP servers from workers | With 90 tools connected they add about 1,700 tokens, as names only, and some work needs them |
| Turn off Codex's built-in skills | Saves about 190 tokens and takes image generation away |
| Give each worker only the decisions that look relevant | Saves at most about 1,000 tokens (estimated), on runs with many long decisions, and can hide the one that matters |
| Let agents message each other while they work | In the study above, messages alone gained 3 points over knowing of a partner, for 18% more cost |
| Keep one lead session for the plan and all reviews | Every review would read the whole planning session again, and small patches go to a lighter model that can't share its cache. For Codex, only a paid run can show whether it saves anything |
| Review several patches in one call | Would save one opening per batch. Whether the lead then misses more can't be tested without a model |
| Cut tool output shorter | The one independent test of this found −5% to +5% cost ([Quesma](https://quesma.com/blog/does-rtk-make-ai-coding-cheaper/)) |
| Code index servers, summaries of earlier sessions, "caveman" style | Independent tests found small savings or higher cost |

## What a paid run still has to show

1. That checks passed don't drop. Run the benchmark before and after, at least three times each, on the same agent and power ([BENCHMARK.md](BENCHMARK.md)). The plain call of the benchmark goes through the same settings and opens smaller too, so compare Medusa's side with Medusa's side of an older build.
2. How much of the saving reaches the bill or the plan's limits. Most of an opening is a cheap cache read after the first turn, so expect less than the percentages above.
3. That a small goal without a plan passes as often as a planned one.
4. That the partner notes, the settled names and the skills lead to fewer patches turned down.
