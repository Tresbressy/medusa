// One command that checks everything: `npm run verify` (or `node verify.mjs`).
// Desktop: typecheck, Rust lint and tests for the team service and voice typing, every vitest suite, the production bundle.
// Phone: Rust lint, unit tests, release build, the mock server's API contract, and the
// phone's network code against the desktop's own server.
// Exits non-zero when any step fails and prints a summary. `--only desktop` or `--only phone` runs one app.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, copyFileSync, symlinkSync, rmSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { tmpdir } from 'node:os'

const root = import.meta.dirname
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : ''
const win = process.platform === 'win32'
const env = { ...process.env, CARGO_TERM_COLOR: 'always', FORCE_COLOR: '1' }

// The desktop app is Windows-only and calls git.exe and medusa-team.exe by name. Elsewhere (CI on Linux,
// a Mac) point those names at the real tools so the same tests run; nothing changes on Windows.
if (!win) {
  const bin = join(tmpdir(), 'medusa-verify-bin')
  rmSync(bin, { recursive: true, force: true })
  mkdirSync(bin, { recursive: true })
  const git = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  if (git) symlinkSync(git, join(bin, 'git.exe'))
  env.PATH = bin + delimiter + env.PATH
}

const steps = []
const step = (app, name, cmd, args, cwd = root, after) => steps.push({ app, name, cmd, args, cwd, after })
const npx = (...args) => [win ? 'npx.cmd' : 'npx', args]
const team = join(root, 'team', 'Cargo.toml')
const phone = join(root, 'mobile', 'Cargo.toml')
const hear = join(root, 'hear', 'Cargo.toml')

step('desktop', 'Typecheck (tsc --strict)', ...npx('tsc'))
step('desktop', 'Team service lint (clippy)', 'cargo', ['clippy', '--locked', '--manifest-path', team, '--all-targets', '--', '-D', 'warnings'])
step('desktop', 'Team service build', 'cargo', ['build', '--locked', '--release', '--manifest-path', team], root, () => {
  const built = join(root, 'team', 'target', 'release', 'medusa-team')
  if (!win && existsSync(built)) copyFileSync(built, built + '.exe')
})
step('desktop', 'Team service tests', 'cargo', ['test', '--locked', '--release', '--manifest-path', team])
step('desktop', 'Voice typing lint (clippy)', 'cargo', ['clippy', '--locked', '--manifest-path', hear, '--all-targets', '--', '-D', 'warnings'])
step('desktop', 'Voice typing tests', 'cargo', ['test', '--locked', '--release', '--manifest-path', hear])
step('desktop', 'Voice typing build', 'cargo', ['build', '--locked', '--release', '--manifest-path', hear])
step('desktop', 'Desktop tests (vitest)', ...npx('vitest', 'run', 'tests', '--testTimeout=30000'))
step('desktop', 'Desktop bundle (build.mjs)', process.execPath, ['build.mjs'])
step('website', 'Website tests (node:test)', process.execPath, ['--test', 'website/server.test.mjs'])
step('website', 'Launch metrics tests (node:test)', process.execPath, ['--test', '.github/scripts/metrics.test.mjs'])
step('phone', 'Phone lint (clippy)', 'cargo', ['clippy', '--locked', '--manifest-path', phone, '--all-targets', '--', '-D', 'warnings'])
// The Android glue (JNI, haptics, deep links) only compiles for Android. Type-check it when the target is
// installed (`rustup target add aarch64-linux-android`) and the Android NDK is too: the encrypted link's crypto
// (ring) is partly C and assembly, so the check needs the NDK's compiler. The APK itself needs the whole SDK.
const targets = spawnSync('rustup', ['target', 'list', '--installed'], { encoding: 'utf8' }).stdout || ''
function androidClang() {
  const { ANDROID_NDK_ROOT, ANDROID_NDK_HOME, ANDROID_NDK_LATEST_HOME, ANDROID_NDK } = process.env
  const host = { win32: 'windows-x86_64', darwin: 'darwin-x86_64' }[process.platform] ?? 'linux-x86_64'
  for (const ndk of [ANDROID_NDK_ROOT, ANDROID_NDK_HOME, ANDROID_NDK_LATEST_HOME, ANDROID_NDK]) {
    const bin = ndk && join(ndk, 'toolchains', 'llvm', 'prebuilt', host, 'bin')
    const [clang, ar] = bin ? [join(bin, 'clang' + (win ? '.exe' : '')), join(bin, 'llvm-ar' + (win ? '.exe' : ''))] : []
    if (clang && existsSync(clang)) return { clang, ar }
  }
}
const ndk = androidClang()
if (targets.includes('aarch64-linux-android') && !ndk) console.log('Phone Android check skipped: set ANDROID_NDK_ROOT to your Android NDK to run it.')
if (targets.includes('aarch64-linux-android') && ndk) {
  // `--target` carries the oldest Android version the app supports, as android/build.sh does.
  Object.assign(env, { CC_aarch64_linux_android: ndk.clang, AR_aarch64_linux_android: ndk.ar, CFLAGS_aarch64_linux_android: '--target=aarch64-linux-android26' })
  step('phone', 'Phone Android check', 'cargo', ['clippy', '--locked', '--manifest-path', phone, '--lib', '--target', 'aarch64-linux-android', '--', '-D', 'warnings'])
}
step('phone', 'Phone tests', 'cargo', ['test', '--locked', '--manifest-path', phone])
step('phone', 'Phone API contract (mock server)', process.execPath, ['mobile/contract.mjs'])
step('phone', 'Phone link (phone against the PC\'s server)', process.execPath, ['mobile/link.mjs'])
step('phone', 'Phone release build', 'cargo', ['build', '--locked', '--release', '--manifest-path', phone], root, () => {
  const exe = join(root, 'mobile', 'target', 'release', win ? 'medusa-desktop.exe' : 'medusa-desktop')
  if (existsSync(exe)) return `binary ${(statSync(exe).size / 1048576).toFixed(1)} MB`
})

const results = []
for (const s of steps) {
  if (only && s.app !== only) continue
  console.log(`\n\x1b[1m▶ ${s.app}: ${s.name}\x1b[0m`)
  const started = Date.now()
  // npx.cmd is a batch file: Node only runs those through a shell on Windows.
  const r = spawnSync(s.cmd, s.args, { cwd: s.cwd, env, stdio: 'inherit', shell: win && s.cmd.endsWith('.cmd') })
  const ok = r.status === 0
  const note = ok && s.after ? s.after() : ''
  results.push({ ...s, ok, secs: ((Date.now() - started) / 1000).toFixed(1), note })
  if (!ok) console.log(`\x1b[31m✗ ${s.name} failed (exit ${r.status ?? r.error?.message})\x1b[0m`)
}

console.log('\n\x1b[1mVerify summary\x1b[0m')
for (const r of results)
  console.log(`${r.ok ? '\x1b[32m✓' : '\x1b[31m✗'}\x1b[0m ${r.app.padEnd(8)} ${r.name.padEnd(36)} ${r.secs.padStart(6)} s ${r.note || ''}`)
const failed = results.filter((r) => !r.ok).length
console.log(failed ? `\x1b[31m${failed} step(s) failed\x1b[0m` : '\x1b[32mAll checks passed\x1b[0m')
process.exit(failed ? 1 : 0)
