# Medusa 1.1.1 team sharing audit

17 December 2026 · codex/team-pool-1.1.1 · Windows

The volunteer handoff works end to end. A first-time teammate needs guidance, especially when the owner is offline. Resolve the queue and pause behavior before relying on shared budgets.

## How a teammate receives work

1. Use Team settings to set up a common synced folder. Exchange public keys through a trusted channel. The owner adds the member and sets a positive daily allocation. The member syncs.
2. Open Team workspace → Pool usage. Select Pool organization calls, enter a daily amount and choose Share organization calls. Wait for owner sync, then sync again. This affects organization assessments. The owner must allow borrowing. Eligible requests borrow automatically once the personal allocation is exhausted and while the team has budget. A visible team balance alone does not guarantee access.
3. To help with development work, enable volunteering and save the worker offer. The developer explicitly submits a Volunteer task in Team workspace. Ordinary local runs stay local. The scheduler selects an eligible worker. There is no direct named assignment in this flow.
4. Owner syncs, then teammate syncs. Scroll to the offer and accept. Repeat owner and teammate sync to unlock the draft. Start any local work explicitly. Send a written answer or review and export tracked uncommitted changes. The owner syncs and opens Teammate response.

## Observed in isolated tests

Two Electron profiles used separate stores, identities and Git roots with one temporary local shared folder. The test automated folder selection. The member lent one call and the owner saw one available. Saving a worker offer was disabled during the pending update. The developer submitted a volunteer task and received the exact answer from the second profile. No renderer errors were captured. Five manual sync clicks occurred from task submission through receipt. The count excludes onboarding and lending. Optional automatic sync was off.

| Priority | Reproduction and observation | User impact and recommended change |
| --- | --- | --- |
| High | Lend one, pause locally before owner acknowledgement, then sync owner. Owner still sees one pledged. Sync member then owner and it becomes zero. | A contribution can remain available after local pause. No spend was attempted in this case. Prioritize signed revocation and show when the owner confirms. |
| High | Exhaust one member's budget, approve a funded request then a newer unfunded one. Two owner syncs failed on budget and the funded request stayed Approved. | A single request can stall others. Identify blocked jobs and continue with eligible work. |
| High | Accept task was outside the viewport in the tested flow. Right after acceptance there were zero Open draft buttons. | Put assignments first and show exactly who needs to sync. Confirmation should surface the draft automatically. |
| Medium | Set volunteer limit to one. Release the first offer and submit a different volunteer task. Contribution count stayed at one and the new task stayed queued. | A declined offer consumes the day’s capacity. Distinguish reservations, attempts and completed work. |
| Medium | Saving an offer was disabled immediately after lending. | Explain the pending update beside the control and retain edits until acknowledged. |

The pause, budget and release cases used temporary Vitest reproductions with real workspace signing and simulated assessment responses where needed. The tests asserted the current problematic outcomes. They were removed after diagnosis.

## Additional code review findings to verify

- In src/team.ts and src/pool.ts, only the latest declining worker is skipped. Try two successive declines and check for repeated offers. Test a pause between local inference and result acknowledgement because an attempt is saved ahead of its answer.
- In src/team-ui.tsx, check keyboard navigation of route controls, task field labeling, status announcements and remote changes arriving while editing. In mobile/src/screens.rs, clarify which actions require desktop completion.
- Treat shared folder access as a privacy boundary. Signed files authenticate authors. Anyone with read access may see shared content. Warn before publishing objectives, context and patches.

## Scope

The wider Gemini Hydrogen XHigh review flagged three more cases for targeted testing. Resume a paused run after changing profiles and check which settings are used. Interrupt patch verification and check temporary Git worktree cleanup and retained diagnostics. Disconnect the phone event stream and restart the server on the same port. These are source-review risks, not observed failures.

All 11 stages of node verify.mjs passed, including 189 desktop tests across 26 files, team service checks, website tests, 156 phone tests, 12 mock contract checks and a phone release build. Existing borrowing coverage uses a fake assessment provider and checks personal allocation, one borrowed call and rejection beyond capacity.

The two-profile test used the development app on one PC. No physical phone, second PC, live cloud folder, paid provider, personal subscription transfer, live local model or screen reader was tested. No production settings were changed.

The packaged Windows smoke run against release/workspace-usage initially timed out at Settings. The command palette test allowed partial names, including Team settings. With exact matching for exact commands the full run passed, including 84 capture steps. The same selector change was retained in smoke.mjs. No application behavior was edited.
