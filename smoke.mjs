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
        executablePath: join(
          process.cwd(),
          process.env.MEDUSA_BUILD_DIR || 'release',
          'win-unpacked/Medusa.exe',
        ),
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
  assert.equal(await main.locator('link[rel="icon"]').getAttribute('href'), 'medusa.svg')
  await main.locator('.welcome img').evaluate((img) => img.decode())
  const button = (name) => main.getByRole('button', { name, exact: true })
  const menu = async (label) => {
    await button('Show sidebar').click()
    await main.locator('aside').getByText(label, { exact: true }).click()
  }
  const fits = async () =>
    assert.deepEqual(
      await main.evaluate(() =>
        [...document.querySelectorAll('main, .body, dialog[open], .modal, .panel, aside')]
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => n.className || n.tagName),
      ),
      [],
    )
  const snap = async (name) => {
    // JS animations continue through Playwright's CSS animation suppression.
    await main.waitForFunction(() =>
      [...document.querySelectorAll('.suggestions button, .worker, .modal')].every(
        (el) => getComputedStyle(el).opacity === '1',
      ),
    )
    await main.screenshot({ path: 'dist/' + name + '.png', scale: 'css', animations: 'disabled' })
  }
  await main.setViewportSize({ width: 390, height: 810 })
  await main.locator('aside').waitFor({ state: 'hidden' })
  await snap('preview')
  assert.equal(await main.locator('header').evaluate((el) => getComputedStyle(el).color), 'rgb(27, 26, 23)')
  assert.equal(
    await main
      .locator('.suggestions button')
      .first()
      .evaluate((el) => getComputedStyle(el).opacity),
    '1',
  )
  await button('Build a feature').click()
  assert.match(await main.getByLabel('Task for your agents').inputValue(), /Build a feature/)
  await main.keyboard.press('Enter')
  await main.getByRole('dialog', { name: 'Confirm run' }).waitFor()
  await fits()
  await main.keyboard.press('Escape')
  await button('New task').click()
  await button('More options').click()
  await main.getByRole('menuitem', { name: 'Switch to dark mode' }).click()
  await snap('night')
  await main.emulateMedia({ reducedMotion: 'reduce' })
  await button('More options').click()
  await main.getByRole('menu', { name: 'More options' }).waitFor()
  await main.keyboard.press('Escape')
  assert.equal(await main.getByRole('menu').count(), 0)
  assert.equal(await main.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'More options')
  await button('More options').click()
  await main.getByRole('menuitem', { name: 'Switch to light mode' }).click()
  await main.setViewportSize({ width: 320, height: 540 })
  await fits()
  for (const label of ['Agents', 'Review', 'Intelligence', 'Accounts', 'Tasks']) {
    await menu(label)
    if (label === 'Agents') {
      assert.equal(await main.locator('.worker').count(), 4)
      assert.equal(await main.evaluate(() => document.getAnimations().length), 0)
      await snap('agents-preview')
    }
    await fits()
    assert.equal(await main.locator('h1').textContent(), label === 'Tasks' ? 'What should your agents work on?' : label)
  }
  await main.emulateMedia({ reducedMotion: 'no-preference' })
  await button('Run settings').click()
  await main.getByLabel('Max workers').selectOption('2')
  await fits()
  await main.getByText('Use for next run').click()
  await button('More options').click()
  await main.getByText('2 workers').waitFor()
  await main.keyboard.press('Escape')
  // Edits dismissed with Escape are dropped, not applied.
  await main.keyboard.press('Escape')
  await button('Run settings').click()
  await main.getByLabel('Max workers').selectOption('1')
  await main.keyboard.press('Escape')
  await button('More options').click()
  await main.getByText('2 workers').waitFor()
  await main.getByRole('menuitem', { name: 'Account usage' }).click()
  await fits()
  assert.equal(await main.locator('.accounts .account').count(), 5)
  const tray = app.windows().find((w) => w.url().endsWith('#tray'))
  await tray.locator('.tray h2 img[src="medusa.svg"]').evaluate((img) => img.decode())
  assert.equal(await tray.locator('.account').count(), 5)
  await main.keyboard.press('Escape')
  await app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.shift()] })
    },
    [shared],
  )
  await main.setViewportSize({ width: 1280, height: 800 })
  await main.locator('aside').waitFor()
  await main.locator('aside').getByText('Agents', { exact: true }).click()
  await main.locator('.worker').first().waitFor()
  assert.equal(await main.locator('dialog[open]').count(), 0)
  await main.locator('aside').getByText('Tasks', { exact: true }).click()
  await snap('desktop-preview')
  await button('Settings').click()
  await button('Dark').click()
  await snap('warm-dark')
  await button('Grove').click()
  await snap('grove-dark')
  // The selected palette keeps the --press fill, even under the pointer.
  assert.equal(await button('Grove').getAttribute('aria-pressed'), 'true')
  assert.equal(
    await button('Grove').evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgba(255, 255, 255, 0.08)',
  )
  await main.getByLabel('Show task suggestions').uncheck()
  await main.reload()
  await main.locator('aside').waitFor()
  assert.equal(await main.locator('html').getAttribute('data-palette'), 'grove')
  assert.equal(await main.locator('.suggestions').count(), 0)
  await button('Settings').click()
  await main.getByLabel('Show task suggestions').check()
  assert.equal(await main.locator('html').getAttribute('data-theme'), 'dark')
  assert.equal(await tray.locator('html').getAttribute('data-palette'), 'grove')
  await button('Light').click()
  await button('Warm').click()
  await main.getByLabel('Enter opens run review').uncheck()
  await main.getByLabel('Task for your agents').fill('Draft')
  await main.getByLabel('Task for your agents').press('Enter')
  assert.equal(await main.getByLabel('Task for your agents').inputValue(), 'Draft\n')
  await main.getByLabel('Task for your agents').press('Control+Enter')
  await main.getByRole('dialog', { name: 'Confirm run' }).waitFor()
  await main.keyboard.press('Escape')
  await main.getByLabel('Enter opens run review').check()
  await snap('settings-preview')
  await button('Back to menu').click()
  await fits()
  await main.setViewportSize({ width: 390, height: 810 })
  await menu('Team workspace')
  await main.locator('.team code').first().waitFor()
  await main.getByText('Choose folder and create').click()
  await main
    .getByText('Workspace owner')
    .waitFor()
    .catch(async (err) => {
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
  await main.getByText('Sign and send to owner').click()
  await main.getByText('Sync workspace').click()
  await main.getByText('Assess with Astra Low').waitFor()
  await fits()
  await snap('team-preview')
  console.log('Encrypted project key, signed task submission and owner queue passed')
  console.log('Desktop navigation, popup, four worker cards, run overrides and tray passed')
} finally {
  await app.close()
}
