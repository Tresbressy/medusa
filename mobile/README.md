# Medusa (phone)

Medusa on your phone: drives the Medusa desktop app. One Rust/egui codebase: Windows desktop (for testing) and Android.
It talks to the desktop's LAN API described in [API.md](API.md).

## Run on desktop

```
cargo run --release
```

The window is phone-sized. Pair one of three ways:

1. **QR (phone):** on the pair screen pick **Scan QR**, tap **Scan QR code** and point the phone at the QR code in **Medusa > Settings >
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
- `MEDUSA_SCREEN=new | home | pair | pair-code | pair-new | pair-ok | tasks | search | outputs | desktop | settings | runs | activity | history | about | drawer | <run id> | <run id>!`
  opens that screen first (`!` = the cancel sheet showing; with nothing saved it pairs with the mock at
  `127.0.0.1`, token `test-token`). `pair-code` opens the pair screen on Enter code, `pair-new` opens it over the
  paired app, `pair-ok` shows the paired check from 0.6 to 1.9 s. `MEDUSA_SEARCH=login` types into Tasks' search.
- `MEDUSA_DEMO=1` shows a made-up desktop (`devshot::demo`: a working run with a seven-step checklist in every
  state, a blocked one, one ready to merge, a merged one, two agents) instead of connecting, for screenshots.
- `MEDUSA_SIZE=360x740` opens that window size instead of 440x860 (and does not restore the saved size), for layout
  checks on small and large phones. `MEDUSA_GOAL=...` prefills the composer.
- `MEDUSA_LINK=medusa://pair?host=192.168.1.20:47821&code=K7MW3P` acts like a deep link at startup.
- `MEDUSA_SCREEN=scan` opens the QR scanner (the desktop has no camera, so it shows "No camera available");
  add `MEDUSA_SCAN=photo.ppm` (binary PPM or PGM) to play that still image as the camera, QR decoding included.
- `MEDUSA_REDUCED=1` acts like Android's "remove animations".
- `MEDUSA_ACT=scan@1;close@2.2;run@3;cancel@3.5;back@4;desktop@5;chat@6;settings@7` changes the screen at those seconds
  as the matching tap would, so `MEDUSA_SHOT_AT` can catch transitions mid-way (also `tasks`, `outputs`, `search`,
  `runs`, and `tick`, which has the demo desktop accept the running step so its checklist row ticks off).
- `MEDUSA_TOUCH=390,35@1;44,831@3` taps a real finger at those screenshot pixels at those seconds (down on one
  frame, up on the next; `x,y@s+1` holds it for a second), so any control can be pressed for a shot. `MEDUSA_DT=0.0167` runs the app's clock at that
  many seconds per frame however slowly frames draw, so a film of `MEDUSA_SHOT_AT` frames shows every step of a
  transition, the same on any machine.

## Motion

