# Android signing #3 and Phone Remote (2026-12-22)

Codex configured main-only Android release secrets and tested secure pairing in automation. The Galaxy reached the test listener on Public. Physical pairing and a signed main release remain pending. See [the work log](AdvikRohellaChanges.md).

# Pool capacity verification (2026-12-19)

Codex reproduced a phone snapshot showing one free volunteer after a task occupied their only slot. Desktop also overstated open slots when pending offers consumed the daily allowance. The scheduler, desktop workspace and phone snapshot now use `src/pool-capacity.ts` to count occupied slots and pending reservations. Accepted jobs occupy a slot and already count toward daily usage.

Regression checks in `tests/pool-team.test.ts` cover assignment, acceptance, completion and shared volunteer/compute limits. All 228 desktop tests, 3 team service tests, both packaged Windows smoke suites and a local sweep of 1,860 scheduling and repeat-sync scenarios passed. The handoff used two local profiles. Separate PCs, physical Android and live billing remain unverified.

# Free launch integration #74–82 (2026-12-22)

Advik Rohella owns launch. Codex verified the demo kit locally. Resolve signed-out GitHub access before promotion. See [the work log](AdvikRohellaChanges.md).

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

## Historical assignments and verification notes

The following entries record work from December 14–15. Current assignments and later updates appear above.

# Phone UI on the PC, black, white and green (2026-12-15)

Design: `docs/superpowers/specs/2026-12-15-pc-phone-ui-design.md`. Plan: `docs/superpowers/plans/2026-12-15-pc-phone-ui.md`.
One owner per file; the exact file lists are in section 4 of the plan.

| Piece | Owner | Status |
|---|---|---|
| 0 Split `src/ui.tsx`, behaviour unchanged | Opus | done, verified |
| A App and shell | Opus | done, reviewed |
| B Pages and selectors | Sonnet | done, reviewed |
| C Run view and checklist | Opus | done, reviewed |
| D Run motion | Sol | done, reviewed |
| E Shared colours, mark, DESIGN.md | Sonnet | done, reviewed |
| F Smoke, fixtures, screenshots | Sonnet | done, smoke passes, 42 captures |
| G Phone recolour | Sol | done, 137 tests pass |
| Review, full verification, installer, APK | Claude, Astra reviews | Astra review done, 8 findings fixed; `verify.mjs` and packaged smoke pass; installer and APK in `release/phone-ui`; not run on a real phone |

---

# Launch motion + QR pairing (2026-12-15)

Astra plan (gpt-6.3-astra, high, read-only). Desktop and phone halves built by Opus. Status: done, merged in PR 3 (62/62 vitest, 10/10 cargo, packaged smoke). Not yet run on a real phone.

YouTube references: word-by-word headline reveal, self-typing composer placeholder, oversized kinetic text, 3D-tilted UI cards over soft glow, glowing arcs and a pill that morphs into a phone, device mockup floating in.

### A. Desktop — launch motion and QR pairing

Keep the Duet palette, typography and current layouts. Make the first second cinematic, then keep everyday interactions fast.

| File | Change |
|---|---|
| `src/motion.ts` | Keep `useMotion`, `enter`, `leave`, `shake`, `useChange`. Add `stagger()` and `tiltIn()` helpers using GSAP. Preserve the existing `gsap.matchMedia()` cleanup and reduced-motion gate. |
| `src/ui.tsx` | Add the launch sequence, headline reveal, typing placeholder, navigation indicator, page transitions and staggered cards. |
| `src/ui.css` | Add static radial glows, perspective containers, clipped text tracks, caret and navigation indicator. Use existing theme variables. |
| `src/feed.tsx`, `src/modules.css` | Stagger newly mounted `.feed-worker` cards. Leave the streaming log and elapsed-time updates alone. |
| `src/history.tsx` | Animate summary numbers and stagger `.history-card` entrances. Keep `summarize()` unchanged. |
| `src/remote.ts` | Own the ephemeral pairing challenge, validation, HTML landing page and token exchange. |
| `src/main.ts`, `src/preload.ts` | Add pairing IPC and renderer notifications. Preserve existing token storage and server lifecycle. |
| `src/remote-settings.tsx`, `src/remote.css` | Animated QR, manual code, countdown, regeneration and success state. |
| `package.json` | Add `qrcode` and `@types/qrcode` as devDependencies. No QR encoder was evident in the existing lockfile. The renderer is bundled by `build.mjs`. |

