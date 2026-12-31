# Build the Play App Bundle

Install Android platform 36, Build Tools 36.0.0, and NDK 28.2.13676358 (r28c) in the SDK you use for the [mobile build](../../README.md). Set `ANDROID_HOME` and `ANDROID_NDK_ROOT` to those locations, then build the arm64 release APK. On Windows use `mobile/android/build.ps1 -TestSigning` for a local candidate, or use `mobile/android/build.sh` on Linux. The Gradle project reuses the verified APK's native libraries and the manifest produced by cargo-apk. Gradle packages the same activity, app resources and bundled speech model as the APK.

From this directory run `./gradlew bundleRelease` on Linux or `gradlew.bat bundleRelease` on Windows. The AAB is written to `build/outputs/bundle/release/`.

For a Play upload, configure `MEDUSA_PLAY_KEYSTORE` (absolute path), `MEDUSA_PLAY_STORE_PASSWORD`, `MEDUSA_PLAY_KEY_ALIAS` and `MEDUSA_PLAY_KEY_PASSWORD` through the environment. Leaving all four unset produces an unsigned AAB for local checks. Use the Play upload key, independently of the APK sideload key.

Before shipping, run `python ../page-alignment/check.py <aab>` and check for `PAGE_ALIGNMENT_16K` in the output of `bundletool dump config --bundle=<aab>`. Build and install a split APK set on an Android 16 KB device or emulator, confirm `adb shell getconf PAGE_SIZE` prints `16384`, and exercise Try the demo, pairing, keyboard and voice.