`src/motion.rs` holds the kit: one easing curve for everything (`ease`, sine ease-in-out, the PC's
`cubic-bezier(0.37, 0, 0.63, 1)`), time-based tweens and a 35 ms stagger (capped at 8 items), `follow` (a value that
eases to its target over 0.3 s, for the drawer, sheets and toggles), the `Drive` every screen transition runs on (0.3 s
for grows and sheets, 0.34 s for tab morphs; a new target mid-way eases on from where it is), soft orbs (only under the pair screen's drops) and the Medusa mark traced from the desktop's `medusa.svg`; `src/morph.rs` is the shape-morph geometry both sides of a
transition draw from (container transform, iris and reveal masks, the tile-to-viewfinder morph, and the tab morph:
a page as a shape between its tab button and the whole screen, its live content scaled inside it);
`src/backdrop.rs` is the one gradient background, blended between each screen's target; `src/halo.rs` is the pair screen's dash halo and
its reversed drops. Timings follow DESIGN.md: 160 ms presses, 240 ms
entrances, 320 ms sheets. Everything reads egui's clock.

The app repaints only as fast as what is on screen needs: every frame while something moves (a press, a sheet, a
spring, a transition); about 30 fps for live status that moves fast (typing dots, a running task's turning arc,
pull-to-refresh while usage refreshes); about 24 fps for the pair screen's halo while it shows (it holds still while you
type); about 11 fps while a working run's status dot pulses; once a second while a timer shows; otherwise it sleeps
until data or a toast. Nothing loops for decoration: only live status (a run that is working) and the pair screen's
field move on a screen at rest. A window nobody can see (minimised, covered, or the app in Android's background) draws
nothing that moves and only wakes for data. With Android's **Remove animations** on, everything snaps to its final state
and the pulses, dots, the halo and its drops stop.

| Where | What moves |
|---|---|
| Launch | the white Medusa mark traces itself, "Medusa" rises through a mask, then the cover closes like an iris onto the first screen's own mark (the pairing tile, or Home's mark); no frame, border or glow around it |
| Pair screen | fine dashes on rings around the Medusa tile turn and breathe; a tap anywhere sends a drop in reverse (rings close in on the finger, lighting and pulling the dashes, and end in a bead); the Scan QR / Enter code toggle slides and the halo folds down for the code entry; the token way opens with a turning chevron |
| Pair button | morphs into a narrower "Pairing" pill with orbiting dots; error: the code boxes shake; success: the tile's outline turns green, its mark undraws as a check draws in, then Home grows out of the tile with the check riding it |
| Scanner | the pairing tile morphs into the viewfinder: its outline grows and splits into four brackets, the mark undraws while the three QR finder squares draw in along their own outlines (no bent in-between shapes), the camera opens through an iris, and the dimmed camera around it is uncovered behind a gradient wavefront that sweeps the halo's dashes away; the title, steps and buttons are uncovered by the same front and sit on dark scrims over the camera. Close, Back, "Enter the code instead" and a good scan run it backwards from where it is (a good scan drops the last camera frame first) |
| Home | the white mark traces itself once as Home enters, then holds still; the greeting and question are simply there; open runs and suggestion cards rise in (the bottom fade sits under the cards, never over them). Nothing else moves |
| Run (chat) | the goal rises in as your message, then Medusa's reply; while agents work, three dots bounce beside the current step and the running task's arc turns (live status, nothing else); the progress bar is a flat lime fill (green once ready) |
| Composer | grows with the text up to five lines; a flat accent focus ring fades in; the round send button turns from grey to near-white (dark arrow) once there is something to send; the mic records while it glows with your voice (tap again to stop), then a ring turns round it while the words are written down. A sent goal leaves the composer at once and shows as your message, with "Starting the run on your desktop…" under it; when the run arrives Home simply becomes it (no transition), and a refused start puts the goal back in the composer |
| Checklist | a step's mark turns only while it runs or is reviewed; when the desktop accepts it, its tick draws in with a short pop (at once with reduced motion), the bar under "3 of 7 done" eases to the new count and the header's status line cross-fades |
| Tab bar | a floating capsule of Chat, Tasks and Outputs with the Desktop's round button at its end; the pages morph between the tabs as shapes: the page left shrinks into its own tab button while the tapped tab's page grows out of its button (rising out of the bar, its corners going from the pill's round ends to a card's and squaring off onto the screen), each with its real content scaled inside it, never an empty box and never a fade or a slide. The selected pill moves in step with the pages (onto the round button too), and the header's pieces morph between the two pages' (capsules change width, icons shrink away and grow back, the project capsule stretches into the chat's). A page opened from the header (the avatar opens Desktop, the project capsule Tasks) grows out of that instead. Tapping another tab mid-way turns every page round from where it is, three at once if need be; a page is wholly in its button for the last few percent, so nothing lingers over the bar |
| Drawer | follows a swipe from the left edge (just inside Android's back-gesture strip, see below; or the menu button) and settles by flick speed, else by halfway; swipe left or tap the scrim to close |
| Sheets | Cancel and Merge confirmations, the composer's + (goals to start from) and Share a recap grow out of the button that asked, over a dimmed screen, and shrink back into it (their words blend into the sheet and its hairline thins out before it lands on the button); drag down to dismiss. The recap's picture fades in once the PC has drawn it; its switches slide |
| Pull to refresh | on Desktop, pull down past the threshold to refresh usage (the only way: no refresh button); on Runs, Activity and History it reconnects when offline; the arrow turns with the pull, then spins until the desktop answers |
| Loading | a fast connection shows nothing; after 300 ms the screen shows its shape in still blocks (no shimmer, no spinner) and says "Connecting to your desktop…"; offline it says it can't reach the desktop, with **Reconnect** |
| Navigation | no fades or slides: a run grows out of its card or row (from Home, the overview, Outputs or a list; Back shrinks it back there), a page out of its row with its first rows in view from the first frame, the pair screen out of the row that opened it, Tasks' search results out of the search button (the field sliding out of the button's side; closing shrinks them back with the words searched still in them); tabs switch by the morph above. The run grows out of the very row or card tapped, even when another card stands for the same run, and a screen leaving into a small button is tucked into it for the last few percent. The container is opaque with no outline, its colour turns from the card's into the background, and the content shows through an opening that spreads from the card's middle; Back reverses it from wherever it is. The screen left behind blends into the background as the container grows; going back, the outgoing screen blends into its container before the container cuts it, so nothing of the old screen shows past about 80 % of the time and nothing pops out at the end. The header shows one screen's title at a time; pieces that change between screens morph (capsules change width and shape, icons shrink away and grow back in their place) and none fades; its words (the project's status line too) cross-fade when they change in place. The background is one gradient that blends to each screen's palette as the screen changes, and holds still at rest. Banner and toasts grow out of their own icon; toasts float just above the composer or the tab bar |
| Buttons and cards | ease down to 97% while pressed, with a light haptic tick; toggles and picks use the selection tick |
| Size | the whole UI is zoomed so the screen is about 392 points wide (zoom held between 0.9 and 1.3), so a small and a large phone show the same layout in proportion |

