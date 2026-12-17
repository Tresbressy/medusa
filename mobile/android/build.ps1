# Builds the APK: cargo-apk (native lib + manifest), then adds android/MedusaActivity.java as classes.dex,
# zipaligns and signs again (cargo-apk cannot compile Java).
#   powershell -ExecutionPolicy Bypass -File android\build.ps1           release, signed with D:\Android\medusa-release.jks
#   powershell -ExecutionPolicy Bypass -File android\build.ps1 -Debug    debug, signed with the SDK debug key
param([switch]$Debug)
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = 'D:\Android\Sdk' }
if (-not $env:ANDROID_NDK_ROOT) { $env:ANDROID_NDK_ROOT = "$env:ANDROID_HOME\ndk\27.2.12479018" }
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = 'C:\Program Files\Java\jdk-25.0.3' }
$bt = "$env:ANDROID_HOME\build-tools\34.0.0"
$jar = "$env:ANDROID_HOME\platforms\android-34\android.jar"

# runs a native command, stops on a non-zero exit (a script block, so PowerShell passes --flags through untouched)
function Step([scriptblock]$cmd) {
    & $cmd
    if ($LASTEXITCODE) { throw "failed ($LASTEXITCODE): $cmd" }
}

if ($Debug) {
    $profileDir, $cargoFlags = 'debug', @()
    $ks, $alias, $env:MEDUSA_KS_PASS = "$env:USERPROFILE\.android\debug.keystore", 'androiddebugkey', 'android'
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
    Step { cargo apk build --lib @cargoFlags }

    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    New-Item -ItemType Directory "$tmp\classes", "$tmp\dex" | Out-Null
    # -parameters: JDK 21+ otherwise writes unnamed parameters for anonymous classes, and this d8 crashes on them
    Step { & "$env:JAVA_HOME\bin\javac.exe" --release 11 -parameters -classpath $jar -d "$tmp\classes" "$root\android\MedusaActivity.java" }
    $classes = @((Get-ChildItem -Recurse "$tmp\classes" -Filter *.class).FullName) # an array, or @classes splats characters
    $mode = if ($Debug) { '--debug' } else { '--release' }
    # d8.bat mangles Windows drive paths, so run the jar directly
    Step { & "$env:JAVA_HOME\bin\java.exe" -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 $mode --min-api 26 --lib $jar --output "$tmp\dex" @classes }

    Copy-Item "$out\medusa-remote-unaligned.apk" "$tmp\app.apk"
    Push-Location "$tmp\dex"
    try { Step { & "$bt\aapt.exe" add "$tmp\app.apk" classes.dex } } finally { Pop-Location }
    Step { & "$bt\zipalign.exe" -f -p 4 "$tmp\app.apk" "$tmp\aligned.apk" }
    Step { & "$bt\apksigner.bat" sign --ks $ks --ks-key-alias $alias --ks-pass env:MEDUSA_KS_PASS --out "$out\medusa-remote.apk" "$tmp\aligned.apk" }
    Step { & "$bt\apksigner.bat" verify --print-certs "$out\medusa-remote.apk" }
    Write-Host "APK: $out\medusa-remote.apk"
} finally {
    Remove-Item Env:MEDUSA_KS_PASS, Env:CARGO_APK_RELEASE_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}
