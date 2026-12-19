import { _electron as electron } from 'playwright'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

// Independent identities and checkouts. Only folder selection is simulated.
const temp = mkdtempSync(join(tmpdir(), 'medusa-handoff-'))
const shared = join(temp, 'shared')
mkdirSync(shared)
const apps = [], errors = []
async function open(name) {
  const profile = join(temp, name)
  const repo = join(temp, name + '-repo')
  mkdirSync(profile)
  execFileSync('git', ['init', '-q', repo])
  const db = new DatabaseSync(join(profile, 'nexus.sqlite'))
  db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT)')
  db.prepare('INSERT INTO projects VALUES(?,?)').run('last', JSON.stringify(repo))
  db.close()
  const app = await electron.launch({
    executablePath: resolve(process.env.MEDUSA_BUILD_DIR || 'release', 'win-unpacked/Medusa.exe'),
    args: ['--user-data-dir=' + profile, '--team-pool'],
    env: { ...process.env, MEDUSA_ORG_OPENAI_KEY: '', MEDUSA_ORG_ANTHROPIC_KEY: '',
      NEXUS_ORG_OPENAI_KEY: '', NEXUS_ORG_ANTHROPIC_KEY: '' },
  })
  apps.push(app)
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window')
  await Promise.all(app.windows().map(w => w.waitForURL(/index\.html/)))
  const w = app.windows().find(w => !w.url().endsWith('#tray'))
  w.setDefaultTimeout(15000)
  w.on('pageerror', e => errors.push(e.message))
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, shared)
  const btn = name => w.getByRole('button', { name, exact: true })
  const click = async label => {
    await btn(label).click()
    await w.waitForFunction(() => !document.documentElement.dataset.look)
    await w.locator('fieldset[aria-busy="false"]').waitFor()
    console.log(name, label)
  }
  await click('Team settings')
  const key = await w.locator('.team code').first().innerText()
  return { w, btn, click, key, fill: (label, value) => w.getByLabel(label).fill(value) }
}
try {
  const a = await open('Owner'), b = await open('Member')
  assert.notEqual(a.key, b.key)
  await a.click('Choose folder and create')
  await b.fill('Owner public key', a.key)
  await b.click('Choose shared folder and join')
  await a.fill('Member name', 'Teammate')
  await a.fill('Member public key', b.key)
  await a.click('Save member')
  await b.click('Sync workspace')
  for (const x of [a,b]) {
    await x.click('Open Team workspace')
    const sync = x.w.getByRole('checkbox', { name: /sync/i }); await sync.click(); await x.w.waitForFunction(() => document.querySelector('.pool-sync-panel input')?.checked)
    await x.w.locator('fieldset[aria-busy="false"]').waitFor()
  }
  await a.click('Set up business budget')
  await a.w.getByPlaceholder('company.com').fill('example.com')
  await a.click('Enable business budget')
  await a.w.getByText('Verify a teammate’s work email', { exact: true }).click()
  await a.w.getByLabel('Invite teammate').selectOption(b.key)
  await a.fill('Invitation email', 'member@example.com')
  await a.click('Generate invitation code')
  const code = await a.w.locator('#company-budget [role="status"] code').innerText()
  await b.fill('Code from your work inbox', code)
  await b.click('Confirm work email')
  await b.w.getByText('Confirmed · member@example.com', { exact: true }).waitFor()
  await a.click('Manage member accounts')
  await a.click('Edit business account for Teammate')
  await a.fill('Corporate email (@example.com)', 'member@example.com')
  await a.fill('Monthly allocation (USD)', '30')
  await a.click('Save member account')
  await b.click('Configure reserve & sharing')
  await b.fill('Monthly lending pledge (USD)', '10')
  await b.click('Save signed share')
  await a.w.waitForFunction(async () => {
    const {team} = await window.medusa.send('team', {op:'get'}).catch(() => ({}))
    return team?.business?.accounts[team.members[1].key]?.pledge === 1000
  }, undefined, {polling: 500})
  console.log('PASS business invitation, allocation and signed pledge')
  await b.click('Pool usage')
  await b.click('Pool organization calls')
  await b.fill('Calls to lend per day', '1')
  await b.click('Share organization calls')
  await a.w.getByText(/Shared organization calls.*1 available/).first().waitFor()
  await b.click('Save worker offer')
  await a.w.getByRole('radiogroup', { name:'Task route' }).getByText('Volunteer', {exact:true}).click()
  await a.w.getByLabel('Assign to').selectOption({value:b.key})
  await a.w.getByPlaceholder(/Describe the engineering/).fill('Check empty cart state')
  await a.click('Sign and send to owner')
  const accept = b.btn('Accept task').first()
  await accept.waitFor()
  await b.w.locator('.team').evaluate(el => {
    for (let n=el;n;n=n.parentElement) n.scrollTop=0
  })
  await b.w.waitForTimeout(400)
  assert.ok(await accept.evaluate(el => {
    const r = el.getBoundingClientRect()
    return r.top >= 0 && r.bottom <= innerHeight
  }), 'Accept task must be above the fold')
  await accept.click()
  await b.w.getByPlaceholder(/Write your findings/).fill('Empty state checked')
  await b.click('Send answer')
  await a.w.getByText('Teammate response').first().click()
  await a.w.getByText('Empty state checked',{exact:true}).first().waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS signed contribution, automatic targeted handoff and reply')
} catch (e) {
  for (const [i, app] of apps.entries()) {
    const w = app.windows().find(w => !w.url().endsWith('#tray'))
    if (w) await w.screenshot({path: join(temp, i + '.png')})
  }
  console.error('Diagnostics in',temp)
  throw e
} finally {
  for (const app of apps) await app.close()
}
