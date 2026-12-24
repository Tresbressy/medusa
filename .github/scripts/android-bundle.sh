#!/usr/bin/env bash
set -euo pipefail
bt="$ANDROID_HOME/build-tools/34.0.0"
"$bt/apksigner" verify input/medusa-remote.apk
"$bt/aapt2" convert --output-format proto input/medusa-remote.apk -o proto.apk
mkdir -p base/manifest base/dex base/res
unzip -oq proto.apk -d base
mv base/AndroidManifest.xml base/manifest/
mv base/classes*.dex base/dex/
# Exclude the disposable APK signature and unrelated root entries.
(cd base && jar --create --file ../base.zip --no-manifest manifest dex resources.pb res assets lib)
java -jar bundletool.jar build-bundle --modules=base.zip --output=unsigned.aab
java -jar bundletool.jar validate --bundle=unsigned.aab
