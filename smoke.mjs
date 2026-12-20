import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
// Real flows run against a throwaway profile and a temporary Git repository. Synthetic runs are injected into the
// renderer through the existing `state` event; nothing here starts a provider call, merges, pauses or cancels one.
const temp = mkdtempSync(join(tmpdir(), 'medusa-smoke-'))
const repo = join(temp, 'repo'),
  shared = join(temp, 'share')
mkdirSync(shared)
mkdirSync('dist', { recursive: true })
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
const errors = []
let main
let raw = false
const step = async (name, fn) => {
  try {
    await fn()
  } catch (err) {
    console.error('FAIL ' + name)
    await main?.screenshot({ path: 'dist/FAIL-' + name.replace(/\W+/g, '-').slice(0, 40) + '.png' }).catch(() => {})
    throw err
  }
  console.log('ok   ' + name)
}
try {
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 10000 })
  await Promise.all(app.windows().map((w) => w.waitForURL(/index\.html/, { timeout: 10000 })))
  main = app.windows().find((w) => !w.url().endsWith('#tray'))
  // Someone using this PC may click the test window; Windows drops that input, while Playwright's still arrives.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setEnabled(false)))
  // A click or key lands, then its movement ends, before the next line looks. `raw` steps interrupt on purpose.
  const still = () => raw || main.waitForFunction(() => !document.documentElement.dataset.look)
  const proto = Object.getPrototypeOf(main.locator('body'))
  const { click } = proto
  proto.click = async function (...a) {
    await click.apply(this, a)
    if (this.page() === main) await still()
  }
  const press = main.keyboard.press.bind(main.keyboard)
  main.keyboard.press = async (...a) => {
    await press(...a)
    await still()
  }
  const tray = app.windows().find((w) => w.url().endsWith('#tray'))
  for (const w of [main, tray]) w.on('pageerror', (e) => errors.push(e.message))
  main.setDefaultTimeout(10000)
  await main.locator('h1').waitFor()

  const button = (name) => main.getByRole('button', { name, exact: true })
  const task = main.getByLabel('Task for your agents')
  const greetingRe = /^Good (morning|afternoon|evening)$/
  const side = (n) => main.locator('aside .pages button', { hasText: n })
  // A sidebar destination, opening the overlay first on a narrow window.
  const place = async (n) => {
    if (!(await main.locator('aside').count())) await button('Show sidebar').click()
    await side(n).click()
  }
  const row = (name) => main.locator('.body').getByRole('button', { name: new RegExp('^' + name) })
  const more = async (item) => {
    await button('More options').click()
    await main.getByRole('menuitem', { name: item, exact: true }).click()
  }
  const palette = async (label, exact = true) => {
    await main.keyboard.press('Control+k')
    await main.locator('.palette-input').fill(label)
    await main.getByRole('option', { exact, name: exact ? label : new RegExp('^' + label) }).first().click()
  }
  const focusIs = () =>
    main.evaluate(
      () =>
        document.activeElement?.dataset.runId ||
        document.activeElement?.getAttribute('aria-label') ||
        document.activeElement?.className ||
        document.activeElement?.tagName,
    )
  const fits = async () =>
    assert.deepEqual(
      await main.evaluate(() =>
        [
          ...document.querySelectorAll(
            'main, header, .body, .stage, dialog[open], .modal, .panel, aside, .project, .dock, .composer, .run-view, .run-plan, .run-activity, .row-link, .group',
          ),
        ]
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => n.className || n.tagName),
      ),
      [],
    )
  // Nothing left from a run transition: one page region, the run layer gone or at rest, no inline motion styles.
  const rested = () =>
    main.evaluate(() => ({
      layers: document.querySelectorAll('.run-layer').length,
      bodies: document.querySelectorAll('.body').length,
      styled: [...document.querySelectorAll('.stage > *, .run-layer, main, aside')]
        .map((n) => n.getAttribute('style') || '')
        .join(''),
      leftover: [...document.querySelectorAll('[style*="transform"], [style*="opacity"], [style*="clip-path"], [style*="will-change"]')].filter((n) => !n.matches('.nav-pill')).map((n) => n.className + ':' + n.getAttribute('style')).join('|'),
      inertMain: document.querySelector('main').inert,
    }))
  const running = () =>
    main.evaluate(() =>
      document.getAnimations().map((a) => [a.constructor.name, a.animationName ?? a.transitionProperty, a.playState, a.effect?.target?.outerHTML.slice(0, 90), a.effect?.pseudoElement, a.effect?.getTiming().duration].join(' ')),
    )
  const rest = async () => {
    await main.waitForTimeout(60)
    await main.waitForFunction(
      () =>
        !document.documentElement.dataset.look &&
        document.querySelectorAll('.body').length <= 1 &&
        [...document.querySelectorAll('.stage > *')].every((n) => !n.getAttribute('style')),
    )
  }
  const snap = async (name) => {
    // JS animations continue through Playwright's CSS animation suppression.
    await main.waitForFunction(() =>
      [...document.querySelectorAll('.suggestions button, .worker, .modal, .body, .run-layer')].every(
        (el) => getComputedStyle(el).opacity === '1',
      ),
    )
    await rest()
    await main.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    await main.screenshot({ path: 'dist/' + name + '.png', scale: 'css', animations: 'disabled' })
  }
  const theme = (w) => w.evaluate(() => document.documentElement.dataset.theme)

  // ---- Real flows: legacy migration, window chrome, theme, 320 px stress, accounts, preferences, Team ----
  await step('legacy project opens, Chat Home, icon', async () => {
    await main.setViewportSize({ width: 390, height: 810 })
    await main.locator('aside').waitFor({ state: 'hidden' })
    assert.equal(await main.title(), 'Medusa')
    assert.equal(await main.locator('.project b').innerText(), 'repo')
    assert.equal(await main.locator('.project small').innerText(), 'Idle')
    assert.equal(await main.locator('link[rel="icon"]').getAttribute('href'), 'medusa.svg')
    assert.equal(await main.locator('.drawn-mark path').count(), 4)
    assert.match(await main.locator('h1').innerText(), greetingRe)
    assert.equal(await main.locator('p.ask').innerText(), 'What should your agents work on?')
    await snap('preview')
    assert.equal(await theme(main), 'dark')
    assert.equal(await main.locator('header').evaluate((el) => getComputedStyle(el).color), 'rgb(255, 255, 255)')
    assert.equal(
      await main.locator('.suggestions button').first().evaluate((el) => getComputedStyle(el).opacity),
      '1',
    )
  })
  await step('starter, Enter opens Confirm run, never started here', async () => {
    await button('Build a feature').click()
    assert.match(await task.inputValue(), /Build a feature/)
    await main.keyboard.press('Enter')
    await main.getByRole('dialog', { name: 'Confirm run' }).waitFor()
    await fits()
    await snap('confirm-preview')
    await main.keyboard.press('Escape')
    assert.equal(await main.locator('dialog[open]').count(), 0)
    await button('New run').click()
    assert.equal(await task.inputValue(), '')
  })
  await step('composer picks, reviews and removes text and binary files', async () => {
    const note = join(temp, 'requirements.md')
    const log = join(temp, 'sample.log')
    const binary = join(temp, 'reference.png')
    const missing = join(temp, 'missing.pdf')
    writeFileSync(note, 'Reference details\n')
    writeFileSync(log, 'A log line\n'.repeat(70000))
    writeFileSync(binary, Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGWQAAAAASUVORK5CYII=',
      'base64',
    ))
    await app.evaluate(({ dialog }, selections) => {
      const original = dialog.showOpenDialog
      dialog.showOpenDialog = async (...args) => {
        if (args[1]?.title !== 'Add files') return original.apply(dialog, args)
        const filePaths = selections.shift() ?? []
        if (!selections.length) dialog.showOpenDialog = original
        return { canceled: !filePaths.length, filePaths }
      }
    }, [[note, log, binary], [], [missing]])
    const pick = async () => {
      await button('Task tools').click()
      const addFile = main.getByRole('menuitem', { name: 'Add file', exact: true })
      assert.equal(await addFile.locator('svg.lucide-paperclip').count(), 1)
      await addFile.click()
    }
    const files = main.locator('.composer').getByRole('list', { name: 'Attached files' })
    await task.fill('Review the reference')
    await pick()
    await files.getByText('requirements.md').waitFor()
    await files.getByText('sample.log').waitFor()
    await files.getByText('reference.png').waitFor()
    assert.match(await files.locator('.attachment-preview').nth(1).textContent(), /A log line/)
    assert.equal(await files.locator('.attachment-preview').last().locator('svg.lucide-file').count(), 1)
    await snap('composer-attachments')
    await pick()
    assert.equal(await files.getByRole('listitem').count(), 3)
    await pick()
    await main.getByRole('button', { name: 'Could not add missing.pdf' }).click()
    assert.equal(await files.getByRole('listitem').count(), 3)
    await button('Remove sample.log').click()
    assert.equal(await files.getByRole('listitem').count(), 2)
    assert.equal(await task.inputValue(), 'Review the reference')
    await button('Review and start run').click()
    const confirm = main.getByRole('dialog', { name: 'Confirm run' })
    await confirm.getByText('requirements.md').waitFor()
    assert.equal(await confirm.getByText('reference.png').count(), 1)
    assert.equal(await confirm.getByText('sample.log').count(), 0)
    await main.keyboard.press('Escape')
    await button('New run').click()
    await files.waitFor({ state: 'detached' })
  })
  await step('light then dark mode, main and tray agree', async () => {
    await more('Switch to light mode')
    assert.equal(await theme(main), 'light')
    await tray.waitForFunction(() => document.documentElement.dataset.theme === 'light')
    await more('Switch to dark mode')
    assert.equal(await theme(main), 'dark')
    await tray.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
    assert.equal(await tray.locator('html').getAttribute('data-palette'), 'medusa')
    await snap('night')
  })
  await step('More menu closes on Escape and returns focus', async () => {
    await main.emulateMedia({ reducedMotion: 'reduce' })
    await button('More options').click()
    await main.getByRole('menu', { name: 'More options' }).waitFor()
    await main.keyboard.press('Escape')
    assert.equal(await main.getByRole('menu').count(), 0)
    assert.equal(await focusIs(), 'More options')
    // From anywhere: focus moved off the list (a click on empty page) still closes it on Escape, back to its button.
    await button('More options').click()
    await main.getByRole('menu', { name: 'More options' }).waitFor()
    await main.evaluate(() => (document.activeElement)?.blur())
    await main.keyboard.press('Escape')
    assert.equal(await main.getByRole('menu').count(), 0)
    assert.equal(await focusIs(), 'More options')
    await more('Switch to light mode')
  })
  await step('320 px: every destination fits, four worker cards', async () => {
    await main.setViewportSize({ width: 320, height: 540 })
    await fits()
    for (const [item, heading] of [
      ['Agents', 'Agents'],
      ['Outputs', 'Outputs'],
      ['Intelligence', 'Intelligence'],
      ['Account usage', 'Accounts'],
      ['History', 'History'],
      ['Desktop', 'Desktop'],
      ['Team settings', 'Team settings'],
      ['Team workspace', 'Team workspace'],
      ['Tasks', 'Tasks'],
    ]) {
      await more(item)
      await main.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor()
      await rest()
      if (item === 'Agents') {
        assert.equal(await main.locator('.worker').count(), 4)
        assert.deepEqual(await running(), [])
        await snap('agents-preview')
      }
      await fits()
    }
    await more('Chat')
    await main.getByRole('heading', { level: 1, name: greetingRe }).waitFor()
    await fits()
    await main.emulateMedia({ reducedMotion: 'no-preference' })
  })
  await step('run settings: Use for next run applies, Escape drops edits', async () => {
    await button('Run settings').click()
    await main.getByLabel('Max workers').selectOption('2')
    await fits()
    await main.getByText('Use for next run').click()
    await button('More options').click()
    await main.getByText('2 workers').waitFor()
    await main.keyboard.press('Escape')
    await button('Run settings').click()
    await main.getByLabel('Max workers').selectOption('1')
    await main.keyboard.press('Escape')
    await button('More options').click()
    await main.getByText('2 workers').waitFor()
    await main.getByRole('menuitem', { name: 'Account usage' }).click()
    await fits()
  })
  await step('approvals pill: three levels, Full access in the caution colour, kept for the project', async () => {
    await button('More options').click()
    await main.getByRole('menuitem', { name: 'Chat' }).click()
    const pill = main.getByRole('button', { name: /^Approvals: / })
    assert.equal(await pill.getAttribute('aria-label'), 'Approvals: Approve for me')
    await pill.click()
    const menu = main.getByRole('menu', { name: 'Approvals' })
    await menu.getByText('How should agents be approved?').waitFor()
    assert.equal(await menu.getByRole('menuitemradio', { checked: true }).getAttribute('aria-checked'), 'true')
    assert.match(await menu.getByRole('menuitemradio', { checked: true }).innerText(), /^Approve for me/)
    await main.screenshot({ path: 'dist/approvals-menu.png' })
    await menu.getByRole('menuitemradio', { name: /^Full access/ }).click()
    await main.waitForFunction(() => document.querySelector('.composer .access')?.getAttribute('aria-label') === 'Approvals: Full access')
    assert.notEqual(
      await main.evaluate(() => getComputedStyle(document.querySelector('.composer .access')).color),
      await main.evaluate(() => getComputedStyle(document.querySelector('.composer .round')).color),
    )
    await main.reload()
    await main.locator('h1').waitFor()
    assert.equal(await pill.getAttribute('aria-label'), 'Approvals: Full access', 'kept after a reload')
    await pill.click()
    await main.getByRole('menuitemradio', { name: /^Approve for me/ }).click()
    await main.waitForFunction(() => document.querySelector('.composer .access')?.getAttribute('aria-label') === 'Approvals: Approve for me')
    await button('More options').click()
    await main.getByRole('menuitem', { name: 'Account usage' }).click()
  })
  await step('five accounts in Accounts and in the tray popup', async () => {
    assert.equal(await main.locator('.accounts .account').count(), 5)
    await tray.locator('.tray h2 img[src="medusa.svg"]').evaluate((img) => img.decode())
    assert.equal(await tray.locator('.account').count(), 5)
    await tray.screenshot({ path: 'dist/tray-preview.png', animations: 'disabled' }).catch(() => {})
  })
  await step('sidebar shows no plan or prices until payments exist', async () => {
    const nav = main.getByRole('complementary', { name: 'Navigation' })
    assert.equal(await nav.getByRole('button', { name: /Your plan/ }).count(), 0)
    assert.doesNotMatch(await nav.innerText(), /\$\d|\/ month/)
  })
  await step('1280: Desktop opens Agents by its grouped row', async () => {
    await app.evaluate(
      ({ dialog }, paths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.shift()] })
      },
      [shared],
    )
    await main.setViewportSize({ width: 1280, height: 800 })
    await main.locator('aside').waitFor()
    await place('Desktop')
    await main.getByRole('heading', { level: 1, name: 'Desktop', exact: true }).waitFor()
    const poolRow = main.locator('[data-go="Team workspace"]')
    await poolRow.waitFor()
    const poolBox = await poolRow.boundingBox()
    assert.ok(poolBox && poolBox.y >= 0 && poolBox.y + poolBox.height <= 800, 'Team workspace visible on Desktop')
    await snap('desktop-preview')
    await row('Agents').click()
    await main.locator('.worker').first().waitFor()
    assert.equal(await main.locator('dialog[open]').count(), 0)
    assert.equal(await main.locator('aside .pages [aria-current="page"]').innerText(), 'Desktop')
    await place('Chat')
  })
  await step('Settings: Medusa only, selected mode keeps its fill under hover', async () => {
    await button('Settings').click()
    await button('Dark').click()
    assert.equal(await theme(main), 'dark')
    await main.locator('.preferences .theme').filter({ hasText: 'Medusa' }).waitFor()
    assert.equal(await main.getByText(/Warm|Grove/).count(), 0)
    const fill = (name) => button(name).evaluate((el) => getComputedStyle(el).backgroundColor)
    const surface = await main.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.background = 'var(--surface)'
      document.body.append(probe)
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      return color
    })
    assert.equal(await button('Dark').getAttribute('aria-pressed'), 'true')
    await main.mouse.move(700, 600)
    await main.waitForTimeout(400)
    assert.equal(await fill('Dark'), surface)
    await button('Dark').hover()
    await main.waitForTimeout(400)
    assert.equal(await fill('Dark'), surface)
    await main.mouse.move(700, 600)
  })
  await step('update button: download, percentage, restart, in Settings and the sidebar', async () => {
    // Only the look is tested here: the updater's own reports are held back and nothing is downloaded.
    const offer = (u) =>
      app.evaluate(({ BrowserWindow }, u) => {
        const page = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().endsWith('#tray')).webContents
        page.plain ??= page.send
        page.send = (key, ...rest) => key === 'update' || page.plain(key, ...rest)
        if (u) page.plain('update', u)
        else page.send = page.plain
      }, u)
    const at = { version: '1.1.0', next: '9.9.9' }
    await offer({ ...at, status: 'latest' })
    await button('Up to date. Check again').waitFor()
    await offer({ ...at, status: 'available' })
    await button('Download update 9.9.9').waitFor()
    await main.waitForTimeout(400)
    await main.screenshot({ path: 'dist/update-settings.png' })
    await button('Back to menu').click()
    await button('Download update 9.9.9').waitFor()
    await main.waitForTimeout(400)
    await main.screenshot({ path: 'dist/update-available.png' })
    await offer({ ...at, status: 'downloading', percent: 42 })
    assert.equal(await button('Downloading update 42%').isDisabled(), true)
    await main.waitForTimeout(400)
    await main.screenshot({ path: 'dist/update-downloading.png' })
    await offer({ ...at, status: 'ready' })
    await button('Restart to update').waitFor()
    await fits()
    await main.waitForTimeout(400)
    await main.screenshot({ path: 'dist/update-ready.png' })
    await offer({ ...at, status: 'idle' })
    await main.locator('aside .update').waitFor({ state: 'detached' })
    await offer()
    await button('Settings').click()
  })
  await step('suggestions preference survives a reload; palette stays medusa', async () => {
    await main.getByLabel('Show task suggestions').uncheck()
    await main.reload()
    await main.locator('aside').waitFor()
    assert.equal(await main.locator('html').getAttribute('data-palette'), 'medusa')
    assert.equal(await main.locator('.suggestions').count(), 0)
    await button('Settings').click()
    await main.getByLabel('Show task suggestions').check()
    assert.equal(await theme(main), 'dark')
    assert.equal(await tray.locator('html').getAttribute('data-palette'), 'medusa')
    await button('Light').click()
    await tray.waitForFunction(() => document.documentElement.dataset.theme === 'light')
    assert.equal(await main.getByRole('button', { name: /^(Warm|Grove)$/ }).count(), 0)
  })
  await step('Enter preference: newline, then Ctrl+Enter opens review', async () => {
    await main.getByLabel('Enter opens run review').uncheck()
    await task.fill('Draft')
    await task.press('Enter')
    assert.equal(await task.inputValue(), 'Draft\n')
    await task.press('Control+Enter')
    await main.getByRole('dialog', { name: 'Confirm run' }).waitFor()
    await main.keyboard.press('Escape')
    await main.getByLabel('Enter opens run review').check()
    await snap('settings-preview')
    await button('Back to menu').click()
    await task.fill('')
    await fits()
  })
  await step('Team settings and Team workspace: keys, lending, offers, signing and owner queue', async () => {
    await main.setViewportSize({ width: 390, height: 810 })
    await main.locator('aside').waitFor({ state: 'detached' })
    await place('Desktop')
    await main.getByRole('heading', { level: 1, name: 'Desktop', exact: true }).waitFor()
    await row('Team settings').click()
    await main.getByRole('heading', { level: 1, name: 'Team settings', exact: true }).waitFor()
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
    await button('Open Team workspace').waitFor()
    await fits()
    await main.locator('.body').first().evaluate((el) => el.scrollTo(0, 0))
    await snap('team-preview')
    await place('Desktop')
    await rest()
    await main.getByRole('heading', { level: 1, name: 'Desktop', exact: true }).waitFor()
    await row('Team workspace').click()
    await rest()
    await main.getByRole('heading', { level: 1, name: 'Team workspace', exact: true }).waitFor()
    await main.getByPlaceholder(/Describe the engineering/).waitFor()
    await button('Team settings').waitFor()
    const routes = main.getByRole('radiogroup', { name: 'Task route' })
    const review = routes.getByRole('radio', { name: 'Org API', checked: true })
    await review.waitFor()
    await main.getByPlaceholder(/Describe the engineering/).fill('Add a test')
    await button('Sign and send to owner').click()
    await button('Sync workspace').click()
    await main.getByText('Assess with Astra Low').waitFor()
    await fits()
    await main.setViewportSize({ width: 1080, height: 830 })
    await main.locator('aside').waitFor()
    await button('Pool usage').click()
    await button('Pool organization calls').click()
    await main.getByLabel('Calls to lend per day').fill('2')
    await button('Share organization calls').click()
    await main.getByText(/Shared organization calls.*2 available/).waitFor()
    await button('Save worker offer').click()
    await button('Quick pause').waitFor()
    await routes.getByRole('radio', { name: 'Auto', exact: true }).click()
    await main.getByLabel(/Queue each line/).check()
    await main.getByPlaceholder(/Describe the engineering/).fill('Volunteer task one\nVolunteer task two')
    await button('Sign and send to owner').click()
    await review.waitFor()
    await button('Sync workspace').click()
    await button('Accept task').click()
    await main.getByPlaceholder(/Write your findings/).fill('Volunteer result')
    await button('Send answer').click()
    await main.getByText('Owner response').waitFor()
    await button('Quick pause').click()
    await main.getByText(/Shared organization calls.*0 available/).waitFor()
    await button('Pause team workspace').click()
    await button('Resume team workspace').click()
    await button('Pause team workspace').waitFor()
    await fits()
    await main.locator('.body').first().evaluate((el) => el.scrollTo(0, 0))
    await snap('pool-preview')
    await button('Team settings').click()
    await rest()
    await main.getByRole('heading', { level: 1, name: 'Team settings', exact: true }).waitFor()
    await main.getByText('Workspace owner').waitFor()
    await button('Open Team workspace').click()
    await rest()
    await main.getByRole('heading', { level: 1, name: 'Team workspace', exact: true }).waitFor()
    await main.getByPlaceholder(/Describe the engineering/).waitFor()
  })
  await step("a teammate's answer opens as a draft that always asks for approval", async () => {
    await main.getByRole('button', { name: /^Task queue/ }).first().click()
    await main.getByRole('button', { name: /^Open as local draft/ }).first().click()
    await rest()
    assert.match(await task.inputValue(), /Proposed plan for human review/)
    const pill = main.getByRole('button', { name: /^Approvals: / })
    assert.equal(await pill.getAttribute('aria-label'), 'Approvals: Ask for approval')
    await pill.click()
    const menu = main.getByRole('menu', { name: 'Approvals' })
    assert.equal(await menu.getByRole('menuitemradio', { name: /^Full access/ }).isDisabled(), true)
    assert.equal(await menu.getByRole('menuitemradio', { name: /^Approve for me/ }).isDisabled(), true)
    await menu.getByText('Plans from teammates always ask first').first().waitFor()
    await main.keyboard.press('Escape')
    // Clearing it hands the composer back to the project's own setting.
    await task.fill('')
    assert.equal(await pill.getAttribute('aria-label'), 'Approvals: Approve for me')
    await place('Desktop')
    await rest()
    await row('Team workspace').click()
    await rest()
    await main.getByRole('heading', { level: 1, name: 'Team workspace', exact: true }).waitFor()
  })

  // ---- Preference migration (real state, no runs) ----
  await main.setViewportSize({ width: 1280, height: 800 })
  const seed = async (prefs) => {
    await main.evaluate((p) => {
      localStorage.clear()
      for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v)
    }, prefs)
    await main.reload()
    await main.locator('h1').waitFor()
  }
  const keys = () =>
    main.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.palette, localStorage.getItem('palette')])
  await step('warm palette migrates: light, hidden recent and suggestions, closed sidebar, Ctrl+Enter', async () => {
    await seed({ palette: 'warm', theme: 'light', recent: 'hide', suggestions: 'hide', sidebar: 'closed', submitKey: 'Ctrl+Enter' })
    assert.deepEqual(await keys(), ['light', 'medusa', 'medusa'])
    assert.equal(await main.locator('aside:not(.rail)').count(), 0)
    assert.equal(await main.locator('.suggestions').count(), 0)
    await task.fill('Draft')
    await task.press('Enter')
    assert.equal(await task.inputValue(), 'Draft\n')
    assert.equal(await main.locator('dialog[open]').count(), 0)
  })
  await step('grove palette migrates: dark, recent, suggestions, open sidebar, Enter', async () => {
    await seed({ palette: 'grove', theme: 'dark', recent: 'show', suggestions: 'show', sidebar: 'open', submitKey: 'Enter' })
    assert.deepEqual(await keys(), ['dark', 'medusa', 'medusa'])
    await main.locator('aside .recent').waitFor()
    await main.locator('.suggestions').waitFor()
    await task.fill('Draft')
    await task.press('Enter')
    await main.getByRole('dialog', { name: 'Confirm run' }).waitFor()
    await main.keyboard.press('Escape')
  })
  await step('wide sidebar closes to a rail of icons in one movement, and opens again', async () => {
    await main.setViewportSize({ width: 1280, height: 800 })
    const aside = main.locator('aside')
    if (await aside.evaluate((el) => el.classList.contains('rail'))) await button('Show sidebar').click()
    await main.locator('aside:not(.rail)').waitFor()
    const wideMain = await main.locator('main').evaluate((el) => el.getBoundingClientRect().width)
    await main.locator('header').getByRole('button', { name: 'Hide sidebar' }).click()
    // The width moves (no snap to a new frame) and the page widens with it.
    assert.equal(await main.evaluate(() => document.getAnimations().some((a) => a.transitionProperty === 'width')), true)
    await main.locator('aside.rail').waitFor()
    await main.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().width === 56)
    assert.ok((await main.locator('main').evaluate((el) => el.getBoundingClientRect().width)) > wideMain + 150)
    const rail = await aside.evaluate((el) => ({
      words: [...el.querySelectorAll('.label, .wordmark')].every((w) => getComputedStyle(w).opacity === '0'),
      icons: [...el.querySelectorAll('.pages button > svg')].map((s) => s.getBoundingClientRect().width),
      recentInert: !!el.querySelector('.sidebar-recent[inert]') || !el.querySelector('.sidebar-recent'),
      scrolls: el.scrollHeight > el.clientHeight || getComputedStyle(el).overflowX !== 'hidden',
    }))
    assert.deepEqual(rail, { words: true, icons: [18, 18, 18, 18], recentInert: true, scrolls: false })
    assert.equal(await main.locator('header').getByRole('button', { name: 'New run' }).count(), 0)
    await side('Tasks').click()
    await main.locator('h1', { hasText: 'Tasks' }).waitFor()
    await side('Chat').click()
    await button('Show sidebar').click()
    await main.locator('aside:not(.rail)').waitFor()
    await main.waitForFunction(() => document.querySelector('aside').getBoundingClientRect().width === 248)
    assert.equal(await main.evaluate(() => localStorage.getItem('sidebar')), 'open')
  })
  await step('grove with an unknown mode falls back to dark; fresh profile writes no palette', async () => {
    await seed({ palette: 'grove', theme: 'bogus' })
    assert.deepEqual(await keys(), ['dark', 'medusa', 'medusa'])
    await seed({})
    assert.deepEqual(await keys(), ['dark', 'medusa', null])
  })

  // ---- Renderer fixtures ----
  const state = await main.evaluate(() => window.medusa.send('state'))
  const now = Date.now()
  const me = state.profiles[0].id
  const T = (id, title, status, x = {}) => ({
    id, title, files: ['src/' + id + '.ts'], depends: [], check: 'It works', skill: 'Frontend', minutes: 8, status,
    attempts: 1, worker: me, agent: 'Codex', ...x,
  })
  const R = (id, goal, status, tasks, x = {}) => ({
    id, root: state.root, base: 'abc', branch: 'medusa/' + id, branchBase: 'main', path: repo, goal,
    settings: state.settings, profiles: state.profiles, lead: me, tasks, created: now - id.slice(1) * 6e5, status,
    note: '', head: '', ...x,
  })
  const long = 'x'.repeat(140)
  const base = [
    R('r1', 'Add a theme picker to the settings page and remember the choice', 'active', [
      T('a', 'Read the settings page', 'accepted', { result: 'Mapped the settings page.', finished: now - 3e5 }),
      T('b', 'Build the picker', 'running', { started: now - 9e4, step: 'Editing src/b.ts' }),
      T('c', 'Review the storage code', 'reviewing', { step: 'Checking the saved value' }),
      T('d', 'Write tests', 'queued'),
      T('e', 'Update the docs', 'queued', { pin: me }),
      T('f', 'Migrate old settings', 'blocked', { reason: 'The saved format is unknown' }),
      T('g', 'Add the icon', 'accepted', { result: 'Icon added.', finished: now - 2e5 }),
    ]),
    R('r2', 'Fix the login redirect', 'ready', [T('a', 'Fix redirect', 'accepted', { result: 'Redirect keeps the query.', diff: '+ return next' })], { testLog: 'ok 12 tests' }),
    R('r3', 'Upgrade the database driver', 'blocked', [T('a', 'Upgrade driver', 'blocked', { reason: 'The test database refused the connection', pin: me })], { note: 'Waiting for you' }),
    R('r4', 'Add search', 'merged', [T('a', 'Search', 'accepted', { result: 'Search works.' })]),
    R('r5', 'Rename the config keys', 'paused', [T('a', 'Rename', 'queued')]),
    R('r6', 'Old idea', 'cancelled', []),
    R('r7', 'Second ready run', 'ready', [T('a', 'Do it', 'accepted', { result: 'Done well.', diff: '+ x' })]),
    R('r9', 'Refactor ' + long, 'paused', [
      T('a', 'Split ' + long, 'queued', { files: ['src/' + 'deep/'.repeat(14) + 'file.ts'], check: long, pin: me }),
      T('b', 'Done step ' + long, 'accepted', { result: long, diff: '+ ' + long + long }),
    ], { branch: 'medusa/' + 'very-long-branch-'.repeat(8), testLog: long + long }),
    ...Array.from({ length: 20 }, (_, i) => R('r' + (20 + i), 'Older run number ' + i, 'merged', [T('a', 'x', 'accepted', { result: 'r' })])),
    { ...R('r8', 'Run in another folder', 'ready', []), root: state.root.toUpperCase().replace(/\\/g, '/') },
  ]
  const probe = (left) => ({ installed: true, limits: [{ name: 'week', left, reset: now + 864e5 }], models: [], status: 'Signed in', updated: now })
  const fixture = {
    ...state,
    runs: base,
    probes: { Codex: probe(62), 'Claude Code': probe(18), Antigravity: probe(null), Cursor: probe(90) },
    events: [
      { at: now - 9e4, message: 'Codex started Build the picker', run: 'r1' },
      { at: now - 6e4, message: 'Codex accepted Read the settings page', run: 'r1' },
      { at: now - 3e4, message: 'Review started for Review the storage code', run: 'r1' },
    ],
  }
  const withTasks = (id, map) => ({ ...fixture, runs: fixture.runs.map((r) => (r.id === id ? { ...r, tasks: r.tasks.map(map) } : r)) })
  // The engine sends its own (empty) state whenever an agent check finishes; it would replace the runs shown here.
  const push = (s) =>
    app.evaluate(({ BrowserWindow }, f) => {
      const page = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().endsWith('#tray')).webContents
      page.fake ??= page.send.bind(page)
      page.send = (key, ...rest) => key === 'state' || page.fake(key, ...rest)
      page.fake('state', f)
    }, s)
  const reloadWith = async () => {
    await main.reload()
    await main.locator('h1').waitFor()
    await push(fixture)
    await main.getByText('Pick up where you left off').waitFor()
  }

  await main.setViewportSize({ width: 1280, height: 800 })
  await push(fixture)
  await main.locator('aside .recent button').first().waitFor()
  await step('sidebar recent runs carry their word; Outputs counts only this repository', async () => {
    assert.equal(await main.locator('aside .recent button').count(), base.length - 1)
    assert.match(await main.locator('aside .recent [data-run-id="r2"]').innerText(), /Ready/)
    assert.match(await main.locator('aside .recent [data-run-id="r3"]').innerText(), /Blocked/)
    await main.getByRole('button', { name: /^Outputs\s*,\s*2 runs ready to review$/ }).waitFor()
    assert.equal(await main.locator('aside .count').innerText(), '2')
  })
  await step('Tasks, search, run, Back keeps query, scroll and focus', async () => {
    await place('Tasks')
    await main.locator('.search input').fill('older')
    await main.getByText('20 of ').waitFor()
    await main.locator('.body').evaluate((b) => b.scrollTo(0, 300))
    const at = await main.locator('.body').evaluate((b) => b.scrollTop)
    assert.ok(at > 100)
    const id = await main.locator('.body').evaluate((b) => {
      const area = b.getBoundingClientRect()
      return [...b.querySelectorAll('[data-run-id]')].find((r) => {
        const box = r.getBoundingClientRect()
        return box.top > area.top + 40 && box.bottom < area.bottom - 140
      })?.dataset.runId
    })
    assert.ok(id)
    const goal = base.find((r) => r.id === id).goal
    // A pointer click where the row is: Playwright's own click would scroll the row into view first.
    const box = await main.locator('.body [data-run-id="' + id + '"]').boundingBox()
    await main.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await rest()
    assert.equal(await main.locator('.bubble').innerText(), goal)
    let c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled], [1, 1, ''])
    await button('Back').click()
    await rest()
    c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled], [0, 1, ''])
    assert.equal(await main.locator('.search input').inputValue(), 'older')
    assert.equal(await main.locator('.body').evaluate((b) => b.scrollTop), at)
    assert.equal(await focusIs(), id)
    await main.locator('.search input').fill('')
  })
  await step('shapes turn into each other: row and run, button and sheet, both ways', async () => {
    // The moving shape needs a face at both ends and has to change size; a plain fade has neither.
    const turns = async (name, act, leaves = false) => {
      await main.evaluate(() => {
        const start = document.startViewTransition
        document.startViewTransition = function (f) {
          document.startViewTransition = start
          const run = start.call(document, f)
          window.turned = run.ready.then(() => {
            const size = (end) => getComputedStyle(document.documentElement, `::view-transition-${end}(morph)`).width
            const at = document.getAnimations().filter((a) => a.effect.pseudoElement === '::view-transition-group(morph)')
            const box = (t) => {
              at.forEach((a) => { a.pause(); a.currentTime = t })
              const s = getComputedStyle(document.documentElement, '::view-transition-group(morph)')
              return [s.width, s.height].map(parseFloat)
            }
            const parts = document.getAnimations().map((a) => a.effect.pseudoElement).filter(Boolean)
            const r = { old: size('old'), new: size('new'), from: box(0), mid: box(150), to: box(1e4), parts }
            at.forEach((a) => a.play())
            return r
          })
          return run
        }
      })
      await act()
      const r = await main.evaluate(() => window.turned)
      const [from, mid, to] = [r.from, r.mid, r.to].map(([w, h]) => w * h)
      assert.ok(mid > Math.min(from, to) * 1.05 && mid < Math.max(from, to) * 0.98, name + ' ' + JSON.stringify(r))
      // Never the old page fading out under the new one fading in.
      const fade = ['::view-transition-old(page)', '::view-transition-new(page)'].every((p) => r.parts.includes(p))
      assert.ok(!fade, name + ': a plain cross-fade ' + r.parts.join())
      // The page you leave turns back into a card that goes into its own place in the sidebar.
      if (leaves) assert.ok(r.parts.includes('::view-transition-old(leave)'), name + ': the page left ' + r.parts.join())
      await rest()
    }
    await turns('open a run', () => main.locator('.body [data-run-id="r3"]').first().click())
    await turns('back to its row', () => button('Back').click())
    await turns('open a sheet', () => button('Run settings').click())
    await turns('close a sheet', () => main.keyboard.press('Escape'))
    await turns('open More', () => button('More options').click())
    await turns('close More', () => main.keyboard.press('Escape'))
    // Places, Desktop rows, menus, the palette and Settings: what is pressed turns into what it opens.
    if (!(await main.locator('aside').count())) await button('Show sidebar').click()
    await turns('a place grows out of the sidebar', () => side('Outputs').click(), true)
    await turns('and the next one', () => side('Desktop').click(), true)
    await turns('a Desktop row into its page', () => main.locator('[data-go="Agents"]').click())
    await turns('the page back into its row', () => button('Back').click())
    await turns('Desktop Team workspace row into its page', () => main.locator('[data-go="Team workspace"]').click())
    await main.getByRole('heading', { level: 1, name: 'Team workspace', exact: true }).waitFor()
    await main.getByPlaceholder(/Describe the engineering/).waitFor()
    await turns('Team workspace back into its row', () => button('Back').click())
    await main.getByRole('heading', { level: 1, name: 'Desktop', exact: true }).waitFor()
    await button('More options').click()
    await turns('a menu into the page picked', () => main.getByRole('menuitem', { name: 'Tasks', exact: true }).click(), true)
    await main.keyboard.press('Control+k')
    await main.locator('.palette-input').fill('Go to Chat')
    await turns('the palette into the page picked', () => main.keyboard.press('Enter'), true)
    await turns('Settings out of its row', () => main.locator('aside footer button', { hasText: 'Settings' }).click())
    await turns('and back into it', () => button('Back to menu').click())
  })
  await step('a real mouse click during a movement still reaches its button', async () => {
    const centre = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
    const tasks = await centre(side('Tasks')), outputs = await centre(side('Outputs')), desktop = await centre(side('Desktop'))
    for (const [first, second, title] of [[outputs, desktop, 'Desktop'], [tasks, outputs, 'Outputs'], [desktop, tasks, 'Tasks']]) {
      await main.mouse.click(...first)
      await main.waitForTimeout(90)
      assert.ok(await main.evaluate(() => document.documentElement.dataset.look), 'still moving')
      await main.mouse.click(...second)
      await main.waitForFunction((t) => document.querySelector('h1')?.innerText === t, title)
      await rest()
    }
  })
  await step('More options clicked again and again opens and closes in turn; labels cannot be selected', async () => {
    const b = await button('More options').boundingBox()
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
    for (const gap of [60, 150, 300, 700])
      for (const times of [2, 3]) {
        for (let n = 0; n < times; n++) {
          await main.mouse.click(x, y, { delay: 40 })
          await main.waitForTimeout(gap)
        }
        await main.waitForTimeout(200)
        await rest()
        assert.equal(await main.getByRole('menu').count(), times % 2, `${times} clicks ${gap} ms apart`)
        if (times % 2) await main.keyboard.press('Escape')
      }
    await place('Chat')
    const title = await main.locator('h1').first().boundingBox()
    await main.mouse.dblclick(title.x + title.width / 2, title.y + title.height / 2)
    assert.equal(await main.evaluate(() => String(getSelection())), '')
  })
  await step('a click on a button icon during a movement counts too', async () => {
    await main.locator('.body [data-run-id="r3"]').first().click()
    await rest()
    const b = await button('Back').locator('svg').boundingBox()
    await side('Outputs').click()
    await rest()
    await side('Tasks').click()
    await main.locator('.body [data-run-id="r3"]').first().waitFor()
    const r = await main.locator('.body [data-run-id="r3"]').first().boundingBox()
    await main.mouse.click(r.x + 100, r.y + r.height / 2)
    await main.waitForTimeout(90)
    await main.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await main.waitForFunction(() => document.querySelector('h1')?.innerText === 'Tasks' && !document.querySelector('.run-view'))
    await rest()
  })
  await step('run animation reverses mid-flight, reopens while closing, then yields to a new destination', async () => {
    raw = true
    await main.locator('.body').evaluate((b) => b.scrollTo(0, 0))
    await main.locator('.body [data-run-id="r3"]').first().click()
    await main.waitForTimeout(80)
    await button('Back').click()
    await main.waitForTimeout(40)
    await main.locator('.body:not(.run-layer) [data-run-id="r3"]').first().click({ force: true })
    await rest()
    assert.equal(await main.locator('.bubble').innerText(), 'Upgrade the database driver')
    await button('Back').click()
    await main.waitForTimeout(60)
    await side('Outputs').click()
    await side('Desktop').click()
    await rest()
    raw = false
    const c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled, c.leftover], [0, 1, '', ''])
    assert.equal(await main.locator('h1').innerText(), 'Desktop')
  })
  await step('History: Enter opens the run, Back returns to its row', async () => {
    await row('History').click()
    await main.locator('tr[data-run-id="r2"]').focus()
    await main.keyboard.press('Enter')
    await rest()
    assert.equal(await main.locator('.bubble').innerText(), 'Fix the login redirect')
    await button('Back').click()
    await rest()
    assert.equal(await main.locator('h1').innerText(), 'History')
    assert.equal(await focusIs(), 'r2')
  })
  await step('History row from another folder opens nothing and explains', async () => {
    await main.locator('tr[data-run-id="r8"]').click()
    await main.locator('.error').waitFor()
    assert.match(await main.locator('.error').innerText(), /belongs to/)
    assert.equal(await main.locator('.run-view').count(), 0)
    await main.keyboard.press('Escape')
    assert.equal(await main.locator('.error').count(), 0)
  })
  await step('sidebar run: Back goes where it came from; Chat on an open run goes Home', async () => {
    await main.locator('aside .recent [data-run-id="r5"]').click()
    await rest()
    assert.equal(await main.locator('.bubble').innerText(), 'Rename the config keys')
    await side('Tasks').click()
    await side('Chat').click()
    await rest()
    assert.equal(await main.locator('.bubble').innerText(), 'Rename the config keys')
    await button('Back').click()
    await rest()
    assert.equal(await main.locator('h1').innerText(), 'History')
    await main.locator('aside .recent [data-run-id="r5"]').click()
    await rest()
    await side('Chat').click()
    await rest()
    assert.equal(await main.locator('.run-view').count(), 0)
    assert.match(await main.locator('h1').innerText(), greetingRe)
  })
  await step('New run while another is working: Home, composer focused, send disabled', async () => {
    await main.locator('aside .recent [data-run-id="r1"]').click()
    await rest()
    await button('New run').click()
    await rest()
    assert.equal(await main.locator('.run-view').count(), 0)
    assert.equal(await focusIs(), 'Task for your agents')
    await main.keyboard.type('next')
    assert.equal(await button('Review and start run').isDisabled(), true)
    await task.press('Control+Enter')
    assert.equal(await main.locator('dialog[open]').count(), 0)
    await task.fill('')
  })
  await step('Outputs: ready first, each review reachable, selection holds across updates', async () => {
    await side('Outputs').click()
    const results = main.getByRole('group', { name: 'Results' })
    assert.equal(await main.locator('main h1').innerText(), 'Outputs')
    assert.match(await main.locator('.count-line').innerText(), /2 ready to merge/)
    assert.match(await main.locator('.review').innerText(), /Fix the login redirect/)
    assert.equal(await results.locator('button').first().getAttribute('aria-current'), 'true')
    for (const [goal, id, merge] of [
      ['Second ready run', 'r7', true],
      ['Add search', 'r4', false],
      ['Fix the login redirect', 'r2', true],
    ]) {
      await results.getByRole('button', { name: new RegExp(goal) }).click()
      const review = main.locator('.review')
      await review.getByRole('heading', { name: goal }).waitFor()
      assert.equal(await review.locator('button[data-run-id]').getAttribute('data-run-id'), id)
      const merging = review.getByRole('button', { name: 'Merge changes' })
      assert.equal(await merging.count(), merge ? 1 : 0)
      if (merge) assert.equal(await merging.isEnabled(), true)
      assert.equal(await review.getByRole('button', { name: 'Cancel run' }).count(), merge ? 1 : 0)
    }
    const newer = { ...fixture, runs: [{ ...fixture.runs[1], id: 'r0', goal: 'Newest ready', created: now + 1 }, ...fixture.runs] }
    await push(newer)
    await main.getByRole('group', { name: 'Results' }).getByRole('button', { name: /Newest ready/ }).waitFor()
    assert.match(await main.locator('.review').innerText(), /Fix the login redirect/)
    await push({ ...newer, runs: newer.runs.map((r) => (r.id === 'r2' ? { ...r, status: 'cancelled' } : r)) })
    await main.getByRole('button', { name: /^Outputs\s*,\s*2 runs ready to review$/ }).waitFor()
    assert.match(await main.locator('.review').innerText(), /Fix the login redirect/)
    assert.equal(await main.locator('.review').getByRole('button', { name: 'Cancel run' }).count(), 0)
    await push(fixture)
    await main.getByRole('button', { name: /^Outputs\s*,\s*2 runs ready to review$/ }).waitFor()
    await side('Chat').click()
  })
  await step('two columns; the reply link opens and focuses its step', async () => {
    await main.locator('aside .recent [data-run-id="r1"]').click()
    await rest()
    const [a, b] = await main.evaluate(() => ['.run-chat', '.run-side'].map((q) => document.querySelector(q).getBoundingClientRect().left))
    assert.ok(b > a + 300, a + ' ' + b)
    await main.locator('.step-link').click()
    const at = await main.evaluate(() => {
      const el = document.activeElement
      const li = el?.closest('[data-step]')
      return [el?.tagName, li?.dataset.step, li?.querySelector('details')?.open, li?.hasAttribute('data-lit')]
    })
    assert.deepEqual(at, ['SUMMARY', 'b', true, true])
    assert.equal(await main.locator('.step-link').innerText(), 'Build the picker')
  })
  await step('a task accepted by an update ticks without remounting the run or restarting its transition', async () => {
    await main.evaluate(() => (document.querySelector('.run-view').tagged = 1))
    assert.match(await main.locator('.project').innerText(), /2 of 7/)
    assert.equal(await main.locator('[data-step="b"] .check-mark svg').count(), 0)
    await push(withTasks('r1', (x) => (x.id === 'b' ? { ...x, status: 'accepted', result: 'Built.', finished: Date.now() } : x)))
    await main.locator('[data-step="b"][data-status="accepted"] .check-mark svg').waitFor()
    assert.equal(await main.evaluate(() => document.querySelector('.run-view').tagged), 1)
    assert.match(await main.locator('.project').innerText(), /3 of 7/)
    const c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled], [1, 1, ''])
    await push(fixture)
  })
  await step('Ctrl+K reaches every destination, settings, phone and run commands', async () => {
    for (const d of ['Chat', 'Tasks', 'Outputs', 'Desktop', 'Agents', 'Accounts', 'History', 'Intelligence', 'Team settings', 'Team workspace']) {
      await palette('Go to ' + d)
      await rest()
      if (d === 'Chat') assert.match(await main.locator('h1').first().innerText(), greetingRe)
      else assert.equal(await main.locator('h1').first().innerText(), d)
      await button('More options').click()
      assert.equal(await main.getByRole('menuitem', { name: d === 'Accounts' ? 'Account usage' : d, exact: true }).count(), 1)
      await main.keyboard.press('Escape')
      assert.equal(await focusIs(), 'More options')
      await fits()
    }
    await palette('Settings')
    await main.locator('aside[aria-label="Settings"]').waitFor()
    await main.keyboard.press('Escape')
    await main.locator('aside[aria-label="Navigation"]').waitFor()
    await palette('Phone remote')
    await main.getByRole('dialog').getByRole('heading', { name: 'Phone remote' }).waitFor()
    await main.keyboard.press('Escape')
    assert.equal(await main.locator('dialog[open]').count(), 0)
    await palette('Run settings')
    await main.getByRole('dialog').getByText('Max workers').waitFor()
    await main.keyboard.press('Escape')
    await palette('Open run: Upgrade', false)
    await rest()
    assert.equal(await main.locator('.bubble').innerText(), 'Upgrade the database driver')
    // Listed for the run on screen or the one working; only checked here, never run.
    await main.keyboard.press('Control+k')
    await main.locator('.palette-input').fill('Pause run')
    assert.equal(await main.getByRole('option', { name: /^Pause run/ }).count(), 0)
    await main.keyboard.press('Escape')
    await palette('Open run: Add a theme', false)
    await rest()
    await main.keyboard.press('Control+k')
    await main.locator('.palette-input').fill('Pause run')
    await main.getByRole('option', { name: /^Pause run/ }).waitFor()
    await main.keyboard.press('Escape')
    for (const label of ['Select repository', 'Refresh usage', 'Switch to light mode'])
      assert.ok(await (async () => {
        await main.keyboard.press('Control+k')
        await main.locator('.palette-input').fill(label)
        const found = (await main.getByRole('option', { name: new RegExp('^' + label) }).count()) === 1
        await main.keyboard.press('Escape')
        return found
      })(), label)
    await palette('New run')
    await rest()
    assert.equal(await main.locator('.run-view').count(), 0)
    assert.equal(await focusIs(), 'Task for your agents')
  })
  await step('More and + menus by keyboard; all five starters from the + menu and from Home', async () => {
    await button('More options').focus()
    await main.keyboard.press('Enter')
    await main.getByRole('menu', { name: 'More options' }).waitFor()
    const label = () => main.evaluate(() => document.activeElement?.textContent)
    assert.match(await label(), /^New run/)
    await main.keyboard.press('ArrowDown')
    assert.match(await label(), /^Chat/)
    await main.keyboard.press('ArrowUp')
    await main.keyboard.press('ArrowUp')
    assert.match(await label(), /mode$/)
    await main.keyboard.press('Home')
    assert.match(await label(), /^New run/)
    await main.keyboard.press('End')
    assert.match(await label(), /mode$/)
    await main.keyboard.press('Escape')
    assert.equal(await focusIs(), 'More options')
    await button('More options').click()
    await main.mouse.click(700, 30)
    // It shrinks back into its button first, so it is gone once that movement ends.
    await main.getByRole('menu').waitFor({ state: 'detached', timeout: 2000 })
    // Tab and Shift+Tab close the menu and go on from its button, never from the top of the window.
    await button('More options').focus()
    await main.keyboard.press('Enter')
    await main.keyboard.press('Tab')
    assert.equal(await main.getByRole('menu').count(), 0)
    assert.ok(
      await main.evaluate(() => {
        const at = document.activeElement
        const more = document.querySelector('[aria-label="More options"]')
        return !!at && at !== document.body && !!more && !!(more.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING) && !at.closest('header, aside')
      }),
      'Tab from the menu lands after More options: ' + (await focusIs()),
    )
    await button('More options').focus()
    await main.keyboard.press('Enter')
    await main.keyboard.press('Shift+Tab')
    assert.equal(await main.getByRole('menu').count(), 0)
    assert.ok(await main.evaluate(() => !!document.activeElement?.closest('header')), 'Shift+Tab stays in the header: ' + (await focusIs()))
    // A pick hands focus back to the button, unless the pick moved it on.
    await button('More options').focus()
    await main.keyboard.press('Enter')
    await main.getByRole('menuitem', { name: 'Tasks', exact: true }).press('Enter')
    await rest()
    assert.equal(await main.locator('h1').first().innerText(), 'Tasks')
    assert.equal(await focusIs(), 'More options')
    await place('Chat')
    await rest()
    await button('More options').focus()
    await main.keyboard.press('Enter')
    for (let i = 0; i < 12; i++) await main.keyboard.press('ArrowDown')
    assert.match(await label(), /^Run settings/)
    await main.keyboard.press('Space')
    await main.getByRole('dialog').getByText('Max workers').waitFor()
    await main.keyboard.press('Escape')
    assert.equal(await main.locator('dialog[open]').count(), 0)
    const prompts = [
      ['Build a feature', 'Build a feature that '],
      ['Fix a bug', 'Fix this bug: '],
      ['Write tests', 'Write tests for '],
      ['Refactor code', 'Refactor the following code while preserving its behavior: '],
      ['Investigate', 'Find the cause of this issue and implement a fix: '],
    ]
    await task.fill('')
    await button('Task tools').focus()
    await main.keyboard.press('Space')
    await main.getByRole('menu', { name: 'Task tools' }).waitFor()
    assert.equal(await main.getByRole('menuitem', { name: 'Copy task and open ChatGPT' }).isDisabled(), true)
    await main.keyboard.press('Escape')
    assert.equal(await focusIs(), 'Task tools')
    for (const [name] of prompts) {
      await button('Task tools').click()
      await main.getByRole('menuitem', { name, exact: true }).click()
      assert.equal(await focusIs(), 'Task for your agents')
    }
    assert.equal(await task.inputValue(), prompts.map((p) => p[1]).join('\n'))
    await button('Task tools').click()
    assert.equal(await main.getByRole('menuitem', { name: 'Copy task and open ChatGPT' }).isEnabled(), true)
    await main.keyboard.press('Escape')
    await task.fill('')
    await button('New run').click()
    await button('More suggestions').click()
    for (const [name] of prompts) await button(name).click()
    assert.equal(await task.inputValue(), prompts.map((p) => p[1]).join('\n'))
    await task.fill('')
  })
  await step('sidebar overlay: scrim, inert page, focus returns, preference kept; resize both ways', async () => {
    await main.setViewportSize({ width: 700, height: 810 })
    await main.locator('aside').waitFor({ state: 'detached' })
    assert.equal((await rested()).inertMain, false)
    await main.setViewportSize({ width: 1280, height: 800 })
    await main.locator('aside').waitFor()
    await main.setViewportSize({ width: 390, height: 810 })
    await button('Show sidebar').click()
    await main.locator('aside').waitFor()
    await main.waitForTimeout(100)
    assert.equal((await rested()).inertMain, true)
    assert.ok(await main.evaluate(() => document.querySelector('aside').contains(document.activeElement)))
    for (let i = 0; i < 45; i++) {
      await main.keyboard.press('Tab')
      assert.ok(await main.evaluate(() => !document.querySelector('main').contains(document.activeElement)))
    }
    await main.keyboard.press('Escape')
    await main.waitForTimeout(80)
    assert.equal(await focusIs(), 'Show sidebar')
    await button('Show sidebar').click()
    await main.locator('.scrim').click({ position: { x: 380, y: 400 } })
    await main.waitForTimeout(80)
    assert.equal(await focusIs(), 'Show sidebar')
    assert.notEqual(await main.evaluate(() => localStorage.getItem('sidebar')), 'closed')
    await button('Show sidebar').click()
    await main.setViewportSize({ width: 1280, height: 800 })
    await main.waitForTimeout(100)
    assert.equal((await rested()).inertMain, false)
    await main.locator('aside').waitFor()
  })
  await step('reduced motion: runs open and close with nothing left behind', async () => {
    await main.emulateMedia({ reducedMotion: 'reduce' })
    await side('Tasks').click()
    await main.locator('.body [data-run-id="r3"]').first().click()
    let c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled, c.leftover], [1, 1, '', ''])
    assert.deepEqual(await running(), [])
    await button('Back').click()
    c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled, c.leftover], [0, 1, '', ''])
    await main.evaluate(() => new Promise(requestAnimationFrame)) // with no movement, focus returns on the next frame
    assert.equal(await focusIs(), 'r3')
    // The same interruptions as with motion on.
    await main.locator('.body [data-run-id="r3"]').first().click()
    await button('Back').click()
    await main.locator('.body [data-run-id="r3"]').first().click()
    await side('Outputs').click()
    await side('Desktop').click()
    c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled, c.leftover], [0, 1, '', ''])
    assert.deepEqual(await running(), [])
    await main.locator('[data-go="Team workspace"]').click()
    await main.getByRole('heading', { level: 1, name: 'Team workspace', exact: true }).waitFor()
    await main.getByPlaceholder(/Describe the engineering/).waitFor()
    c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled, c.leftover], [0, 1, '', ''])
    assert.deepEqual(await running(), [])
    await fits()
    await button('Back').click()
    await main.getByRole('heading', { level: 1, name: 'Desktop', exact: true }).waitFor()
    c = await rested()
    assert.deepEqual([c.layers, c.bodies, c.styled, c.leftover], [0, 1, '', ''])
    assert.deepEqual(await running(), [])
    await fits()
    await main.emulateMedia({ reducedMotion: 'no-preference' })
  })
  await step('320 px stress: long text, expanded steps and a tall draft stay inside the window', async () => {
    await main.setViewportSize({ width: 320, height: 540 })
    await main.waitForTimeout(100)
    await palette('Go to Tasks')
    await main.locator('.search input').fill('refactor')
    await fits()
    await main.locator('.search input').fill('')
    await palette('Open run: Refactor', false)
    await rest()
    await main.evaluate(() => document.querySelectorAll('.run-view details').forEach((d) => (d.open = true)))
    await fits()
    await palette('Open run: Add a theme', false)
    await rest()
    await main.evaluate(() => document.querySelectorAll('.run-view details').forEach((d) => (d.open = true)))
    await fits()
    await palette('Go to Outputs')
    await fits()
    await main.getByRole('group', { name: 'Results' }).getByRole('button', { name: /Refactor|Second ready/ }).first().click()
    await fits()
    await palette('Go to Team settings')
    await rest()
    await main.getByRole('button', { name: 'Open Team workspace', exact: true }).waitFor()
    await fits()
    await palette('Go to Team workspace')
    await rest()
    await main.getByPlaceholder(/Describe the engineering/).waitFor()
    await fits()
    // Sending is off while a run works, so the review dialog needs the fixture without it.
    await push({ ...fixture, runs: fixture.runs.filter((r) => r.id !== 'r1') })
    await palette('New run')
    await task.fill(Array.from({ length: 12 }, (_, i) => 'Line ' + i + ' ' + long).join('\n'))
    await fits()
    await button('Review and start run').click()
    await main.getByRole('dialog', { name: 'Confirm run' }).waitFor()
    await fits()
    await main.keyboard.press('Escape')
    await task.fill('')
    await push(fixture)
  })

  // ---- Captures: seven screens, dark and light, three widths (42), then Desktop subpages and Phone remote ----
  await main.emulateMedia({ reducedMotion: 'reduce' })
  const navigate = async (cmd, exact = true) => {
    await palette(cmd, exact)
    await rest()
  }
  const screens = [
    ['chat-home', () => navigate('New run')],
    ['chat-working', () => navigate('Open run: Add a theme', false)],
    ['chat-blocked', () => navigate('Open run: Upgrade', false)],
    ['chat-ready', () => navigate('Open run: Fix the login', false)],
    ['tasks', () => navigate('Go to Tasks')],
    ['outputs', () => navigate('Go to Outputs')],
    ['desktop', () => navigate('Go to Desktop')],
  ]
  const subpages = [
    ['sub-agents', () => navigate('Go to Agents')],
    ['sub-accounts', () => navigate('Go to Accounts')],
    ['sub-history', () => navigate('Go to History')],
    ['sub-intelligence', () => navigate('Go to Intelligence')],
    ['sub-team', () => navigate('Go to Team settings')],
    ['sub-pool', () => navigate('Go to Team workspace')],
    ['sub-phone', () => navigate('Phone remote')],
  ]
  let captured = 0
  for (const mode of ['dark', 'light']) {
    await main.evaluate((m) => localStorage.setItem('theme', m), mode)
    await reloadWith()
    for (const [w, h] of [[1280, 800], [760, 810], [390, 810]]) {
      await main.setViewportSize({ width: w, height: h })
      await main.waitForTimeout(100)
      for (const [name, go] of [...screens, ...subpages]) {
        await step(`capture ${mode} ${w} ${name}`, async () => {
          await go()
          if (name === 'sub-phone') await main.getByRole('dialog').getByRole('heading', { name: 'Phone remote' }).waitFor()
          if (name === 'sub-team') await main.getByRole('button', { name: 'Open Team workspace', exact: true }).waitFor()
          if (name === 'sub-pool') await main.getByPlaceholder(/Describe the engineering/).waitFor()
          if (name === 'chat-working') await main.locator('.run-view').waitFor()
          await snap(`medusa-${mode}-${w}-${name}`)
          await fits()
          if (name === 'sub-phone') await main.keyboard.press('Escape')
          if (!name.startsWith('sub-')) captured++
        })
      }
    }
  }
  assert.equal(captured, 42)

  // ---- A start that fails keeps the draft; one that succeeds opens the run the engine returned ----
  await main.emulateMedia({ reducedMotion: 'no-preference' })
  await main.setViewportSize({ width: 1280, height: 800 })
  await main.evaluate(() => localStorage.setItem('theme', 'dark'))
  await step('failed start keeps goal and settings; success opens the returned id (start is stubbed)', async () => {
    await reloadWith()
    await push({ ...fixture, runs: fixture.runs.filter((r) => r.id !== 'r1'), profiles: state.profiles.map((p) => ({ ...p, confirmed: true, allowUnknown: true })) })
    await app.evaluate(({ ipcMain }) => {
      global.startMode = 'fail'
      ipcMain.removeHandler('medusa')
      ipcMain.handle('medusa', (_, op) =>
        op === 'start' ? (global.startMode === 'fail' ? { error: 'Nope' } : { value: 'r7' }) : { value: undefined },
      )
    })
    await task.fill('Keep me')
    await button('Review and start run').click()
    await main.getByLabel('Max workers').selectOption('2')
    await main.getByRole('button', { name: 'Start run', exact: true }).click()
    await main.getByText('Nope').waitFor()
    await main.keyboard.press('Escape')
    assert.equal(await task.inputValue(), 'Keep me')
    await button('Review and start run').click()
    assert.equal(await main.getByLabel('Max workers').inputValue(), '2')
    await app.evaluate(() => {
      global.startMode = 'ok'
    })
    await main.getByRole('button', { name: 'Start run', exact: true }).click()
    await rest()
    assert.equal(await main.locator('.bubble').innerText(), 'Second ready run')
    assert.equal(await task.inputValue(), '')
  })

  assert.deepEqual(errors, [])
  console.log('42 captures written to dist/medusa-<mode>-<width>-<screen>.png')
  console.log('Encrypted project key, signed task submission and owner queue passed')
  console.log('Desktop navigation, popup, four worker cards, run overrides, tray and renderer fixtures passed')
} finally {
  await app.close()
}
