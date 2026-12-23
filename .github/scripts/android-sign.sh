#!/usr/bin/env bash
set -euo pipefail
: "${ANDROID_KEYSTORE_BASE64:?missing keystore}" "${ANDROID_KEYSTORE_PASSWORD:?missing password}"
: "${ANDROID_KEY_ALIAS:?missing alias}" "${ANDROID_KEY_PASSWORD:?missing key password}"
expected=$(printf '%s' "${ANDROID_CERT_SHA256:?missing fingerprint}" | tr -d ':' | tr A-F a-f)
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || { echo 'Invalid certificate fingerprint'; exit 1; }
umask 077
ks=$(mktemp "$RUNNER_TEMP/medusa.XXXXXXXX")
trap 'rm -f "$ks"' EXIT
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$ks"
unset ANDROID_KEYSTORE_BASE64
fingerprint=$(keytool -exportcert -keystore "$ks" -storepass:env ANDROID_KEYSTORE_PASSWORD \
  -alias "$ANDROID_KEY_ALIAS" | sha256sum | cut -d' ' -f1)
[[ "$fingerprint" == "$expected" ]] || { echo 'Wrong signing certificate'; exit 1; }
mkdir signed
signer="$ANDROID_HOME/build-tools/34.0.0/apksigner"
"$signer" sign --ks "$ks" --ks-key-alias "$ANDROID_KEY_ALIAS" --ks-pass env:ANDROID_KEYSTORE_PASSWORD \
  --key-pass env:ANDROID_KEY_PASSWORD --v4-signing-enabled false --out signed/Medusa.apk input/medusa-remote.apk
cert=$("$signer" verify --print-certs signed/Medusa.apk | awk '/certificate SHA-256 digest:/ {print $NF}' | tr -d '\r')
[[ "$cert" == "$expected" ]] || { echo 'APK certificate mismatch'; exit 1; }
jarsigner -keystore "$ks" -storepass:env ANDROID_KEYSTORE_PASSWORD -keypass:env ANDROID_KEY_PASSWORD \
  -signedjar signed/Medusa.aab unsigned.aab "$ANDROID_KEY_ALIAS"
jarsigner -verify -strict -keystore "$ks" -storepass:env ANDROID_KEYSTORE_PASSWORD signed/Medusa.aab "$ANDROID_KEY_ALIAS"
