# Medusa Remote

Phone remote for the Medusa desktop app. One Rust/egui codebase: Windows desktop (for testing) and Android.
It talks to the desktop's LAN API described in [API.md](API.md).

## Run on desktop

```
cargo run --release
```

The window is phone-sized. Pair one of three ways:

1. **QR (phone):** in **Medusa > Settings > Phone remote** scan the QR code with the phone camera, open the page and
   tap **Open Medusa**. The app gets `medusa://pair?host=IP:PORT&code=XXXXXX` and trades the code for the token
   (`POST /api/pair`, see [API.md](API.md#pairing)). If the phone is already paired it asks before replacing.
2. **Code:** type the desktop IP, port and the 6-character code under the QR.
3. **Advanced:** the old way, IP plus the token from the same settings page.

Host and token are saved, so the next start connects on its own. Settings has **Pair with a QR code** (keeps the
current desktop until the new one says yes) and **Unpair**.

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
- `MEDUSA_SCREEN=new | home | pair | agents | more | settings | drawer | <run id> | <run id>!` opens that screen first
  (`!` = cancel confirm showing; with nothing saved it pairs with the mock at `127.0.0.1`, token `test-token`).
- `MEDUSA_LINK=medusa://pair?host=192.168.1.20:47821&code=K7MW3P` acts like a deep link at startup.
- `MEDUSA_REDUCED=1` acts like Android's "remove animations".

## Motion

`src/motion.rs` holds the kit: ease-out/in-out curves, time-based tweens and a 35 ms stagger (capped at 8 items), a
damped spring (small overshoot, interruptible), and the ambient art (soft orbs, thin arcs, the Medusa mark traced from
the desktop's `medusa.svg`). Everything reads egui's clock. The app repaints continuously only while something is
moving; the ambient backdrop (splash, pairing, empty Home) and live dots tick at about 11 fps; otherwise it sleeps
until data, a timer or a toast. With Android's **Remove animations** on, everything snaps to its final state.

| Where | What moves |
|---|---|
| Launch | the Medusa mark traces itself over drifting orbs and arcs, "Medusa" rises through a mask, then it fades into the real screen (~0.85 s) |
| Pair screen | a glowing pill opens into a phone outline with a QR and a scan line; "Pair your phone" word by word; the form rises in |
| Pair button | morphs into a narrower "Pairing" pill with orbiting dots; error: the code field shakes, the fix is shown; success: a green ring and check draw, then Home |
| Home | the greeting types itself with a caret, the question reveals word by word, open runs rise in |
| Navigation | content slides 28 pt from the side it came from and fades in; tab pill and drawer ride a spring with a synced scrim |
| Lists | drawer runs, run cards, agent cards and More tiles rise in 35 ms apart, once per visit (live updates do not replay) |
| Live | running runs pulse; progress and quota bars ease to new values; skeleton cards shimmer until the first snapshot |
| Buttons | pills, tiles and round buttons ease down to 96% while pressed |

## Tests

```
cargo test     # API.md Snapshot example, deep-link and code validation, pairing errors, credential keeping, easing, spring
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

Phone and PC must be on the same Wi-Fi, and Windows Firewall must allow inbound TCP 47821 for Medusa.

## Layout

- `src/api.rs`: API.md types, the SSE reader thread (reconnects with backoff 1 s to 30 s), POST actions.
- `src/lib.rs`: the egui app, theme, drawn icons, `android_main`. Layout: top bar (menu, repo, status + refresh),
  three tabs (Home: greeting or the open run as a chat with a composer at the bottom; Agents: quota cards; More: tile
  grid for Runs, Activity, History, Refresh usage, Settings, About) and a side drawer with the run list. Uses the
  phone's Roboto (Segoe UI on Windows) when present, else egui's built-in font.
- `src/motion.rs`: easing, tweens, stagger, spring, ambient art and the traced Medusa mark.
- `src/android.rs`: JNI callbacks from `MedusaActivity.java` (deep links into one slot the UI drains, the
  "remove animations" switch). `android/`: the activity and `build.ps1`.
- `src/main.rs`: desktop entry. `src/devshot.rs`: debug-only screenshot hook.
