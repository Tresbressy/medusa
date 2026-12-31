# Builds the APK: cargo-apk (native lib + manifest), then adds the Java in this folder as classes.dex and
# provider.xml to the manifest, zipaligns and signs again (cargo-apk can do neither).
#   powershell -ExecutionPolicy Bypass -File android\build.ps1           release, signed with D:\Android\medusa-release.jks
#   powershell -ExecutionPolicy Bypass -File android\build.ps1 -Debug    debug, signed with the SDK debug key
param([switch]$Debug, [switch]$TestSigning)
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = 'D:\Android\Sdk' }
if (-not $env:ANDROID_NDK_ROOT) { $env:ANDROID_NDK_ROOT = "$env:ANDROID_HOME\ndk\28.2.13676358" }
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = 'C:\Program Files\Java\jdk-25.0.3' }
$bt = "$env:ANDROID_HOME\build-tools\36.0.0"
$jar = "$env:ANDROID_HOME\platforms\android-36\android.jar"

# runs a native command, stops on a non-zero exit (a script block, so PowerShell passes --flags through untouched)
function Step([scriptblock]$cmd) {
    & $cmd
    if ($LASTEXITCODE) { throw "failed ($LASTEXITCODE): $cmd" }
}

if ($Debug -and $TestSigning) { throw 'Choose -Debug or -TestSigning.' }
if ($Debug) {
    $profileDir, $cargoFlags = 'debug', @()
    $ks, $alias, $env:MEDUSA_KS_PASS = "$env:USERPROFILE\.android\debug.keystore", 'androiddebugkey', 'android'
} elseif ($TestSigning) {
    $profileDir, $cargoFlags = 'release', @('--release')
    $ks, $alias, $env:MEDUSA_KS_PASS = "$root\target\android-test.keystore", 'androiddebugkey', 'android'
    if (-not (Test-Path -LiteralPath $ks)) {
        New-Item -ItemType Directory -Path "$root\target" -Force | Out-Null
        Step { & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -keystore $ks -alias $alias -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Medusa Android Test' }
    }
    $env:CARGO_APK_RELEASE_KEYSTORE = $ks
    $env:CARGO_APK_RELEASE_KEYSTORE_PASSWORD = $env:MEDUSA_KS_PASS
} else {
    $profileDir, $cargoFlags = 'release', @('--release')
    $ks = 'D:\Android\medusa-release.jks'
    $note = Get-Content 'D:\Android\medusa-release.txt'
    $alias = ($note | Where-Object { $_ -match '^alias:\s*(\S+)' } | ForEach-Object { $Matches[1] } | Select-Object -First 1)
    $env:MEDUSA_KS_PASS = ($note | Where-Object { $_ -match '^password:\s*(\S+)' } | ForEach-Object { $Matches[1] } | Select-Object -First 1)
    $env:CARGO_APK_RELEASE_KEYSTORE = $ks
    $env:CARGO_APK_RELEASE_KEYSTORE_PASSWORD = $env:MEDUSA_KS_PASS
}
$out = "$root\target\$profileDir\apk"
$tmp = "$root\target\java-$profileDir"

Push-Location $root
try {
    # the speech model that ships in the APK (src/voice.rs, README "Build the Android APK")
    $model = if ($env:MEDUSA_VOICE_MODEL) { $env:MEDUSA_VOICE_MODEL } else { 'ggml-small.en-q8_0.bin' }
    New-Item -ItemType Directory -Force "$root\assets", "$root\target" | Out-Null
    $have = Get-Content "$root\target\voice-model" -ErrorAction SilentlyContinue
    if ($have -ne $model -or -not (Test-Path "$root\assets\voice.bin")) {
        Step { curl.exe -fL --retry 5 -o "$root\assets\voice.bin" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$model" }
        Set-Content "$root\target\voice-model" $model
    }
    # whisper.cpp through the NDK's CMake toolchain (see android.toolchain.cmake and build.sh)
    $env:CMAKE_TOOLCHAIN_FILE = "$root\android\android.toolchain.cmake" -replace '\\', '/'
    $env:WHISPER_DONT_GENERATE_BINDINGS = '1'
    $env:GGML_NATIVE = 'OFF'
    $env:GGML_CPU_ARM_ARCH = 'armv8.2-a+dotprod+fp16'
    # the NDK builds with Ninja; the SDK's CMake package ships one
    $sdkCmake = Get-ChildItem "$env:ANDROID_HOME\cmake" -Directory -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
    if ($sdkCmake) { $env:PATH = "$($sdkCmake.FullName)\bin;$env:PATH" }
    $env:CMAKE_GENERATOR = 'Ninja'
    $nativeBuildDir = & "$root\android\prepare-windows-host.ps1" -MobileRoot $root
    Push-Location -LiteralPath $nativeBuildDir
    try {
        Step { cargo apk build --manifest-path "$root\Cargo.toml" --target-dir "$root\target" --lib @cargoFlags --features voice }
    } finally { Pop-Location }

    if (Test-Path -LiteralPath $tmp) {
        $resolved = (Resolve-Path -LiteralPath $tmp).Path
        if (-not $resolved.StartsWith("$root\target\", [StringComparison]::OrdinalIgnoreCase) -or
            (Get-Item -LiteralPath $tmp).LinkType) { throw "Unexpected APK staging directory: $resolved" }
        Remove-Item -Recurse -Force -LiteralPath $resolved
    }
    New-Item -ItemType Directory "$tmp\classes", "$tmp\dex", "$tmp\manifest" | Out-Null
    $java = @((Get-ChildItem "$root\android" -Filter *.java).FullName)
    # -parameters: JDK 21+ otherwise writes unnamed parameters for anonymous classes, and this d8 crashes on them
    Step { & "$env:JAVA_HOME\bin\javac.exe" --release 11 -parameters -classpath $jar -d "$tmp\classes" @java }
    $classes = @((Get-ChildItem -Recurse "$tmp\classes" -Filter *.class).FullName) # an array, or @classes splats characters
    $mode = if ($Debug) { '--debug' } else { '--release' }
    # d8.bat mangles Windows drive paths, so run the jar directly
    Step { & "$env:JAVA_HOME\bin\java.exe" -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 $mode --min-api 26 --lib $jar --output "$tmp\dex" @classes }

    Copy-Item "$out\medusa-remote-unaligned.apk" "$tmp\app.apk"
    Push-Location "$tmp\dex"
    try { Step { & "$bt\aapt.exe" add "$tmp\app.apk" classes.dex } } finally { Pop-Location }
    Step { python android/page-alignment/manifest.py "$out\AndroidManifest.xml" }
    # cargo-apk's manifest again, with the provider in it, compiled the same way and swapped in (as in build.sh)
    $manifest = [IO.File]::ReadAllText("$out\AndroidManifest.xml").Replace('</application>', [IO.File]::ReadAllText("$root\android\provider.xml") + '</application>')
    [IO.File]::WriteAllText("$tmp\AndroidManifest.xml", $manifest) # UTF-8 without a BOM, which aapt needs
    Step { & "$bt\aapt.exe" package -f -M "$tmp\AndroidManifest.xml" -S "$root\res" -I $jar -F "$tmp\manifest.apk" }
    Push-Location "$tmp\manifest"
    try {
        Step { & "$env:JAVA_HOME\bin\jar.exe" xf "$tmp\manifest.apk" AndroidManifest.xml }
        Step { & "$bt\aapt.exe" remove "$tmp\app.apk" AndroidManifest.xml }
        Step { & "$bt\aapt.exe" add "$tmp\app.apk" AndroidManifest.xml }
    } finally { Pop-Location }
    Step { & "$bt\zipalign.exe" -f -P 16 4 "$tmp\app.apk" "$tmp\aligned.apk" }
    Step { & "$bt\apksigner.bat" sign --ks $ks --ks-key-alias $alias --ks-pass env:MEDUSA_KS_PASS --out "$out\medusa-remote.apk" "$tmp\aligned.apk" }
    Step { & "$bt\apksigner.bat" verify --print-certs "$out\medusa-remote.apk" }
    Step { & "$bt\zipalign.exe" -c -P 16 4 "$out\medusa-remote.apk" }
    Step { python android/page-alignment/check.py "$out\medusa-remote.apk" }
    Write-Host "APK: $out\medusa-remote.apk"
} finally {
    Remove-Item Env:MEDUSA_KS_PASS, Env:CARGO_APK_RELEASE_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}
