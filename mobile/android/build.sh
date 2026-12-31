#!/usr/bin/env bash
# Linux version of build.ps1 for CI: release profile, signed with a debug key made for this build.
# cargo-apk builds the native lib and manifest; this adds the Java in this folder as classes.dex and provider.xml to the
# manifest (cargo-apk has no setting for a provider), zipaligns and signs.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
: "${ANDROID_HOME:?set ANDROID_HOME}" "${ANDROID_NDK_ROOT:?set ANDROID_NDK_ROOT}"
bt="$ANDROID_HOME/build-tools/36.0.0"
jar="$ANDROID_HOME/platforms/android-36/android.jar"
ks="$root/target/ci-debug.keystore"
export MEDUSA_KS_PASS=android
mkdir -p "$root/target"
[ -f "$ks" ] || keytool -genkeypair -keystore "$ks" -storepass android -keypass android -alias androiddebugkey \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" > /dev/null
export CARGO_APK_RELEASE_KEYSTORE="$ks" CARGO_APK_RELEASE_KEYSTORE_PASSWORD=android
out="$root/target/release/apk"
tmp="$root/target/java-release"
cd "$root"
# the speech model that ships in the APK (src/voice.rs); see MEDUSA_VOICE_MODEL in mobile/README.md
model="${MEDUSA_VOICE_MODEL:-ggml-small.en-q8_0.bin}"
mkdir -p assets
if [ "$(cat target/voice-model 2>/dev/null)" != "$model" ] || [ ! -s assets/voice.bin ]; then
  curl -fL --retry 5 -o assets/voice.bin "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$model"
  echo "$model" > target/voice-model
fi
# whisper.cpp builds with CMake through the NDK (android.toolchain.cmake). armv8.2 dot products make it several
# times faster; a phone without them sends recordings to the PC instead (voice::cpu_fits).
export CMAKE_TOOLCHAIN_FILE="$root/android/android.toolchain.cmake" WHISPER_DONT_GENERATE_BINDINGS=1 \
  GGML_NATIVE=OFF GGML_CPU_ARM_ARCH=armv8.2-a+dotprod+fp16
cargo apk build --lib --release --features voice
rm -rf "$tmp" && mkdir -p "$tmp/classes" "$tmp/dex" "$tmp/manifest"
javac --release 11 -classpath "$jar" -d "$tmp/classes" android/*.java
java -cp "$bt/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$jar" --output "$tmp/dex" \
  $(find "$tmp/classes" -name '*.class')
cp "$out/medusa-remote-unaligned.apk" "$tmp/app.apk"
(cd "$tmp/dex" && "$bt/aapt" add "$tmp/app.apk" classes.dex)
python3 android/page-alignment/manifest.py "$out/AndroidManifest.xml"
# cargo-apk's manifest again, with the provider in it, compiled the same way and swapped in
manifest="$(cat "$out/AndroidManifest.xml")"
printf '%s' "${manifest/"</application>"/"$(cat android/provider.xml)</application>"}" > "$tmp/AndroidManifest.xml"
"$bt/aapt" package -f -M "$tmp/AndroidManifest.xml" -S res -I "$jar" -F "$tmp/manifest.apk"
(cd "$tmp/manifest" && jar xf ../manifest.apk AndroidManifest.xml && "$bt/aapt" remove "$tmp/app.apk" AndroidManifest.xml \
  && "$bt/aapt" add "$tmp/app.apk" AndroidManifest.xml)
"$bt/aapt" dump xmltree "$tmp/app.apk" AndroidManifest.xml | grep dev.medusa.remote.ShareProvider
"$bt/zipalign" -f -P 16 4 "$tmp/app.apk" "$tmp/aligned.apk"
"$bt/apksigner" sign --ks "$ks" --ks-key-alias androiddebugkey --ks-pass env:MEDUSA_KS_PASS \
  --out "$out/medusa-remote.apk" "$tmp/aligned.apk"
"$bt/apksigner" verify --print-certs "$out/medusa-remote.apk"
"$bt/zipalign" -c -P 16 4 "$out/medusa-remote.apk"
python3 android/page-alignment/check.py "$out/medusa-remote.apk"
ls -l "$out/medusa-remote.apk"
