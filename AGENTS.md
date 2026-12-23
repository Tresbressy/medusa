# Medusa team assignments

2026-12-23 · Android #3 · Codex updated [PR #50](https://github.com/Tresbressy/medusa/pull/50) against main. Fixed the recap TLS client and unused widget, regenerated notices, installed Electron for updater checks, pinned signing actions, required private main for release signing and enabled strict AAB verification. Android and host Clippy, workflow lint, 18 API contract checks and notices passed. Local public certificate matches the configured fingerprint. GitHub rejected the Android retry for billing before execution. Merge and production APK/AAB verification remain pending.

## Advik Rohella — Website

**Assigned 2026-12-15 · Website implemented and verified locally**

Build the website for Medusa as a whole, covering the desktop app and its mobile companion. Advik will provide the specific website tasks and requirements. Record each new assignment here with its scope and status.

The first assignment covers the Windows app and Android companion, with a feature catalog, local-network pairing guidance, interactive previews of both apps, and downloads for both platforms. See [the website work log](AdvikRohellaChanges.md) for the download staging paths and verification status.

The other two contributors own the desktop app and mobile app respectively. Coordinate with the relevant owner before changing either app.

## Website backend

**Assigned 2026-12-15 · Implemented and verified locally**

Build and maintain the website server, release metadata, and Windows and Android downloads in `website/`. Keep the desktop preview simulated and replaceable while the desktop team revises its UI. Keep website dependencies and startup independent of the native apps.

**2026-12-17 · CI dependency installation fixed** — The verification workflow now installs the separate website dependencies. See [the website work log](AdvikRohellaChanges.md) for verification.

## Website download accent · Complete

Use `#E3655B` sparingly on primary download buttons across the website. Keep mint for general navigation and the walkthrough.

## Sand color variant · Complete

Provide a second website preview at `/sand` with `#DBCFB0` used sparingly. Share the existing layout, content, app previews and downloads across both versions.

## Website motion and interaction review · Verified locally

Use Anime.js for the homepage, walkthrough and interactive previews. Preserve reduced-motion support and verify mobile navigation and desktop controls across both website themes.

## Header navigation and branding · Complete

Animate Overview, Features, Mobile and FAQ on desktop and mobile. Match the phone’s monochrome logo across the website.

## Interactive product showcase · Verified locally

Show how the mobile companion controls a desktop run, let visitors inspect simulated tasks and code changes, and provide verifiable download details. Keep demos local to the browser.

## Website source handoff · Verified locally

Share the website source, assets, lockfile and tests with the team through GitHub. Keep release binaries in local staging.

## Desktop migration branch · Active

Direct all future desktop work to the current `codex/team-pool-1.1.1` branch based on `pc-phone-ui`. Before making changes, check the app version in [package.json](package.json) (1.1.1) and read [HANDOFF.md](HANDOFF.md). Do not return to the `1.0.0` `main` branch by accident.

**2026-12-17 · Desktop integration verified locally** — The branch combines Team workspace and business budgets with the desktop attachments and plan previews from [GitHub](https://github.com/agnsha/medusa/commit/7170c7b). See [TASKS.md](TASKS.md) for checks and remaining verification.

**2026-12-22 · Android signing and Phone Remote** — Codex configured android-release, added secure network approval and pairing with both owners coordinated, and verified automated checks. See [remaining checks](AdvikRohellaChanges.md).

## Handoffs

Before editing, check [TASKS.md](TASKS.md) for ownership and active assignments. Read recent entries in [AdvikRohellaChanges.md](AdvikRohellaChanges.md) for relevant fixes and open issues. Respect other contributors' assigned files and uncommitted work.

After each website task, update its status here and add a dated entry at the top of [AdvikRohellaChanges.md](AdvikRohellaChanges.md). Identify the contributor or agent who did the work. Keep related code and notes together in the same commit or PR when committing. Preserve other contributors' entries.

Record the outcome, affected paths, and checks with results. For bugs, include reproduction steps, expected and observed behavior, confirmed cause if known, and the fix or workaround. Mark unresolved issues and give the next action. Link related tasks or PRs when available. Omit irrelevant fields, secrets, pairing codes, and private machine paths.