**Motion choreography**

| Surface | Effect | Timing |
|---|---|---|
| First main-window render | Existing `medusa.svg` floats forward over a restrained terracotta glow. Oversized serif **Medusa** rises through a clipped mask, then the actual workspace settles into place. Skip `#tray`. | 650–850 ms, once |
| Empty Tasks home | Split “What can I help with?” into inline word spans. Reveal each from muted to full ink using opacity and 6 px upward travel. Preserve exact heading text and spaces. | 300 ms, 55 ms stagger |
| Composer | Type “Ask Medusa” or “Draft your next task” with a blinking caret. Use an `aria-hidden`, pointer-transparent overlay that disappears immediately on focus or input. Keep the real textarea, `Objective` label and accessible placeholder. | 45 ms/character, once |
| Recent runs, Agents, Feed | Stagger `.recent` buttons, `.worker` and `.feed-worker` cards. Give larger cards a subtle perspective entrance from `rotationX: 6`, `rotationY: -3`, `y: 14`, `scale: .98`. | 300–400 ms, 35 ms stagger |
| Navigation | Slide the selected background between sidebar buttons with a slight overshoot. Fade and translate page content 10 px on `[page, focus]` changes. | 180–240 ms |
| History | Tilt in the four summary cards. Roll completed runs, calls and percentages using clipped, tabular digit strips. Keep formatted duration and unavailable values static. | 500–650 ms |
| Phone settings | A glowing pill expands visually into the QR frame. Crossfade/flip to a green check and **Paired** after successful exchange. | 350–450 ms |

**Implementation constraints**

- Mount launch motion after `s` exists. Put new hooks before `App()`’s early returns or inside mounted child components.
- Scope animations to refs. Trigger by navigation or stable item IDs, never the entire incoming engine state. Cap stagger at eight items.
- Animate only transforms and opacity. Prepaint glows, reveal text through masks, reserve ticker dimensions and avoid per-frame React state updates.
- Reduced motion renders the final state immediately, including the complete placeholder and numbers. No blocking splash, looping headline or permanent mouse-following tilt.

**Desktop pairing wiring**

- `Remote` gains `issuePair()`, `consumePair(code)` and an in-memory challenge containing code, expiry and failed-attempt count. Generate six characters with `crypto.randomInt()`. Clear on `stop()`, token reset, replacement or success.
- In `Remote.start()`, handle only the two public routes in B before `authorized()`. Preserve existing authenticated routes.
- `main.ts` adds `case 'remotePair'` for issuing/regenerating a challenge while enabled. Pass a challenge-change callback into `Remote` and push `remote-pair` events to the main window. Include a challenge ID to discard stale updates.
- Add `remote-pair` to `preload.ts`’s listener allowlist. Subscribe and unsubscribe in `RemoteSettings`.
- Render with `QRCode.toCanvas()` using a white quiet zone and dark modules. This works with the existing `src/index.html` CSP. Offer an address selector when `addresses()` returns multiple interfaces.
- Show the host, manual code and expiry beside the QR. Keep existing token controls as an advanced fallback. Expired or exhausted challenges require **New code**.

### B. Pairing contract — `mobile/API.md`

Add the following section **after the existing Snapshot example**. `mobile/src/api.rs` currently parses the first fenced JSON example in its test.

Amend the opening authentication paragraph to exempt exactly these two routes.

### Pairing challenge

- Desktop-generated, six uppercase characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
- One active challenge per server, valid for 300 seconds.
- Single use. Five incorrect well-formed guesses invalidate it globally.
- Regeneration invalidates the previous challenge immediately.
- No public endpoint issues challenges.

### `GET /pair?code=K7MW3P`

Public browser landing page. QR contents:

```text
http://192.168.1.20:47821/pair?code=K7MW3P
```

Return `200 text/html; charset=utf-8` with the submitted code, desktop address, manual instructions and an **Open Medusa** button targeting:

