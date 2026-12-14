# Medusa Remote

Phone remote for the Medusa desktop app. One Rust/egui codebase: Windows desktop (for testing) and Android.
It talks to the desktop's LAN API described in [API.md](API.md).

## Run on desktop

```
cargo run --release
```

The window is phone-sized. Enter the desktop's IP, port `47821` and the token from
**Medusa > Settings > Phone remote**, then Connect. Host and token are saved, so the next start connects on its own.
Unpair goes back to the pair screen.

## Test without the desktop app

```
node mock_server.mjs            # http://0.0.0.0:47821, token "test-token"
PORT=47900 TOKEN=abc node mock_server.mjs
```

Pair with host `127.0.0.1`, token `test-token`. The mock has two runs; the active one moves a task forward every 2 s,
appends events and ends `ready`. Start, pause, resume, cancel, merge and refresh all work and return API.md's errors.

Debug builds only (not in release): `MEDUSA_SHOT=C:/tmp/shot` saves `shot_0.bmp` to `shot_4.bmp` every 4 s, then quits.
`MEDUSA_SCREEN=new | pair | agents | more | settings | drawer | <run id> | <run id>!` opens that screen first
(`!` = cancel confirm showing; with nothing saved it pairs with the mock at `127.0.0.1`, token `test-token`).

## Tests

```
cargo test     # parses the Snapshot example straight out of API.md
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
4. Build, or build and install on a phone plugged in with USB debugging on:
   ```
   cargo apk build --lib --release
   cargo apk run --lib --release
   ```
   The APK lands in `target/release/apk/medusa-remote.apk`.

Release builds are signed with `D:\Android\medusa-release.jks` (alias `medusa`, password in
`D:\Android\medusa-release.txt`, kept out of the repo). Pass it through cargo-apk's environment variables:

```
$env:CARGO_APK_RELEASE_KEYSTORE = "D:\Android\medusa-release.jks"
$env:CARGO_APK_RELEASE_KEYSTORE_PASSWORD = "<password from medusa-release.txt>"
```

Keep that keystore: Android installs an update only when it is signed with the same key.

(Or drop `--release` for a debug APK signed with the SDK's debug key.)

Phone and PC must be on the same Wi-Fi, and Windows Firewall must allow inbound TCP 47821 for Medusa.

## Layout

- `src/api.rs`: API.md types, the SSE reader thread (reconnects with backoff 1 s to 30 s), POST actions.
- `src/lib.rs`: the egui app, theme, drawn icons, `android_main`. Layout: top bar (menu, repo, status + refresh),
  three tabs (Home: greeting or the open run as a chat with a composer at the bottom; Agents: quota cards; More: tile
  grid for Runs, Activity, History, Refresh usage, Settings, About) and a side drawer with the run list. Uses the
  phone's Roboto (Segoe UI on Windows) when present, else egui's built-in font.
- `src/main.rs`: desktop entry. `src/devshot.rs`: debug-only screenshot hook.
