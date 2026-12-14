# Medusa upgrade — 2026-12-14

Orchestrators: Claude (Smite) + Astra (plan). Every builder follows ponytail: smallest complete change, own files only.

| ID | Task | Owner | Files | Status |
|---|---|---|---|---|
| A | Engine + routing bug fixes (Astra B01, B03, B05, B06, B07, B09, B10, B14, B15; B02/B08 if small) | Opus | src/engine.ts, src/work.ts, src/providers.ts, src/types.ts, src/store.ts, tests/engine*.ts, tests/regressions-engine.test.ts, tests/plan.test.ts, tests/providers.test.ts, tests/verify.test.ts, +tests/work.test.ts | done |
| B | Team recovery of stranded Processing jobs (B13) | Sonnet | src/team.ts, tests/team.test.ts, tests/regressions-team.test.ts | done |
| C | Duet-style redesign: tokens, centered layout, calm motion; UI bugs B11, B12, B16 (renderer side) | Opus | src/ui.tsx, src/team-ui.tsx, src/ui.css, src/motion.ts, tests/motion.test.ts, tests/ui-state.test.ts, smoke.mjs | done |
| D | Feed, Ctrl+K palette, History page modules | Sonnet | +src/feed.tsx, +src/palette.tsx, +src/history.tsx, +src/modules.css, +tests/modules.test.ts | done |
| E | LAN remote API, toasts, phone settings panel, preload cleanup | Claude | src/main.ts, src/remote.ts, src/preload.ts, +src/remote-settings.tsx, tests/remote.test.ts, mobile/API.md | done |
| F | Rust Android remote (egui) | Opus | mobile/** except API.md | done |
| G | Mount D + E modules in ui.tsx, full test, smoke, package | Claude | after C, D | done |

Skipped from Astra's plan (ponytail): per-call cost ledger in SQLite (History uses task attempts as the call count), QR code dependency, API route rename (phone already built on mobile/API.md).

## Result
- Tests: see final run. Astra review of backend: 5 findings, all fixed (repo switch race, pin cross-repo, stale probe, UTF-8 body, SSE backpressure).
- B02 and B08 fixed (49/49 tests). APK built: release/next/medusa-remote.apk (SDK on D:\Android\Sdk, key D:\Android\medusa-release.jks); not yet run on a phone.