```text
intent://pair?host=192.168.1.20:47821&code=K7MW3P#Intent;scheme=medusa;package=dev.medusa.remote;end
```

Use a real user-tapped link because [Chrome can block automatic intent redirects](https://developer.chrome.com/docs/android/intents).

- Derive the address from the accepted socket’s local IPv4 address and listening port. Never interpolate arbitrary `Host` headers.
- Validate syntax before rendering. Missing/malformed code returns `400`.
- GET neither checks challenge validity nor consumes attempts. This prevents browser previews from redeeming codes and avoids a guessing oracle.
- Set `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and a restrictive CSP. No external assets, token, analytics or request URL logging.

### `POST /api/pair`

Public, `Content-Type: application/json`, maximum 1 KiB body.

```json
{"code":"K7MW3P"}
```

| HTTP | JSON response | Meaning |
|---|---|---|
| 200 | `{"token":"<existing desktop bearer token>"}` | Challenge consumed |
| 400 | `{"error":"invalid_request"}` | Malformed JSON or invalid code format |
| 401 | `{"error":"invalid_code"}` | Incorrect guess, attempts remaining |
| 410 | `{"error":"code_expired"}` | Expired, consumed, invalidated or absent challenge |
| 413 | `{"error":"body_too_large"}` | Body exceeds limit |
| 415 | `{"error":"unsupported_media_type"}` | Expected JSON |
| 429 | `{"error":"too_many_attempts"}` | Fifth incorrect guess, challenge invalidated |

Responses use `Cache-Control: no-store`. Subsequent attempts after a `429` return `410` until regeneration.

Validate the fixed-length ASCII format, then use [Node’s `timingSafeEqual`](https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b) on equal-length buffers. Check expiry, compare, increment attempts or consume synchronously before sending the response. Concurrent successful exchanges must be impossible.

After success, the phone uses the existing bearer-authenticated SSE and action endpoints.

**Security boundary:** retain the trusted-Wi-Fi warning. The one-time code limits reuse, but [plain HTTP permits interception](https://developer.android.com/privacy-and-security/risks/cleartext-communications) of the returned bearer token. Pairing does not provide transport encryption or individual device revocation.

### C. Phone — animated egui experience

### Animation system

| File | Change |
|---|---|
| `mobile/src/motion.rs` | Small shared easing, spring, stagger and ambient-paint helpers. |
| `mobile/src/lib.rs` | Integrate motion into existing `App`, navigation, pairing, controls and loading states. |
| `mobile/src/api.rs` | Add asynchronous `spawn_pair()` and typed pairing responses/errors. |
| `mobile/src/android.rs` | Android-only JNI intent bridge and delivery into egui. |
| `mobile/android/MedusaActivity.java` | Minimal `NativeActivity` subclass receiving cold and warm deep links. |
| `mobile/Cargo.toml`, `mobile/Cargo.lock` | Android-only direct `jni` dependency and manifest metadata. |
| `mobile/android/build.ps1` | Compile/package the small Java activity into the APK. |
| `mobile/mock_server.mjs`, `mobile/API.md`, `mobile/README.md` | Mock pairing, contract, build and test instructions. |

Use `ctx.input(|i| i.time)` for animation time. Existing `tab_bar()` and `drawer_ui()` already animate, so extend them.

- Use `animate_value_with_time` for ordinary transitions and a small damped spring for interruptible pill/drawer movement. Clamp frame deltas after resume.
- Store a navigation start time keyed by `(tab, page, run ID)`. Calculate stagger delays from that time.
- Request continuous repaint only during active transitions, loading or interaction. Use approximately 10–12 fps for visible ambient decoration and retain existing timer/SSE wakeups otherwise.
- Respect Android’s disabled animations setting through JNI. Snap to final states and suppress ambient movement when disabled.
- Use stable widget IDs, fixed layout rectangles and painter offsets. Keep touch targets at the existing 44-point minimum.

### Creative direction

| Existing function | Treatment |
|---|---|
| `App::new`, `App::ui` | Draw the Medusa mark progressively along a short vector path. Two soft orbs drift behind thin rotating arcs. Logo resolves into the actual screen within 800 ms. Start networking immediately. |
| `pair()` | Center a glowing pill that expands into a phone outline. Draw a scan line inside it, then reveal “Pair your phone” word by word. Explain scanning the desktop QR with the system camera. |
| `pair()` exchange | Morph the primary button into **Pairing…** with orbiting dots. On success, draw a checkmark in green and transition into Home. On error, shake the code field gently and show recovery text. |
| `greeting()` | Type the existing time-dependent greeting once with a short caret blink. Reserve the final text bounds. |
| `App::ui` content panel | Directional horizontal page slides with opacity. Keep top bar, composer and keyboard insets stable. |
| `tab_bar()` | Replace the existing linear pill interpolation with a spring that follows the selected tab and settles after a small overshoot. |
| `drawer_ui()` | Spring the drawer in and out with a synchronized dimming scrim. |
| `run_row()`, `run_card()`, `agents()`, `more_page()` | Stagger visible rows upward by 8–12 points, 35 ms apart. Avoid replay on SSE updates. |
| `press()`, `pill()`, `round_button()`, `tile()` | Tween the current instantaneous shrink to 0.96 scale and spring back on release. |
| `top_bar()`, `chip()`, `progress()` | Pulse live/running dots, ease progress changes and keep completed states still. |
| `waiting()` | Replace the spinner with three rounded skeleton cards and a moving low-contrast highlight. Stop shimmer as soon as data or an error arrives. |

Paint orbs using small radial gradient meshes and arcs with sampled polylines. Concentrate the effect on splash, pairing and empty Home. Keep busy run screens readable.

### Pairing state and networking

In `lib.rs`, separate pending credentials from `Saved`:

```rust
enum PairState {
    Idle,
    Pairing,
    Success(f64),
    Error(String),
}
```

- Default to host, port and six-character code. Retain manual token connection under an advanced option.
- `api::spawn_pair()` follows `spawn_action()`’s short-lived thread, timeout and repaint pattern. Use a separate result receiver because `App::link` does not exist before connection.
- Send no bearer header during exchange. Disable redirects. Map B’s errors to actionable messages.
- On success, commit the validated host, port and returned token together, clear the code and call existing `connect()`.
- Keep previous credentials and connection intact on failure. Require confirmation before replacing an existing paired desktop. Never persist pending codes or send an existing token to an incoming link’s host.

### Android deep links, including warm launches

Use the existing package `dev.medusa.remote`.

```toml
[package.metadata.android.application]
has_code = true
# retain existing label and cleartext settings

[package.metadata.android.application.activity]
name = "dev.medusa.remote.MedusaActivity"
orientation = "portrait"
launch_mode = "singleTask"
exported = true

[[package.metadata.android.application.activity.intent_filter]]
actions = ["android.intent.action.VIEW"]
categories = ["android.intent.category.DEFAULT", "android.intent.category.BROWSABLE"]
data = [{ scheme = "medusa", host = "pair" }]
```

The installed `cargo-apk 0.10.0` and `ndk-build 0.10.0` sources support these metadata fields and preserve the default launcher filter.

**Warm-intent handling requires a small Java bridge.** Android’s [`singleTask`](https://developer.android.com/guide/components/activities/tasks-and-back-stack) delivers subsequent links through `onNewIntent()`. [`getIntent()` retains the original intent](https://developer.android.com/reference/android/app/Activity#getIntent()) until explicitly updated.

```java
@Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    deliver(intent);
}
```

- Extend `android.app.NativeActivity`. Deliver initial `getIntent()` from `onCreate()` and later intents from `onNewIntent()`.
- Forward `getDataString()` through a JNI callback into a single pending-link slot. Wake the registered egui context when available. Drain the slot once from `App::ui`, including links received before egui initializes.
- Accept only `medusa://pair`, one literal LAN IPv4 address and valid port, and a correctly formatted code. Reject duplicate parameters, arbitrary URLs, credentials and fragments. Reuse that validation for manual pairing.
- The existing lockfile already contains `jni 0.22.4`. Add it directly under Android dependencies.
- `cargo-apk` alone does not compile the custom Java class. Have `build.ps1` run the existing native build, compile Java against `android.jar`, run `d8`, add `classes.dex` to the unaligned APK, then [zipalign before signing](https://developer.android.com/tools/zipalign). Preserve the existing signing configuration.

**Assumption to verify first:** the custom activity, JNI callback registration and APK assembly work together on the installed Android toolchain. Prove cold and warm delivery before polishing onboarding.

### D. Exactly two independent halves

| Half | Owned files | Independent work |
|---|---|---|
| **Desktop** | `src/motion.ts`, `src/ui.tsx`, `src/ui.css`, `src/feed.tsx`, `src/history.tsx`, `src/modules.css`, `src/remote.ts`, `src/main.ts`, `src/preload.ts`, `src/remote-settings.tsx`, `src/remote.css`, `tests/remote.test.ts`, `tests/motion.test.ts`, `package.json` | All Electron motion, QR generation, public pairing endpoints, IPC and pairing tests. Develop against HTTP test clients. |
| **Phone** | `mobile/**`, specifically the files in C plus `mobile/src/devshot.rs` if earlier screenshot captures are needed | All egui motion, onboarding, pairing client, Android bridge, APK packaging, mock server, documentation and tests. Develop against the mock. |

**Only shared dependency:** freeze contract B first. Phone owns `mobile/API.md`. Both halves implement against it independently and integrate at the final smoke test.

Two repository bookkeeping details:

- The existing `TASKS.md` contains completed previous assignments. These are proposed new assignments.
- The requested desktop ownership excludes `package-lock.json`. Include that generated file in Desktop ownership when installing `qrcode`, otherwise the committed npm dependency graph will be inconsistent.

### E. Verification

### Desktop

Extend `tests/remote.test.ts`, reusing its existing `Remote.start(0)` HTTP harness.

- Valid exchange returns the existing token exactly once. Two concurrent exchanges yield one success.
- Fake the clock at 299,999 ms and 300,000 ms to verify expiry.
- Four incorrect guesses still permit a correct exchange. Fifth incorrect guess returns `429`, subsequent attempts `410`.
- Regeneration, server stop and token rotation invalidate outstanding codes.
- Verify malformed, oversized and wrong-content-type requests.
- Verify the comparator calls `timingSafeEqual` with equal-length buffers for matching and incorrect valid codes. Avoid unreliable timing benchmarks.
- GET never returns the token or reveals whether a submitted code matches. Existing authenticated endpoints still reject missing credentials.
- Verify success IPC fires once and stale challenges cannot flip the current QR panel.

Extend `tests/motion.test.ts` for reduced-motion final states and cleanup.

```powershell
npx vitest run tests/remote.test.ts tests/motion.test.ts
npm test
npm run smoke
```

Use the existing `smoke.mjs` screenshots and reduced-motion checks. Inspect wide/narrow layouts, both themes, rapid navigation, typing during entrance, active SSE updates and QR readability.

### Phone

```powershell
Set-Location mobile
cargo test --locked
node mock_server.mjs
```

- Unit-test deep-link parsing, malformed hosts, stale results, pairing error mapping, credential preservation, easing endpoints and spring convergence.
- Exercise manual code, successful exchange, expired code, fifth failure, regeneration and reconnect against the mock.
- Use existing debug screenshot support with `MEDUSA_SHOT` and `MEDUSA_SCREEN=pair`, `new`, `agents`, `more`, `drawer`, `settings` and a run ID. Add early captures around 150, 400 and 800 ms because `devshot.rs` currently starts after three seconds.
- Build debug and signed release APKs through `mobile/android/build.ps1`. Inspect the manifest, `classes.dex`, native library and signature.
- On a physical phone, test camera → browser → Open Medusa while terminated, foregrounded and backgrounded. Verify one exchange per link, no duplicate activity, no replay on resume, and manual fallback.
- Confirm idle repaint settles, keyboard insets remain correct and disabled animations skip transitions.

**Final integration:** scan a real desktop QR, observe both success animations, receive the first SSE snapshot, start and pause a run, restart the phone, then rotate the desktop token and verify revocation.

Read-only inspection completed. No files changed, builds run or device behavior verified.

[exited with code 0]

---

# Earlier work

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