## Text input and Back on Android

**Typing.** NativeActivity's own view has no `InputConnection`, so a keyboard shown for it can only send bare key
events: voice typing, autocorrect, Gboard's swipe-left-from-Backspace to delete words, held Backspace and the
clipboard chip all need an editor to talk to and did nothing. A real Android field drawn over ours is not possible
either: NativeActivity's surface belongs to Rust, and the view hierarchy is never drawn onto it. So
`MedusaActivity` owns one never-drawn `EditText` and every egui text field is mirrored into it (`src/ime.rs`):

- When a field takes egui's focus, Rust sends `imeOpen` (Android input type and IME options for that field, its
  text, selection and place on screen); the EditText takes Android's focus and the keyboard comes up for it. The
  composer is multi-line with sentence capitals and autocorrect and its Enter key reads **Send**; the address gets a
  URL keyboard, the port the number pad, the pairing code capitals without suggestions, the token no suggestions and
  no learning.
- The keyboard talks to the EditText as to any app's field. Keys a keyboard sends (Backspace and its repeats,
  Enter) are handed to the field directly; otherwise they would go down NativeActivity's input queue to Rust first.
  Each change (text and selection, in UTF-16 offsets) goes to Rust with a change number, coalesced per burst, and
  replaces the egui field's text and cursor.
- egui still draws the field, places the cursor on a tap and takes hardware keys; a change made on the Rust side
  (a tap, a hardware key, clearing the composer after a send, the code field upper-casing) goes back with `imeSet`,
  based on the change number it saw. A change based on an older number is dropped, so neither side overwrites the
  other's newer text. Text crosses JNI as UTF-8 bytes one way and UTF-16 the other, so emoji survive.
- The keyboard's action key reaches Rust as `onImeAction`: Send starts the run (the composer clears once the
  desktop says yes), Done puts the keyboard away. Losing the focus, or the field's screen going away, sends
  `imeClose`. egui is never let ask NativeActivity for a keyboard of its own (it would hide this one).
- The window still resizes for the keyboard, so `insets()` and `layout()` keep the composer and its Send button
  above it, as before.

On the desktop build the fields are plain egui `TextEdit`s; the tests turn the bridge on and read the commands it
would send.

