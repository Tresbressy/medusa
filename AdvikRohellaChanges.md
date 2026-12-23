# Advik Rohella — Medusa work log

## 2026-12-23 · Medusa 1.2.2 launch preparation · Codex for Advik Rohella

Created [public downloads](https://github.com/Tresbressy/medusa-releases) with private source. Integrated current main into [#50](https://github.com/Tresbressy/medusa/pull/50) and [#51](https://github.com/Tresbressy/medusa/pull/51). Updated package metadata, src/update.ts, release workflows, docs, website/privacy.html and anonymous checks for the Windows feed and Medusa.apk. TypeScript, 7 website tests and 4 starter tests passed locally. Focused app tests passed 14 with 1 skipped. GitHub blocked new jobs for billing. No release exists yet. Restore Actions, verify both PRs and production signatures, then publish and verify anonymous downloads before completing #76.

## 2026-12-22 · Founder launch copy #75 · Advik Rohella and Codex

Advik supplied the founding story. Codex finalized the README opening and checked the team pooling claim against the documented sharing options. Personal subscriptions remain separate.

## 2026-12-22 · Free GitHub launch implementation #74–82 · Advik Rohella and Codex

Advik retired #73. Codex integrated the empty-cart sample, scripted Medusa replay and captions, README onboarding, first-run and feedback forms, public release checker and demo packaging. Antigravity Gemini Hydrogen XHigh drafted the regression test. Codex reviewed it, selected a stable test reporter and verified the changes.

- Run `node --test scripts/starter.test.mjs` for the unchanged starter, the working fix and a deliberate regression. Run `python scripts/build-public-demo.py` to create only the allowlisted demo assets and checksums. Internal notes, outreach drafts and account information are excluded.
- The Free GitHub launch workflow tests and packages the starter on relevant pull requests. A manual run verifies an existing stable release. Attaching the assets is opt-in and requires main, a matching tag and commit, anonymous access and the expected Windows assets. It creates no release and does not replace existing files.
- Node 22 and 24 starter checks, seven mocked release checks, TypeScript, YAML parsing, shell syntax, repeatable builds, checksums and extracted ZIP checks passed locally.
- **Public access blocked.** To reproduce, run `node scripts/check-public-release.mjs v1.2.1`. Both the source and configured updater returned anonymous HTTP 404. The source is private. The updater's public location needs confirmation. Decide distribution rights and which repositories should be public, verify installation and updates from a signed-out account, then approve the release. No new license, release, social post or external outreach was issued.

See [AGENTS.md](AGENTS.md) for Advik's website assignments. Entries appear newest first.

## 2026-12-22 · PR #50 updater checks · Codex

The updater job skipped its private download after the repository transfer and received HTTP 404 from the configured public feed. Updated .github/workflows/updates.yml to check the current repository's installer and checksum in Electron. PRs warn when the public repository returns 404. Manual and release runs still require the public feed. Restore the anonymous feed before distribution. Four updater tests, bundling and workflow parsing passed locally. See [PR #50](https://github.com/Tresbressy/medusa/pull/50) for live CI results.

## 2026-12-22 · Android signing #3 and Phone Remote · Codex

**Signing.** Configured the Tresbressy/medusa android-release environment for the main branch. Verified the upload alias and key passwords locally and confirmed four GitHub environment secret names and the certificate fingerprint variable. The release key remains outside Git. The local debug key stays separate. The Android workflow and .github/scripts/android-*.sh use disposable test signing on PRs and check the permanent certificate for manually requested release builds. The release summary includes the APK certificate digest and both artifact hashes. Shell syntax and workflow parsing passed. Main has no branch protection and release reviewers are not configured. The owner should review these permissions before release. After merge, run android-apk on main with release selected and verify the APK, Play bundle and upgrade path.

**Phone Remote.** On trusted Wi-Fi marked Public, enabling the previous remote could still leave the phone unable to connect. The old network policy excluded Public. Firewall and router behavior can also affect connectivity. Updated src/main.ts, src/phone-network.ts, src/remote*, mobile/src, mobile/android/MedusaActivity.java, manifests and dependencies. Approve one network per session, pair again using the secure QR and compare both screens before granting full controls. The app checks the network about every four seconds and rejects stale approval after 15 seconds. See the [security plan](docs/Phone-Remote-security-plan.md) and [API](mobile/API.md).

**Checks.** Local integrated workspace passed TypeScript, desktop build, 30 network tests including Rust to Node TLS, 178 mobile library tests and 16 legacy mock checks. Verified the debug APK signature and installed and launched the ARM64 build on a Galaxy M30s. The phone reached the temporary Electron listener on Public without firewall changes. The device test build omitted offline voice. Physical QR approval, authenticated device controls, network roaming and signed release upgrades remain unverified. The isolated review branch excludes unrelated diagnostics and website edits.

## 2026-12-17 · Website verification in CI

Codex fixed `.github/workflows/verify.yml` after [PR #9](https://github.com/agnsha/medusa/pull/9) failed its website tests on Windows and Linux. A clean checkout followed by the root install and `node verify.mjs` should run both website tests. It failed to resolve Express because the website has a separate lockfile. The workflow now installs it with `npm ci --prefix website --ignore-scripts` before verification. Both website tests passed in an isolated clean install. Website source stays unchanged.

## 2026-12-17 · Desktop integration verified locally

Codex combined the Team workspace and business budget work with [GitHub’s desktop attachments and plan previews](https://github.com/agnsha/medusa/commit/7170c7b) on `codex/team-pool-1.1.1`. The overlapping desktop files, smoke checks and verification script were reconciled. Website source remains unchanged.

Full verification passed with 228 desktop tests, 3 team service tests, 160 phone tests, 12 phone contract checks and 2 website tests. Both packaged desktop smoke suites passed, including attachments, plan previews and the two-profile team handoff. Live billing, physical Android and separate-PC sync remain unverified.

## 2026-12-17 · Business accounts and company budgets

Codex coordinated three Antigravity Gemini 4 Hydrogen XHigh workstreams for Advik, covering the budget engine, desktop UI and independent signed-workspace tests. Codex integrated the flows, added work email confirmation and reviewed the combined changes on `codex/team-pool-1.1.1`.

- Open Desktop → Team workspace → Business accounts in a connected project. The owner sets a company domain, monthly cap and fixed assessment and premium rates. Existing projects keep their prior daily call limits and behavior until the owner sets up a business budget.
- In src/team.ts and src/team-ui.tsx, the owner can generate a single-use invitation for an active member and send it privately to their work address. A signed reply from the selected key confirms the code within 30 minutes. The owner can also verify addresses independently. Email confirmation alone grants no spending rights. This flow has no mail sender or external SSO. The signed key authenticates the member.
- src/business.ts checks integer cents, domain membership, account limits, available contributions and protected balances. Members opt in each UTC month. The owner reserves before dispatch and keeps reservations on ambiguous failures. Rate changes invalidate queued approvals. Monthly provider totals remain after task archival. Use provider-side limits for real charges. Workspace readers can see addresses and budgets.
- src/business-ui.tsx and src/business.css add member allocation, reserve, sharing and usage controls. src/labels.ts names operations. src/main.ts waits briefly when a foreground action overlaps a background sync. The first packaged run exposed lost setup edits during sync. The corrected form retains failed input. The company total includes borrowed value exactly once through the donor's lent balance.
- Reproduction and handoff tests live in smoke-team.mjs, tests/business.test.ts, tests/business-email.test.ts and tests/business-workspace.test.ts. See README.md for setup. Use the same build on all PCs. Earlier owners do not enforce the monthly limits.
- Verification passed all 11 stages of node verify.mjs including 222 desktop tests, 160 phone tests and 12 mock phone checks. All 19 business tests passed again after final validation changes. Packaged smoke passed 84 capture steps. Two isolated Windows profiles completed the invitation, a $30 allocation, a signed $10 pledge, an assigned task and its reply. Test amounts used no paid API. Verified all 75 package files against the installed Windows app and release/team-ready/win-unpacked. No publish or Git push.
- Boundaries for the next developer include live provider billing reconciliation, provider-managed subscription credits, enterprise SSO, automatic email delivery and cross-machine verification. No provider passwords, subscription allowances or real funds were transferred.

## 2026-12-17 · Medusa desktop and phone handoff for Advik

Codex coordinated Antigravity Gemini 4 Hydrogen XHigh for Advik. Continue desktop work on `codex/team-pool-1.1.1` in the existing Medusa checkout. Confirm version 1.1.1, read HANDOFF.md and TASKS.md, and preserve local changes. This is a local build. No release was published.

### New implementation and checks

- In src/team.ts and src/pool.ts, a signed pause travels separately so a pending pledge cannot hold it up. New pledges reference the last pause acknowledgement to prevent delayed files from restoring sharing. A disconnected owner still needs to receive the pause. Use the updated version on all participating PCs.
- The owner skips blocked approvals and prioritizes eligible authors by usage and request age. Direct volunteer tasks name a public key and cannot fall back to another worker. Declined offers free reservations. Acceptance consumes volunteer capacity. The app retains local inference results across delivery failures and retries without repeating inference.
- In src/main.ts, opt-in sync watches shared-folder changes for the selected project and retains periodic fallback. Closing during an active merge or team operation is guarded. In src/team-ui.tsx and src/pool.css, Assigned to me appears first, with status, sharing guidance, section shortcuts, keyboard controls and an Assign to selector under Volunteer.
- In src/remote.ts, src/main.ts, mobile/API.md and mobile/src, paired phones can release work and send confirmed text answers with project, revision and permission checks. A scrollable answer editor keeps validation and submission reachable. New sharing permissions still require desktop setup.
- Regression coverage lives in tests/team-repair.test.ts, tests/pool-team.test.ts, tests/pool.test.ts, tests/remote.test.ts, mobile/src/tests.rs and smoke-team.mjs. The final package is release/team-ready/win-unpacked/Medusa.exe. Its isolated two-profile smoke passed lending, direct assignment, above-fold acceptance and delivery with no manual sync after setup. The broader packaged smoke passed 84 capture steps on the final build. All 11 stages of node verify.mjs passed including the phone release build. The final change addressed delivery of saved compute results during pause recovery.
- Verified 203 desktop tests, 160 phone tests and 12 simulated phone contract checks. No live paid assessments, real Ollama inference, physical Android phone or second computer were tested. Next, use an authorized low-budget provider account and two networked PCs with a private synced folder. Disconnect one during pause and verify the acknowledgement and ledger on reconnect. Pair a real Android phone and check release, reply, offline recovery and keyboard behavior.

### Previous changes now in this checkout

- Moved the 1.0 prototype onto the updated pc-phone-ui base at 632ed35. Preserved the website and contributor notes in 2769c30. The original desktop prototype is historical.
- 27262a2 integrated signed shared-folder requests, SQLite state, organization call lending and borrowing, daily limits, manager approvals, activity history and pause controls. The owner processes the queue. Personal subscription allowances stay with their owners. Costs are separate from call counts.
- Added explicit routing and automatic selection of local Ollama, volunteer help or an organization assessment requiring approval. Added batches of up to eight tasks, availability windows, expiring offers, signed replies and tracked Git patches up to 48 KiB. Patch review uses an isolated worktree and requires approval to merge. Added phone monitoring, acceptance, pause and approval with project and revision checks.
- 0c0ff36 added a dedicated desktop destination with native transitions, reduced motion, command palette, notifications and Back support. Follow-up changes renamed Team Pool to Team workspace and moved administration into Team settings. Pool usage opens organization calls, volunteering and local compute. Opening it alone shares nothing.
- Related files include src/navigation.ts, src/pages.tsx, src/ui.tsx, src/labels.ts, src/main.ts, src/team-ui.tsx, src/pool.css, src/team.ts, src/pool.ts, src/pool-worker.ts, src/remote.ts, mobile/src, README.md, smoke.mjs and tests. Earlier records remain in [the development log](docs/Medusa-1.1.1-work-log-2026-12-17.txt).

### Audit and reproduction

Two isolated desktop profiles exchanged a volunteer reply but needed five sync clicks after submission. Accept was below the fold. Lending one call then immediately pausing left the owner seeing one on first sync. An exhausted approved job stopped a funded job. Releasing a volunteer offer used the only slot. Direct assignments were unavailable. See [audit](docs/Medusa-pool-audit.md) and [repair brief](docs/Medusa-pool-repair-prompt.md). The audit passed 189 desktop and 156 phone tests, 12 mock API checks and 84 packaged capture steps after fixing ambiguous Settings selection in smoke.mjs.

## 2026-12-16 · Website source handoff

Codex compared the checkout with GitHub main. All existing tracked files matched. Prepared 25 files under [website](website/) and both handoff documents. Both server tests passed. From `website/`, run `npm ci` then `npm start` with Node.js 22.23 or later. Downloads remain unavailable until the local installers are staged.

## 2026-12-15 · Interactive product showcase

Astra coordinated five Antigravity Gemini 4 Hydrogen High agents. Added animated orbital ribbons, expandable phone checklists, a desktop diff viewer and a [synchronized remote demo](website/remote.js). The [download section](website/downloads.js) reads release sizes and checksums from the API and marks missing builds unavailable.

Reviewed desktop and phone screenshots, moved the preview caption away from the phone and adjusted release spacing. Chromium verified the simulated run through 100%, pause, resume, reset, file selection, simulated approval, checksum copying and missing Windows builds. Checked responsive widths from 320 to 1440 px and both server tests passed. The remote demo uses sample data.

## 2026-12-15 · Header motion and monochrome logo

Astra coordinated five Antigravity Gemini 4 Hydrogen High agents. Updated [motion.js](website/motion.js), [site.css](website/site.css) and [medusa.svg](website/assets/medusa.svg) for staggered entrances, hover and keyboard underlines, and a white mark on a dark tile. Adjusted Overview’s scroll offset to include the header.

Chromium verified all four destinations on desktop and mobile, keyboard focus, rapid menu reopening and reduced-motion navigation.

## 2026-12-15 · Website motion and interaction review

**Authors** — Astra 6.3 and Antigravity Gemini 4 Hydrogen Medium for Advik.

- Added locally served Anime.js, staggered hero and scroll entrances, walkthrough transitions and animated phone and desktop previews. See [motion.js](website/motion.js), [site.js](website/site.js), [desktop.js](website/desktop.js) and [phone.js](website/phone.js).
- Fixed mobile menus staying open after Escape or an outside click. Improved desktop preview navigation on narrow screens. Removed pre-hiding of lower sections so content stays readable if animation observers stop.
- Both server tests passed. Chromium checked both themes, walkthrough, phone navigation, desktop checklist and progress, menu dismissal and reduced-motion layouts from 320 to 1440 px. Physical-device testing remains open.

## 2026-12-15 · Sand color variant · Verified locally

Codex added the `/sand` preview in [server.mjs](website/server.mjs). The variant uses `#DBCFB0` on primary download buttons, the hero highlight and feature icons through [site.css](website/site.css).

Both backend integration tests passed. Chromium verified both color variants, page widths at 320, 390 and 1366 px, app demo rendering, the walkthrough and successful HEAD responses for both downloads.

## 2026-12-15 · Download button accent · Verified locally

Codex applied `#E3655B` to the header download link, both primary Windows buttons and the Android section button in [site.css](website/site.css). Confirmed all four colors, the lighter coral hover state and the mint walkthrough button in Chromium at 390 and 1366 px.

## 2026-12-15 · Website backend · Verified locally

**Authors** — Astra and Sol agents for Advik Rohella

- Added a standalone [Express server](website/server.mjs) and [release metadata](website/releases.mjs). The site serves the existing simulated previews independently of both native apps. The desktop team can replace its build without changing the preview.
- From the repository root, run `npm --prefix website ci`, then `npm --prefix website start`. Defaults are `127.0.0.1:4173`. Override with `HOST` and `PORT`. Use the Node server for deployment so only public files are served.
- Check `GET /api/health` for server status and `GET /api/releases` for platform, availability, URL, bytes and SHA-256. The two download URLs support HEAD and byte ranges. Missing or empty builds return 404.
- To update a release, copy the complete build to a temporary name beside the destination below, then rename it over the destination. The next request detects the replacement. Keep the binaries outside Git.
- Fixed an empty-file mismatch between metadata and downloads. The attachment test now accepts both quoted and unquoted filenames. Both [HTTP integration tests](website/server.test.mjs) passed with `npm --prefix website test`.
- Verified both real download hashes in Chromium, checked the walkthrough and previews on desktop and phone widths, and confirmed both live API responses. Public deployment remains pending.

## 2026-12-15 · Windows and Android website · Verified locally

**Authors** — Codex for Advik Rohella, with Astra coordinating and Sol agents contributing · **Download base** — `d83d811`

- Built [the Medusa website](website/index.html), including a feature catalog, local-network phone pairing guidance, and interactive [desktop](website/desktop.js) and [Android](website/phone.js) demos.
- Place the locally packaged Windows installer at `website/downloads/Medusa-Setup.exe` and the matching Android CI APK at `website/downloads/Medusa.apk`.
- Checked Chromium at 320, 390, 768, 1024, and 1440 px with no horizontal page overflow. Tested the walkthrough, phone tabs, run detail and back navigation, and pause and resume at 390 and 1366 px.
- Downloaded both files in Chromium and matched their SHA-256 hashes to the staged binaries. Desktop JavaScript syntax and packaged Windows smoke checks passed.
- Android installation and production deployment remain unverified.

## 2026-12-15 · Website handoff · Setup complete

**Author** — Codex for Advik Rohella

- Recorded website ownership and the desktop and mobile team boundaries in [AGENTS.md](AGENTS.md).
- Established this log for completed work, affected files, bugs, fixes, checks, and outstanding issues.

## 2026-12-15 · Windows setup and repository selection · Verified locally

**Author** — Codex for Advik Rohella · **Base** — `d83d811`

- Cloned `agnsha/medusa` with full Git history, installed dependencies, built the Rust team helper, and launched the Electron desktop app.
- Built and launched the [mobile preview](mobile/README.md) on Windows with sample runs. Verified the Home screen.
- **Reported issue** — Selecting a repository appeared to do nothing. The Windows folder picker opened in Downloads, which showed no matching folders. The initial delay was not diagnosed.
- **Working steps** — Click **Select repository**, enter the local checkout path in **Folder**, press Enter, then click **Select Folder**. The composer showed Medusa and retained the draft. No source change was needed.
- **Run prerequisite** — An untracked log file made the checkout dirty. [src/engine.ts](src/engine.ts) checks for a clean Git workspace before starting a run. Include the log with the work it documents.
- **Checks** — `npm test` passed 124 Vitest tests and 3 Rust tests. `node smoke.mjs` passed desktop navigation, tray, and team workspace checks.
- **Untested** — Live agent execution and pairing on an Android device.
