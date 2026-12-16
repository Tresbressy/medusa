# Advik Rohella — Medusa work log

See [AGENTS.md](AGENTS.md) for Advik's website assignments. Entries appear newest first.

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
