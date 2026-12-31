param([Parameter(Mandatory)][string]$MobileRoot)
$ErrorActionPreference = 'Stop'

# whisper-rs-sys 0.15.0 checks its Windows host when selecting target linker flags.
# Override the exact locked crate for this cross-build while keeping the shared Cargo cache intact.
$work = Join-Path $MobileRoot 'target/android-windows-host'
$version = '0.15.0'
$crateName = "whisper-rs-sys-$version"
$source = Join-Path $work $crateName
$configDir = Join-Path $work '.cargo'
New-Item -ItemType Directory -Path $configDir -Force | Out-Null

if (-not (Test-Path "$source/.medusa-target-fix")) {
    cargo fetch --locked --target aarch64-linux-android --manifest-path "$MobileRoot/Cargo.toml" | Out-Host
    if ($LASTEXITCODE) { throw 'Could not fetch the locked Android Rust dependencies.' }
    $cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE '.cargo' }
    $archives = Get-ChildItem -LiteralPath "$cargoHome/registry/cache" -Directory
    $archive = $archives | ForEach-Object { Join-Path $_.FullName "$crateName.crate" } |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (-not $archive) { throw "Cargo did not cache $crateName." }

    $lockfile = Get-Content -LiteralPath "$MobileRoot/Cargo.lock" -Raw
    $locked = [regex]::Match($lockfile, '(?m)^name = "whisper-rs-sys"\r?\nversion = "0\.15\.0"\r?\nsource = "[^"]+"\r?\nchecksum = "([0-9a-f]{64})"')
    if (-not $locked.Success -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $locked.Groups[1].Value) {
        throw "The local $crateName archive does not match Cargo.lock."
    }

    tar.exe -xf $archive -C $work
    if ($LASTEXITCODE) { throw "Could not extract $crateName into the build directory." }
    $buildScript = Join-Path $source 'build.rs'
    $old = 'if cfg!(target_os = "windows") {' + "`n" + '        config.cxxflag("/utf-8");'
    $new = 'if target.contains("windows") {' + "`n" + '        config.cxxflag("/utf-8");'
    $text = [IO.File]::ReadAllText($buildScript).Replace("`r`n", "`n")
    if (-not $text.Contains($old)) { throw "Could not find the Windows host check in $crateName." }
    [IO.File]::WriteAllText($buildScript, $text.Replace($old, $new))
    Set-Content -LiteralPath "$source/.medusa-target-fix" -Value $version
}

$pathValue = $source.Replace('\', '/') | ConvertTo-Json -Compress
Set-Content -LiteralPath "$configDir/config.toml" -Value "paths = [$pathValue]"
Write-Output $work
