# Review defaults and phone alerts (2026-12-17)

Codex restored the review default in `src/team-ui.tsx` for [PR #9](https://github.com/agnsha/medusa/pull/9). Org API requires owner or manager approval. Auto remains optional and the form returns to review after a successful submission. The phone uses amber warnings, red errors and destructive controls, and a dark red connection-lost banner in `mobile/src/theme.rs` and `mobile/src/widgets.rs`.

TypeScript, desktop build, 55 targeted desktop tests, the Team workspace flow in `smoke.mjs`, mobile Clippy and 160 mobile tests passed. Physical phone checks remain open.

# Desktop integration (2026-12-17)

Codex integrated [GitHub’s desktop update](https://github.com/agnsha/medusa/commit/7170c7b) into `codex/team-pool-1.1.1`. Team workspace, business budgets, syncing and phone controls remain alongside file attachments and plan previews. The app version remains 1.1.1.

The integration covers `src/`, desktop smoke and verification scripts, tests and handoff notes. The full verification passed with 228 desktop tests, 3 team service tests, 160 phone tests, 12 phone contract checks and 2 website tests. Both packaged desktop smoke suites passed. Live billing, physical Android and separate-PC sync remain unverified.

The first CI run exposed a missing website dependency install. `.github/workflows/verify.yml` now installs the website lockfile. Both website tests passed after a clean isolated install. See [PR #9](https://github.com/agnsha/medusa/pull/9).

---

# Pool usage control (2026-12-16)

Codex added a Pool usage button in src/team-ui.tsx and updated smoke.mjs. Verified all three choices in the packaged demo and 45 targeted tests. No live usage was shared.

# Team workspace naming (2026-12-16)

Codex renamed the shared task dashboard to Team workspace and moved administration to Team settings. Updated desktop navigation, notifications, the mobile heading, tests and README. The packaged app passed launch, navigation and Back checks. All 52 targeted desktop tests and 156 mobile tests passed.

---

# Dedicated Team Pool (2026-12-16)

Codex coordinated Antigravity Gemini 4 Hydrogen XHigh for Medusa 1.1.1. Desktop now has its own Team Pool row and native page transitions. Team workspace remains admin.

Changes cover `src/navigation.ts`, `src/pages.tsx`, `src/ui.tsx`, `src/main.ts`, `src/team-ui.tsx`, `src/pool.css`, `tests/navigation.test.ts` and `smoke.mjs`.

Verification is complete. 189 desktop tests including 11 pool tests, 3 Rust service tests, 156 phone tests, 12 mock contract checks, 2 website tests, lint, build and full desktop smoke passed. Packaged 1.1.1 launch to Team Pool and shortcut/back were checked. No live billing, Ollama or physical phone tests were run.

---

# Team Pool (2026-12-16)

Codex coordinated desktop, scheduler, Git worker and mobile changes. Antigravity Gemini 4 Hydrogen XHigh contributed the dashboard. Implemented opt-in organization call lending, local inference, signed offers, volunteer tasks, patch review, approvals and mobile controls. See [Team workspace](README.md#team-workspace).

Migrated in place onto `origin/pc-phone-ui` (`632ed35`, Medusa 1.1.1) with the local `main` website (`website/`) preserved (Codex orchestration and Antigravity Gemini 4 Hydrogen High conflict resolution). Post-migration verification passed locally for Medusa 1.1.1: 189 desktop tests, 3 Rust team tests, 156 mobile tests, 12 mobile mock contract checks, 2 website tests, strict types, and packaged Team Pool UI checks (lending, batch routing, volunteer return and pause). Live provider billing and physical phone checks were not run.

Pre-migration verification (before migrating onto `pc-phone-ui`): verified locally with 136 desktop tests, 3 Rust team tests, 2 website tests, 138 mobile tests and Electron smoke. Git isolation and explicit merge used temporary repositories. Organization calls and Ollama responses were simulated. Live provider billing, a physical phone and synchronization between separate PCs remain unverified.

---

Older completed work (2026-12-14 to 2026-12-15) is archived verbatim in [docs/TASKS_ARCHIVE.md](docs/TASKS_ARCHIVE.md).
