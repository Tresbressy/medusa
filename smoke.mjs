import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
const temp = mkdtempSync(join(tmpdir(), 'medusa-smoke-'))
const repo = join(temp, 'repo'),
  shared = join(temp, 'share')
mkdirSync(shared)
const legacy = new DatabaseSync(join(temp, 'nexus.sqlite'))
legacy.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT)')
legacy.prepare('INSERT INTO projects VALUES(?,?)').run('last', JSON.stringify(repo))
legacy.close()
execFileSync('git', ['init', '-q', repo])
execFileSync(
  'git',
  ['-c', 'user.name=test', '-c', 'user.email=test@localhost', 'commit', '--allow-empty', '-m', 'start'],
  { cwd: repo },
)
const app = await electron.launch({
  ...(process.argv.includes('--packaged')
    ? {
        executablePath: join(process.cwd(), 'release/win-unpacked/Medusa.exe'),
        args: ['--user-data-dir=' + temp],
      }
    : { args: ['.'] }),
  env: { ...process.env, MEDUSA_ORG_OPENAI_KEY: '', MEDUSA_ORG_ANTHROPIC_KEY: '', MEDUSA_SMOKE: temp },
  timeout: 20000,
})
try {
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 10000 })
  await Promise.all(app.windows().map((w) => w.waitForURL(/index\.html/, { timeout: 10000 })))
  const main = app.windows().find((w) => !w.url().endsWith('#tray'))
  main.on('pageerror', (e) => console.error(e))
  main.setDefaultTimeout(10000)
  await main.locator('h1').waitFor()
  assert.equal(await main.title(), 'Medusa')
  assert.equal(await main.locator('.repo').innerText(), 'repo')
  assert.match(await main.locator('.brand').innerText(), /Medusa/)
  assert.equal(await main.locator('.worker').count(), 4)
  await main.screenshot({ path: 'dist/preview.png' })
  for (const label of ['Agents', 'Review', 'Intelligence', 'Accounts', 'Command center']) {
    await main.locator('aside').getByText(label, { exact: true }).click()
    assert.equal(await main.locator('h1').innerText(), label)
  }
  await main.getByText('Run settings').click()
  await main.getByLabel('Max workers').selectOption('2')
  await main.getByText('Apply once').click()
  await main.getByText('2 workers').waitFor()
  await main.getByText('Usage', { exact: true }).click()
  assert.equal(await main.locator('.modal .account').count(), 5)
  const tray = app.windows().find((w) => w.url().endsWith('#tray'))
  assert.equal(await tray.locator('.account').count(), 5)
  await main.keyboard.press('Escape')
  await app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.shift()] })
    },
    [shared],
  )
  await main.locator('aside').getByText('Team workspace').click()
  await main.locator('.team code').first().waitFor()
  await main.getByText('Create workspace').click()
  await main.getByText('Workspace owner').waitFor().catch(async err => {
    console.error(await main.locator('.notice').allTextContents())
    throw err
  })
  await main.getByText(/Organization keys/).click()
  await main.getByLabel('OpenAI API key').fill('dummy-key-for-storage-only')
  await main.getByText('Save on this PC').click()
  await main.getByText(/OpenAI configured/).waitFor()
  await main.getByText('Clear local keys').click()
  await main.getByText(/OpenAI missing/).waitFor()
  await main.getByText(/Organization keys/).click()
  await main.locator('.team textarea').last().fill('Add a test')
  await main.getByText('Sign & submit').click()
  await main.getByText('Sync workspace').click()
  await main.getByText('Assess with Astra Low').waitFor()
  await main.screenshot({ path: 'dist/team-preview.png' })
  console.log('Encrypted project key, signed task submission and owner queue passed')
  console.log('Desktop navigation, popup, four worker cards, run overrides and tray passed')
} finally {
  await app.close()
}
