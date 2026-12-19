# Medusa 1.1.1 repair prompt

Act as orchestrator. Use Antigravity Gemini Hydrogen XHigh with extra-high effort. Confirm the actual model and report unavailable agents. Work on codex/team-pool-1.1.1. Check package.json, AGENTS.md, TASKS.md, HANDOFF.md and the recent work log. Preserve all pending work. Coordinate with the desktop owner. Keep credentials, real subscriptions, live workspaces, real paid calls, publishing and installation out of this run.

Start by reproducing the cases in Medusa-pool-audit.md in disposable profiles. Have three agents work in separate areas. Review their proposed interfaces together before editing. Keep the existing signed protocol compatible or explicitly version changes and fail closed on incompatible peers.

## Agent 1 — sharing and consent

Own src/team.ts, src/pool.ts and related unit tests. Reproduce member lend 1, pause before acknowledgement, owner sync. Currently the owner sees 1 until member sync and a second owner sync. Give revocation priority over queued offers. Use signed, ordered, durable state. Ensure an older delayed offer cannot restore revoked capacity. Preserve unrelated actions and results. Check revocations before reserving a new call. Report local pause, awaiting delivery and confirmed pause separately. Never promise immediate remote revocation offline. Keep spent counts intact.

Test delayed, duplicate, expired, dropped and reversed messages, restarts, removed members, UTC rollover, exhausted caps, stale acknowledgements and exactly-once charging with a fake provider. Make retries idempotent. Verify an ineligible approved job cannot indefinitely block independent eligible work. Keep existing approval requirements.

Reproduce two approved jobs with the newest author out of budget and an older funded request. Mark blocked work clearly, process eligible jobs fairly and avoid retry storms. Separate reservations from completed volunteer work. Restore a slot on decline or expiry without bypassing compute attempt limits. Track prior declines per assignment and provide an explicit way to reconsider. Preserve a completed local answer securely until acknowledged or explicitly discarded. Test pause and restart between inference and delivery without invoking the model twice.

## Agent 2 — desktop teammate experience

Own src/team-ui.tsx and src/pool.css. At the top of Team workspace show actionable assignments, current project, last successful sync, who must sync next and a keyboard-accessible sync action. Bring the first actionable offer into the initial viewport. After acceptance show a persistent waiting state followed by Open draft when confirmed. Keep starting a run explicit. Explain how to return an answer or tracked patch. Distinguish voluntary routing from a direct assignment.

Keep Pool usage easy to find. Show personal allocation, shared availability, remaining borrowing permission and the exact reason a teammate cannot borrow. Explain how the owner grants permission. Separate organization assessments, volunteer work and local inference. Explain the pending update beside disabled controls and retain unsent edits. Offer optional automatic sync with clear scope. Preserve existing animations, reduced motion, focus order, accessible names and live status announcements. Warn about shared-folder readers before publishing.

Label the task input, support arrow keys for radio groups and announce status changes. Refresh clean fields after remote changes and flag conflicts for edited fields. Give mobile users a clear desktop handoff for unsupported actions.

## Agent 3 — independent verification

Own only integration tests and fixtures. Automate the audit's two-profile workflow using isolated identities, Git roots and a shared temporary directory. Add a third member with borrowing disabled. Use real signing and a fake assessment provider. Prove one eligible borrowed assessment, zero unauthorized charges and no duplicate execution after retries. Test offline recovery, pause during pending lend, rejection, volunteer release and reassignment, text delivery and tracked patch review. Assert visibility before Playwright scrolls. Check keyboard-only navigation, narrow windows, light and dark modes and reduced motion. Never run generated code or apply patches to a real project.

## Orchestrator acceptance

In a separate regression pass, test profile changes before Resume, interrupted patch verification and worktree cleanup, and phone event stream disconnects followed by a same-port restart. Confirm intended behavior before changing defaults. Preserve diagnostic logs without exposing secrets.

Integrate small reviewed diffs. Run node verify.mjs. Build a fresh Windows package from the edited checkout using the repository packaging instructions and run node smoke.mjs --packaged with MEDUSA_BUILD_DIR pointing to that output. Repeat the isolated handoff against this build. Verify app version and executable path. Keep the installed app untouched. Record pass counts, failures, skipped checks, before and after sync counts, screenshots without keys and remaining limitations. Report separately any physical-device, network or live-provider checks still needed. Do not mark a feature fixed based only on a passing simulation.
