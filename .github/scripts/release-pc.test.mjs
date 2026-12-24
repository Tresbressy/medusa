import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./release-pc.mjs', import.meta.url))
const skip = process.platform === 'win32' // the stand-ins are shell scripts

// A small repository with its own "GitHub" (a bare one), and stand-ins for gh, npm, npx and cargo that log their calls.
const setup = (t, { feed = 'false true true', fail = '' } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'medusa-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bin = join(dir, 'bin')
  const repo = join(dir, 'repo')
  const log = join(dir, 'log')
  mkdirSync(bin)
  writeFileSync(join(dir, 'fake.mjs'), `
    import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
    const [, , name, ...args] = process.argv
    const line = [name, ...args].join(' ')
    appendFileSync(${JSON.stringify(log)}, line + (process.env.GH_TOKEN ? ' [token]' : '') + '\\n')
    if (line === 'gh auth token') console.log('from-gh')
    if (line.startsWith('gh api repos/agnsha/medusa-releases')) console.log(${JSON.stringify(feed)})
    if (line.startsWith('gh api repos/Tresbressy/medusa')) console.log('true')
    if (line.startsWith('npm version')) writeFileSync('package.json', readFileSync('package.json', 'utf8').replace(/\\d+\\.\\d+\\.\\d+/, args[1]))
    if (${JSON.stringify(fail)} && line === ${JSON.stringify(fail)} && !existsSync(${JSON.stringify(join(dir, 'fixed'))})) process.exit(1)
    if (line === 'npm run release') {
      const v = JSON.parse(readFileSync('package.json', 'utf8')).version
      mkdirSync('release', { recursive: true })
      for (const f of ['Medusa-Setup-1.0.0.exe', 'Medusa-Setup-' + v + '.exe', 'Medusa-Setup-' + v + '.exe.blockmap', 'latest.yml']) writeFileSync('release/' + f, 'x')
    }
  `)
  for (const name of ['gh', 'npm', 'npx', 'cargo']) {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'fake.mjs')}" ${name} "$@"\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout.trim()
  }
  mkdirSync(repo)
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Sam')
  git('config', 'user.email', 'sam@example.com')
  writeFileSync(join(repo, 'package.json'), '{ "version": "1.2.1" }\n')
  writeFileSync(join(repo, '.release-please-manifest.json'), '{ ".": "1.2.1" }\n')
  writeFileSync(join(repo, 'CHANGELOG.md'), '# Changelog\n\n## Unreleased\n\nNew things.\n\n## 1.2.1 (19 December 2026)\n')
  writeFileSync(join(repo, 'verify.mjs'), '')
  writeFileSync(join(repo, '.gitignore'), 'release\n')
  git('add', '-A')
  git('commit', '-qm', 'Start')
  spawnSync('git', ['init', '-q', '--bare', join(dir, 'origin')])
  git('remote', 'add', 'origin', join(dir, 'origin'))
  git('push', '-q', 'origin', 'main')
  const run = (args, input = '') => {
    rmSync(log, { force: true })
    const r = spawnSync(process.execPath, [script, ...args], { cwd: repo, input, encoding: 'utf8', env: { ...process.env, GH_TOKEN: '', MEDUSA_RELEASE_TEST: '1', PATH: bin + delimiter + process.env.PATH } })
    return { ...r, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] }
  }
  return { dir, repo, git, run, file: (f) => readFileSync(join(repo, f), 'utf8') }
}

test('without a version it tests and builds, and changes and publishes nothing', { skip }, (t) => {
  const { run, git } = setup(t)
  const { status, calls, stderr } = run([])
  assert.equal(status, 0, stderr)
  assert.ok(calls.includes('npm run package'))
  assert.ok(!calls.some((c) => c.startsWith('gh') || c === 'npm run release'))
  assert.equal(git('tag'), '')
})