**Back.** NativeActivity hands every key to Rust before the activity sees it, and winit marks it handled, so Back
(the button, or the edge swipe, which Android turns into the same key) arrives as egui's `BrowserBack`. It steps back
one layer: the scanner, else the drawer, else a sheet, else Tasks' search, else a page or the open run (back to the tab it was opened from), else another tab to Chat.
On Home with nothing open (or the first pair screen) Rust calls `MedusaActivity.toBackground()`, which moves the
task to the background like any app's first screen; finishing the activity would end winit's event loop, which
cannot start again in the same process. A keyboard that is up takes the first Back itself, as usual. The app does
not opt in to Android 13's `OnBackInvokedCallback` (cargo-apk cannot set `android:enableOnBackInvokedCallback`),
so Android keeps sending the plain key, also with predictive back turned on; the system's back-to-home preview is
not shown for this app. `onBackPressed` is overridden to background the app too, should a Back ever reach the
activity.

**The drawer and the back gesture.** With gesture navigation Android owns a strip at each screen edge for its back
swipe; the app still sees the start of such a swipe until Android takes it over with a touch cancel and then sends
Back. `MedusaActivity` reports the strip's width (`WindowInsets` system gesture insets, Android 10+) and the
drawer's own 22 pt swipe strip starts where Android's ends, so a back swipe never drags the drawer. A drawer swipe
that Android cancels anyway goes back to where it started instead of settling as if released. With button
navigation the strip is 0 and the drawer swipe starts at the very edge.

## Tests

```
cargo test     # API.md Snapshot example, deep-link and code validation, pairing errors, credential keeping, easing,
               # spring, drawer settling, sheets, status wording, layout fits, icons and gradient geometry, and the
               # shape morphs (scanner out of the tile and back, turning around mid-way, cards into runs, no fades,
               # reduced motion snapping, sleeping once a transition lands), Back's order and leaving the app at the
               # root, the drawer staying out of Android's back-gesture strip and undoing a cancelled swipe, the +
               # sheet filling the composer, the composer and Send over the keyboard, and the keyboard bridge
               # (Android's edits replace the field's, stale ones are dropped, Send sends and clears, the focus
               # moving between fields, UTF-16 offsets), and the polish rules: resting screens paint no gradient,
               # buttons say what they do (and what is happening while their action runs), no loader for a fast
               # connection and a still skeleton for a slow one, a sent goal showing at once and becoming its run,
               # nothing moving in the background, idle Home sleeping, and the tab morph (each page shrinks into
               # or grows out of its own button with its content inside, a tap mid-way carries every page on from
               # where it is, the pill in step, the header's avatar and capsule as origins), search growing out of
               # its button and back, and a run growing out of the row tapped
```

## Build the Android APK

