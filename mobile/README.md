# Medusa (phone)

Medusa on your phone: drives the Medusa desktop app. One Rust/egui codebase: Windows desktop (for testing) and Android.
It talks to the desktop's LAN API described in [API.md](API.md).

## Run on desktop

```
cargo run --release
```

The window is phone-sized. Pair one of three ways:

1. **QR (phone):** on the pair screen pick **Scan QR**, tap **Scan code** and point the phone at the QR code in **Medusa > Settings >
   Phone remote**. The in-app scanner (`src/scanner.rs`) reads it and pairs right away; it asks for the camera the
   first time. Scanning with the phone's own camera app still works: open the page and tap **Open Medusa**. The app gets `medusa://pair?host=IP:PORT&code=XXXXXX` and trades the code for the token
   (`POST /api/pair`, see [API.md](API.md#pairing)). If the phone is already paired it asks before replacing.
2. **Code:** pick **Enter code** and type the desktop IP, port and the 6-character code under the QR.
3. **Token:** under **Enter code**, **Use a token instead** takes the IP plus the token from the same settings page.

Host and token are saved, so the next start connects on its own. Settings has **Pair with a QR code** (keeps the
current desktop until the new one says yes) and **Unpair** (stops the link and forgets the saved host and token).

## Test without the desktop app

```
node mock_server.mjs            # http://0.0.0.0:47821, token "test-token"
PORT=47900 TOKEN=abc node mock_server.mjs
```

Pair with host `127.0.0.1`, token `test-token` (Advanced), or with the code the mock prints and this PC's LAN IP
(codes only pair with private LAN addresses, not `127.0.0.1`). The mock has two runs; the active one moves a task
forward every 2 s, appends events and ends `ready`. Start, pause, resume, cancel, merge and refresh all work and
return API.md's errors.

Pairing in the mock follows API.md: one code, 300 s, single use, 5 wrong tries then `429` and `410`. Type `r` +
Enter in the mock's window for a new code. `CODE=K7MW3P` fixes the code, `PAIR_TTL=5` makes it expire in 5 s.
`GET /pair?code=...` serves the landing page with the **Open Medusa** intent link.

Debug builds only (not in release):

- `MEDUSA_SHOT=C:/tmp/shot` saves `shot_N.bmp` at 0.15, 0.4, 0.8, 1.6, 3 and 5 s (or at `MEDUSA_SHOT_AT=0.2,1,4`), then quits.
- `MEDUSA_SCREEN=new | home | pair | pair-code | pair-new | pair-ok | agents | more | settings | runs | activity | about | drawer | <run id> | <run id>!`
  opens that screen first (`!` = the cancel sheet showing; with nothing saved it pairs with the mock at
  `127.0.0.1`, token `test-token`). `pair-code` opens the pair screen on Enter code, `pair-new` opens it over the
  paired app, `pair-ok` shows the paired check from 0.6 to 1.9 s.
- `MEDUSA_SIZE=360x740` opens that window size instead of 440x860 (and does not restore the saved size), for layout
  checks on small and large phones. `MEDUSA_GOAL=...` prefills the composer.
- `MEDUSA_LINK=medusa://pair?host=192.168.1.20:47821&code=K7MW3P` acts like a deep link at startup.
- `MEDUSA_SCREEN=scan` opens the QR scanner (the desktop has no camera, so it shows "No camera available");
  add `MEDUSA_SCAN=photo.ppm` (binary PPM or PGM) to play that still image as the camera, QR decoding included.
- `MEDUSA_REDUCED=1` acts like Android's "remove animations".
- `MEDUSA_ACT=scan@1;close@2.2;run@3;cancel@3.5;back@4;agents@5;home@6;settings@7` changes the screen at those seconds
  as the matching tap would, so `MEDUSA_SHOT_AT` can catch transitions mid-way.

## Motion

`src/motion.rs` holds the kit: ease-out/in-out curves, time-based tweens and a 35 ms stagger (capped at 8 items), a
damped spring (small overshoot, interruptible, and one that carries a finger's flick), the `Drive` every screen
transition runs on (a brisk, clamped spring for grows and sheets, an even glide for tab sweeps; it turns around mid-way
from where it is), and the ambient art (soft orbs, thin arcs, the Medusa mark traced from the desktop's `medusa.svg`); `src/morph.rs` is the shape-morph geometry both sides of a
transition draw from (container transform, iris and reveal masks, the tile-to-viewfinder morph);
`src/backdrop.rs` is the one gradient background, blended between each screen's target; `src/halo.rs` is the pair screen's dash halo and
its reversed drops. Timings follow DESIGN.md: 160 ms presses, 240 ms
entrances, 320 ms sheets. Everything reads egui's clock.

The app repaints only as fast as what is on screen needs: every frame while something moves (a press, a sheet, a
spring, a typed greeting); about 30 fps for live effects (the thinking shimmer, typing dots, the progress glint,
skeletons, pull-to-refresh); about 24 fps for the pair screen's halo while it shows (it holds still while you type);
about 11 fps for the ambient backdrop; once a second while a timer shows; otherwise it
sleeps until data or a toast. With Android's **Remove animations** on, everything snaps to its final state and the
shimmer, glint, breathing, the halo and its drops stop.

| Where | What moves |
|---|---|
| Launch | the white Medusa mark traces itself, "Medusa" rises through a mask, then the cover closes like an iris onto the first screen's own mark (the pairing tile, or Home's mark); no frame, border or glow around it |
| Pair screen | fine dashes on rings around the Medusa tile turn and breathe; a tap anywhere sends a drop in reverse (rings close in on the finger, lighting and pulling the dashes, and end in a bead); the Scan QR / Enter code toggle slides on a spring and the halo folds down for the code entry; the token way opens with a turning chevron |
| Pair button | morphs into a narrower "Pairing" pill with orbiting dots; error: the code boxes shake; success: the tile's outline turns green, its mark undraws as a check draws in, then Home grows out of the tile with the check riding it |
| Scanner | the pairing tile morphs into the viewfinder: its outline grows and splits into four brackets, the mark undraws while the three QR finder squares draw in along their own outlines (no bent in-between shapes), the camera opens through an iris, and the dimmed camera around it is uncovered behind a gradient wavefront that sweeps the halo's dashes away; the title, steps and buttons are uncovered by the same front and sit on dark scrims over the camera. Close, Back, "Enter the code instead" and a good scan run it backwards from where it is (a good scan drops the last camera frame first) |
| Home | the white mark breathes (its stroke swells a little), the greeting types itself with a gradient caret that goes once the line is typed, the question reveals word by word, open runs and suggestion cards rise in (the bottom fade sits under the cards, never over them) |
| Run (chat) | the goal rises in as your message, then Medusa's reply; while agents work, three dots bounce and the current step shimmers; the gradient progress bar glows and a glint travels along it |
| Composer | grows with the text up to five lines; the focus ring fades in as a gradient; the send button morphs from grey to gradient, and to a spinner while sending |
| Tab bar | a floating capsule; the selected tab's pill slides on a spring and its icon cross-fades to the filled one; the new tab's screen is uncovered whole and in place by a gradient front that rises from the tab bar to the top (brightest over the tapped tab) while the background blends to its palette, and the bar's title changes as the front reaches it. Tapping the old tab mid-way sends the front back down |
| Drawer | follows a swipe from the left edge (or the menu button) and settles by flick speed, else by halfway; swipe left or tap the scrim to close |
| Sheets | Cancel and Merge confirmations grow out of the button that asked, over a dimmed screen, and shrink back into it (their words blend into the sheet and its hairline thins out before it lands on the button); drag down to dismiss |
| Pull to refresh | on Agents, pull down past the threshold to refresh usage (on Runs, Activity and History it reconnects when offline); the arrow turns with the pull, then spins until the desktop answers |
| Navigation | no fades or slides: a run grows out of its card (the container stands in for the card, the goal riding its top edge up into the bar), a More page out of its row with its first rows in view from the first frame, the pair screen out of the row that opened it; tabs switch by the front above. The container is opaque with no outline, its colour turns from the card's into the background, and the content shows through an opening that spreads from the card's middle; Back reverses it from wherever it is. The screen left behind blends into the background as the container grows; going back, the outgoing screen blends into its container before the container cuts it, so nothing of the old screen shows past about 65 % of the way and nothing pops out at the end. The bar shows one screen's title at a time; its old title and buttons fade out over a few frames. The background is one gradient that blends to each screen's palette. Banner and toasts grow out of their own icon; toasts float just above the composer or the tab bar |
| Buttons and cards | ease down to 97% while pressed, with a light haptic tick; toggles and picks use the selection tick |
| Size | the whole UI is zoomed so the screen is about 392 points wide (zoom held between 0.9 and 1.3), so a small and a large phone show the same layout in proportion |

## Tests

```
cargo test     # API.md Snapshot example, deep-link and code validation, pairing errors, credential keeping, easing,
               # spring, drawer settling, sheets, status wording, layout fits, icons and gradient geometry, and the
               # shape morphs (scanner out of the tile and back, turning around mid-way, cards into runs, no fades,
               # reduced motion snapping, sleeping once a transition lands)
```

## Build the Android APK

Uses [cargo-apk](https://github.com/rust-mobile/cargo-apk), the tool egui's own Android example uses. The manifest
settings are in `Cargo.toml` under `[package.metadata.android]` (package `dev.medusa.remote`, INTERNET permission,
cleartext HTTP allowed, portrait, min SDK 26, arm64).

1. Install a JDK 17 and the Android SDK (Android Studio, or the command-line tools). In the SDK Manager install
   **Platform 34**, **Build-Tools 34**, **Platform-Tools** and **NDK (Side by side)** 26 or newer. Accept the licences.
2. Set the paths (PowerShell, adjust the versions to what you installed):
   ```
   $env:ANDROID_HOME = "D:\Android\Sdk"
   $env:ANDROID_NDK_ROOT = "D:\Android\Sdk\ndk\27.2.12479018"
   $env:JAVA_HOME = "C:\Program Files\Java\jdk-25.0.3"
   ```
3. Rust side:
   ```
   rustup target add aarch64-linux-android
   cargo install cargo-apk
   ```
4. Build with the script (cargo-apk cannot compile Java, and the app has one small activity class,
   `android/MedusaActivity.java`, that receives `medusa://pair` links on cold and warm starts):
   ```
   powershell -ExecutionPolicy Bypass -File android\build.ps1          # release
   powershell -ExecutionPolicy Bypass -File android\build.ps1 -Debug   # debug, SDK debug key
   adb install -r target\release\apk\medusa-remote.apk
   ```
   It runs `cargo apk build --lib`, compiles the activity (`javac --release 11` against `android.jar`, then `d8`),
   adds `classes.dex` to the APK, zipaligns and signs it again, then prints the certificate.
   The APK lands in `target/release/apk/medusa-remote.apk` (or `target/debug/apk/`).
   `cargo apk run` alone would install an APK without the activity class, which crashes on start.

Release builds are signed with `D:\Android\medusa-release.jks` (alias and password in
`D:\Android\medusa-release.txt`, kept out of the repo). The script reads that file into environment variables for
cargo-apk and apksigner and never prints it.

Keep that keystore: Android installs an update only when it is signed with the same key.

CI builds the APK too (`.github/workflows/android-apk.yml`, using `android/build.sh` on Linux) for every change to
`mobile/` on main or in a pull request, and on demand from the Actions tab. Download it from the run's
**medusa-remote-apk** artifact. Those builds are signed with a key made for that run, so each one installs fresh but
cannot update an app signed with another key; use `build.ps1` for builds you keep updating.

Phone and PC must be on the same Wi-Fi, and Windows Firewall must allow inbound TCP 47821 for Medusa.

## Layout

- `src/api.rs`: API.md types, the SSE reader thread (reconnects with backoff 1 s to 30 s), POST actions.
- `src/lib.rs`: the egui app and its chrome: state, actions, the frame loop and repaint tiers, a top bar (large title
  that collapses as the list scrolls, solid with a soft fade under it), the floating tab bar (Home, Agents, More), the
  composer, suggestion cards, the connection-lost banner, the side drawer, bottom sheets, toasts, gestures, the
  splash and `android_main`. Bars are drawn over the screen, which gets top and bottom padding so nothing hides under them.
- `src/screens.rs`: the screens: Pair, Home (greeting or the open run as a chat: your goal on the right, Medusa's
  reply with status, progress and a task timeline), Agents (quota rings with each agent's 5-hour and weekly windows and when they reset), More and its pages (Runs, Activity,
  History, Settings, About), and the offline and loading states.
- `src/usage.rs`: an agent's usage windows on Agents: the 5-hour and weekly bars side by side (a quiet "—" when a
  window is unknown) and when each resets ("resets in 2h 10m", "resets Mon").
- `src/theme.rs`: DESIGN.md's tokens (the desktop's Grove palette, dark; radii, the 44 pt target) and type scale. Inter is bundled
  (`assets/fonts`, SIL Open Font License in `OFL.txt`) with egui's fonts as fallback for other scripts and emoji.
- `src/paint.rs`: gradient fills and rings drawn as egui meshes with per-vertex colours (the 135 degree
  lime, jade, teal signature), soft shadows and glows, round-capped lines, the text shimmer and typing dots.
- `src/icons.rs`: Medusa's own line icons (1.75 pt strokes at 24 pt, round caps) and filled variants for the selected tab.
- `src/widgets.rs`: pills, icon buttons, cards, list rows, chips, fields, bars, empty states and text helpers.
- `src/motion.rs`: easing, tweens, stagger, springs, the transition `Drive`, ambient art and the traced Medusa mark.
- `src/morph.rs`: shape-morph geometry (container transform, masks, the tile-to-viewfinder morph). `src/backdrop.rs`: the blended gradient background.
- `src/scanner.rs`: the in-app QR scanner: camera seam, YUV frames to an upright preview texture, a decode thread
  (`rqrr`) fed only the newest frame, the viewfinder UI, and what a scanned code does (`api::parse_scanned`).
- `src/android.rs`: JNI callbacks from `MedusaActivity.java` (deep links into one slot the UI drains, the
  "remove animations" switch, haptics, the scanner's Camera2 frames and camera state). `android/`: the activity and `build.ps1`.
- `src/main.rs`: desktop entry. `src/devshot.rs`: debug-only screenshot hook. `src/tests.rs`: app-level tests.
