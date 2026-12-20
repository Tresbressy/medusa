# Building and testing Medusa

## Requirements

- Node 22.23 or newer and Git.
- Stable Rust with `clippy`. On Windows, the MSVC toolchain, Visual Studio C++ build tools and CMake.
- For the Android app: the Android SDK and NDK (see [mobile/README.md](../mobile/README.md)).

The desktop app targets Windows x64. Its tests and bundle also run on Linux and macOS, which is how CI checks it.

## Check everything

```sh
npm ci --ignore-scripts
npm ci --prefix website --ignore-scripts
node verify.mjs                # desktop, website and phone
node verify.mjs --only desktop # or --only phone
```

`verify.mjs` runs the TypeScript type check, `clippy` and tests for the Rust crates, all vitest suites, the desktop bundle, the website tests, the phone tests, the phone API contract check and a phone release build. It prints a summary and exits non-zero if any step fails. CI runs the same script on Windows and Linux.

## Run and package the desktop app (Windows)

```sh
npm ci
node node_modules/electron/install.js   # only if the Electron runtime is missing
npm start                               # build and launch for development
npm run smoke                           # build, then drive the real app with Playwright
npm run package                         # NSIS installer in release/
node smoke.mjs --packaged               # smoke test the packaged app
```

`node smoke-team.mjs` runs a two-profile team handoff on one PC. Point `MEDUSA_BUILD_DIR` at the folder that contains `win-unpacked`.

## Phone app

```sh
cd mobile
cargo run --release        # phone-sized window on the desktop, for development
node mock_server.mjs       # a fake desktop to pair with, token "test-token"
```

`mobile/android/build.sh` (or `build.ps1` on Windows) builds the APK. The `android-apk` workflow builds one in CI.

## Releases

The `release` workflow builds the Windows installer and publishes it to the release feed that the app's updater reads. See [SECURITY.md](../SECURITY.md) for how to report problems with releases.