Uses [cargo-apk](https://github.com/rust-mobile/cargo-apk), the tool egui's own Android example uses. The manifest
settings are in `Cargo.toml` under `[package.metadata.android]` (package `dev.medusa.remote`, INTERNET permission,
cleartext HTTP allowed, portrait, min SDK 26, arm64).

1. Install a JDK 17 and the Android SDK (Android Studio, or the command-line tools). In the SDK Manager install
   **Platform 34**, **Build-Tools 34**, **Platform-Tools**, **NDK (Side by side)** 26 or newer and **CMake** (it builds
   the speech engine, whisper.cpp). Accept the licences.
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
4. Build with the script (cargo-apk cannot compile Java or declare a provider, and the app has two small classes:
   `android/MedusaActivity.java`, which receives `medusa://pair` links on cold and warm starts, and
   `android/ShareProvider.java`, which lends a recap picture to the app picked in Android's share sheet):
   ```
   powershell -ExecutionPolicy Bypass -File android\build.ps1          # release
   powershell -ExecutionPolicy Bypass -File android\build.ps1 -Debug   # debug, SDK debug key
   adb install -r target\release\apk\medusa-remote.apk
   ```
   It runs `cargo apk build --lib`, compiles the Java (`javac --release 11` against `android.jar`, then `d8`),
   adds `classes.dex` to the APK, puts `android/provider.xml` into its manifest, zipaligns and signs it again, then prints the certificate.
   The APK lands in `target/release/apk/medusa-remote.apk` (or `target/debug/apk/`).
   `cargo apk run` alone would install an APK without the activity class, which crashes on start.

Voice typing runs on the phone itself: the scripts download a Whisper model from
[ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp) into `assets/voice.bin` (git-ignored) and build
with `--features voice`. `MEDUSA_VOICE_MODEL` picks another file from there; the default, `ggml-small.en-q8_0.bin`
(264 MB), made the fewest mistakes per second of work among the sizes compared on recorded speech (PR description).
A phone whose processor lacks armv8.2 dot products, or a build without the model, sends recordings to the PC instead.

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
- `src/lib.rs`: the egui app and its chrome: state, actions, the frame loop and repaint tiers, the floating header
  (round menu or Back, the project's capsule with its name and live status, the chat's New run and desktop avatar or
  Tasks' search), the floating tab bar (Chat, Tasks, Outputs, and the Desktop's round button), the composer (+, text,
  mic, send), suggestion cards, the connection-lost banner, the side drawer, bottom sheets, toasts, gestures, the
  splash and `android_main`. Bars are drawn over the screen, which gets top and bottom padding so nothing hides under them.
- `src/screens.rs`: the screens: Pair; Chat (greeting, or the open run as a chat: your goal on the right, Medusa's
  reply as a wide panel with a link to the step it is on and a short list, then the plan as a checklist the desktop
  ticks off: each step's mark, agent, live step, result or reason, and "3 of 7 done"); Tasks (Important, All runs,
  Made here, a grouped list, and search); Outputs (result cards); Desktop (the link, the agents with their 5-hour and
  weekly windows, and its pages: Settings, Activity, History, About); Runs; and the offline and loading states.
- `src/recap.rs`: sharing a finished run's recap: the sheet, its switches, and the picture the PC draws
  (`GET /api/recap`). `src/base64.rs`: that picture, and files sent with a goal.
- `src/usage.rs`: an agent's usage windows on Desktop: the 5-hour and weekly bars side by side (a quiet "—" when a
  window is unknown) and when each resets ("resets in 2h 10m", "resets Mon").
- `src/theme.rs`: DESIGN.md's tokens (the desktop's Grove palette, dark; radii, the 44 pt target) and type scale. Inter is bundled
  (`assets/fonts`, SIL Open Font License in `OFL.txt`) with egui's fonts as fallback for other scripts and emoji.
- `src/paint.rs`: meshes with per-vertex colours (the 135 degree lime, jade, teal signature, used only by
  transitions and the pair screen's field), soft shadows, round-capped lines, the traced mark and typing dots.
- `src/icons.rs`: Medusa's own line icons (1.75 pt strokes at 24 pt, round caps) and filled variants for the selected tab.
- `src/widgets.rs`: pills, icon buttons, cards, grouped list rows, status chips, fields, flat bars, empty states and text helpers.
- `src/motion.rs`: easing, tweens, stagger, eased followers, the transition `Drive`, orbs and the traced Medusa mark.
- `src/morph.rs`: shape-morph geometry (container transform, masks, the tile-to-viewfinder morph). `src/backdrop.rs`: the blended gradient background.
- `src/scanner.rs`: the in-app QR scanner: camera seam, YUV frames to an upright preview texture, a decode thread
  (`rqrr`) fed only the newest frame, the viewfinder UI, and what a scanned code does (`api::parse_scanned`).
- `src/android.rs`: JNI callbacks from `MedusaActivity.java` (deep links into one slot the UI drains, the
  "remove animations" switch, haptics, the scanner's Camera2 frames and camera state, the keyboard's edits and action
  key, the back gesture's strip, Back at the root) and calls into it, Android's share sheet among them. `android/`: the
  activity, the share provider with its manifest line, `build.ps1` and `build.sh`.
- `src/ime.rs`: the bridge between egui's text fields and the activity's EditText the keyboard types into (see
  Text input and Back on Android).
- `src/main.rs`: desktop entry. `src/devshot.rs`: debug-only screenshot hook. `src/tests.rs`: app-level tests.
