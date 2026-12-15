#!/usr/bin/env bash
# Linux version of build.ps1 for CI: release profile, signed with a debug key made for this build.
# cargo-apk builds the native lib and manifest; this adds MedusaActivity.java as classes.dex, zipaligns and signs.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
: "${ANDROID_HOME:?set ANDROID_HOME}" "${ANDROID_NDK_ROOT:?set ANDROID_NDK_ROOT}"
bt="$ANDROID_HOME/build-tools/34.0.0"
jar="$ANDROID_HOME/platforms/android-34/android.jar"
ks="$root/target/ci-debug.keystore"
export MEDUSA_KS_PASS=android
mkdir -p "$root/target"
[ -f "$ks" ] || keytool -genkeypair -keystore "$ks" -storepass android -keypass android -alias androiddebugkey \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" > /dev/null
export CARGO_APK_RELEASE_KEYSTORE="$ks" CARGO_APK_RELEASE_KEYSTORE_PASSWORD=android
out="$root/target/release/apk"
tmp="$root/target/java-release"
cd "$root"
cargo apk build --lib --release
rm -rf "$tmp" && mkdir -p "$tmp/classes" "$tmp/dex"
javac --release 11 -classpath "$jar" -d "$tmp/classes" android/MedusaActivity.java
java -cp "$bt/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$jar" --output "$tmp/dex" \
  $(find "$tmp/classes" -name '*.class')
cp "$out/medusa-remote-unaligned.apk" "$tmp/app.apk"
(cd "$tmp/dex" && "$bt/aapt" add "$tmp/app.apk" classes.dex)
"$bt/zipalign" -f -p 4 "$tmp/app.apk" "$tmp/aligned.apk"
"$bt/apksigner" sign --ks "$ks" --ks-key-alias androiddebugkey --ks-pass env:MEDUSA_KS_PASS \
  --out "$out/medusa-remote.apk" "$tmp/aligned.apk"
"$bt/apksigner" verify --print-certs "$out/medusa-remote.apk"
ls -l "$out/medusa-remote.apk"