test('publishes after the version is typed again: changelog, version, signed-off commit, tag and checksums', { skip }, (t) => {
  const { run, git, file } = setup(t)
  const { status, calls, stderr } = run(['1.3.0'], '1.3.0\n')
  assert.equal(status, 0, stderr)
  assert.match(file('CHANGELOG.md'), /## Unreleased\n\n## 1\.3\.0 \(\d+ \w+ \d{4}\)\n\nNew things\.\n\n## 1\.2\.1/)
  assert.equal(file('.release-please-manifest.json'), '{ ".": "1.3.0" }\n')
  assert.match(git('log', '-1', '--format=%B'), /^chore: release Medusa 1\.3\.0\n\nSigned-off-by: Sam <sam@example\.com>$/)
  assert.equal(git('rev-parse', 'HEAD'), git('ls-remote', 'origin', 'refs/tags/v1.3.0').split('\t')[0])
  assert.equal(git('rev-parse', 'HEAD'), git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0])
  assert.ok(calls.includes('npm run release [token]')) // and no other step gets it
  assert.equal(calls.filter((c) => c.endsWith('[token]')).length, 1)
  assert.deepEqual(file('release/SHA256SUMS').trim().split('\n').map((l) => l.replace(/^[0-9a-f]{64}  /, '')), ['Medusa-Setup-1.3.0.exe', 'Medusa-Setup-1.3.0.exe.blockmap', 'latest.yml'])
  assert.ok(calls.some((c) => c.startsWith('gh release upload v1.3.0')))
})

test('any other answer stops before anything changes', { skip }, (t) => {
  for (const answer of ['', 'yes\n', '1.2.1\n']) {
    const { run, git } = setup(t)
    assert.notEqual(run(['1.3.0'], answer).status, 0)
    assert.equal(git('status', '--porcelain') + git('tag'), '')
  }
})

test('the same command carries on when publishing failed after the tag', { skip }, (t) => {
  const { dir, run, git } = setup(t, { fail: 'npm run release' })
  const first = run(['1.3.0'], '1.3.0\n')
  assert.equal(first.status, 1)
  assert.match(first.stderr, /run the same command again/)
  const at = git('rev-parse', 'HEAD')
  writeFileSync(join(dir, 'fixed'), '')
  const second = run(['1.3.0'], '1.3.0\n')
  assert.equal(second.status, 0, second.stderr)
  assert.equal(git('rev-parse', 'HEAD'), at)
})

test('stops early, before the long part, when something is in the way', { skip }, (t) => {
  const stops = (options, version, why, before = () => {}) => {
    const s = setup(t, options)
    before(s)
    const { status, stderr, calls } = s.run([version], version + '\n')
    assert.equal(status, 1)
    assert.match(stderr, why)
    assert.ok(!calls.includes('npm ci'))
  }
  stops({}, '1.2.0', /only moves forward/)
  stops({}, '1.3', /isn't a version/)
  stops({ feed: 'true true true' }, '1.3.0', /is private/)
  stops({ feed: 'false false true' }, '1.3.0', /can't write/)
  stops({ feed: 'false true false' }, '1.3.0', /is empty/)
  stops({}, '1.3.0', /uncommitted/, ({ repo }) => writeFileSync(join(repo, 'new'), ''))
  stops({}, '1.3.0', /differs from GitHub/, ({ git }) => git('commit', '-q', '--allow-empty', '-m', 'Local'))
  stops({}, '1.3.0', /already tagged/, ({ git }) => git('push', '-q', 'origin', 'HEAD:refs/tags/v1.3.0'))
  stops({}, '1.3.0', /nothing under "Unreleased"/, ({ repo, git }) => {
    writeFileSync(join(repo, 'CHANGELOG.md'), '# Changelog\n\n## Unreleased\n\n## 1.2.1 (19 December 2026)\n')
    git('commit', '-qam', 'Empty')
    git('push', '-q', 'origin', 'main')
  })
})
