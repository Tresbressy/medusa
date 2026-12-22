// Records the demo loop and the walkthrough from the real app window, with scripted agents (agents.mjs).
//   xvfb-run -a -s "-screen 0 1600x900x24" node demo/record.mjs loop out.mp4
//   xvfb-run -a -s "-screen 0 1600x900x24" node demo/record.mjs walkthrough out.mp4
// Linux only: needs Xvfb, ffmpeg with libass and the Inter font, with `npm run build` run first. The walkthrough also needs
// the phone app's debug build (`cargo build` in mobile/).
import { _electron as electron } from 'playwright'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

const [film = 'loop', target = film + '.mp4'] = process.argv.slice(2)
const root = resolve(import.meta.dirname, '..')
const temp = mkdtempSync(join(tmpdir(), 'medusa-demo-'))
const bin = join(temp, 'bin')
const repo = join(temp, 'notes-app')
const user = join(temp, 'user')
for (const d of [bin, repo, user]) mkdirSync(d)

// Medusa looks for Windows' where.exe, git.exe and the CLIs' npm shims. These stand in for them.
const real = (name) => execFileSync('sh', ['-c', 'command -v ' + name], { encoding: 'utf8' }).trim()
symlinkSync(real('git'), join(bin, 'git.exe'))
symlinkSync(process.execPath, join(bin, 'node.exe'))
cpSync(join(import.meta.dirname, 'agents.mjs'), join(bin, 'agents.mjs'))
for (const name of ['codex', 'claude', 'cursor-agent']) {
  writeFileSync(join(bin, name + '.js'), `process.argv.splice(2, 0, '${name}')\nimport('./agents.mjs')\n`)
  writeFileSync(join(bin, name + '.cmd'), `"%dp0%\\${name}.js" %*\r\n`)
}
writeFileSync(join(bin, 'where.exe'), `#!/bin/sh\nn="\${1#*:}"\nfor f in "${bin}/$n.exe" "${bin}/$n.cmd"; do [ -e "$f" ] && echo "$f" && exit 0; done\nexit 1\n`)
chmodSync(join(bin, 'where.exe'), 0o755)

// The sample project: a tiny notes app with one test of its own.
const files = {
  'package.json': '{ "name": "notes-app", "private": true, "type": "module", "scripts": { "test": "node --test" } }\n',
  'AGENTS.md': 'Plain JavaScript modules, no build step. Keep each file small and add a test for new behaviour.\n',
  'src/theme.js': `export const themes = {\n  light: { page: '#ffffff', card: '#f4f5f4', text: '#141a17', muted: '#4d5852', accent: '#0b6b3f' },\n}\n`,
  'src/settings.js': `export const rows = [\n  { id: 'font', label: 'Font size', options: ['Small', 'Medium', 'Large'] },\n]\n`,
  'src/storage.js': `const key = 'notes'\nexport const load = (store) => JSON.parse(store.getItem(key) ?? '[]')\nexport const save = (store, notes) => store.setItem(key, JSON.stringify(notes))\n`,
  'test/storage.test.js': `import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { load, save } from '../src/storage.js'\n\ntest('notes survive a restart', () => {\n  const kept = new Map()\n  const store = { getItem: (k) => kept.get(k), setItem: (k, v) => kept.set(k, v) }\n  save(store, ['milk'])\n  assert.deepEqual(load(store), ['milk'])\n})\n`,
}
for (const [name, text] of Object.entries(files)) {
  mkdirSync(join(repo, name, '..'), { recursive: true })
  writeFileSync(join(repo, name), text)
}
const git = (...a) => execFileSync('git', a, { cwd: repo })
git('init', '-q', '-b', 'main')
git('config', 'user.name', 'Sample')
git('config', 'user.email', 'sample@localhost')
git('add', '-A')
git('commit', '-qm', 'Notes app')
const db = new DatabaseSync(join(user, 'nexus.sqlite'))
db.exec('CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT); CREATE TABLE accounts(id TEXT PRIMARY KEY,data TEXT)')
const keep = (table, id, data) => db.prepare('INSERT INTO ' + table + ' VALUES(?,?)').run(id, JSON.stringify(data))
keep('projects', 'last', repo)
keep('projects', repo, { access: film === 'loop' ? 'auto' : 'ask', power: 'high', enabled: ['Codex', 'Claude Code', 'Cursor'], lead: '', test: 'node --test', parallel: 3, reserve: 10 })
// Cursor's CLI doesn't report its limits, so its profile is allowed without them, as a person would set it.
for (const p of ['Codex', 'Claude Code', 'Cursor'])
  keep('accounts', p, { id: p, provider: p, label: 'Native', model: '', monitor: false, allowUnknown: p === 'Cursor' })
db.close()

const fast = process.env.DEMO_FAST ? 0.25 : 1 // a quick try of the script, not for showing
// The phone app's own demo (its debug build, `cargo build` in mobile/), filmed first and laid over the window later.
const phoneFilm = join(temp, 'phone.mkv')
if (film === 'walkthrough') {
  const phone = spawn(join(root, 'mobile/target/debug/medusa-desktop'), [], {
    env: { ...process.env, HOME: join(temp, 'phone'), MEDUSA_DEMO: '1', MEDUSA_SCREEN: 'home', MEDUSA_SIZE: '390x844', WINIT_X11_SCALE_FACTOR: '1', MEDUSA_ACT: 'run@4.2;tick@7;tick@9.5' },
    stdio: 'ignore',
  })
  await new Promise((r) => setTimeout(r, 2500))
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'x11grab', '-draw_mouse', '0', '-framerate', '30', '-video_size', '390x844', '-i', process.env.DISPLAY, '-t', '9', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', phoneFilm])
  phone.kill()
}

const pace = (film === 'loop' ? 0.7 : 1) * fast
const env = { ...process.env, MEDUSA_SMOKE: user, DEMO_PACE: String(pace), PATH: bin + delimiter + process.env.PATH }
delete env.NODE_OPTIONS
const app = await electron.launch({ cwd: root, args: ['.', '--no-sandbox', '--force-device-scale-factor=1.25'], env })
const until = async (ok, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await ok()) return
  throw Error('Timed out waiting for the window')
}
await until(() => app.windows().length > 1)
const page = app.windows().find((w) => !w.url().endsWith('#tray'))
page.setDefaultTimeout(15000)
await page.locator('h1').first().waitFor()
await app.evaluate(({ BrowserWindow, dialog }) => {
  const w = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().endsWith('#tray'))
  w.setBounds({ x: 0, y: 0, width: 1280, height: 720 })
  dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }) // the merge question, answered yes
  dialog.showErrorBox = () => {}
})
// The recording shows a pointer of its own, since the test driver doesn't move the real one.
await page.evaluate(() => {
  const dot = document.createElement('div')
  dot.style.cssText = 'position:fixed;z-index:2147483647;left:0;top:0;width:22px;height:22px;pointer-events:none;transition:scale .12s'
  dot.innerHTML = '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M3 2l14 9-6.5 1.2L7.2 19z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg>'
  // Inside an open dialog, so it stays above the browser's top layer.
  const home = () => { const at = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body; if (dot.parentElement !== at) at.append(dot) }
  addEventListener('mousemove', (e) => (home(), (dot.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`)), true)
  // The test driver leaves Windows' little hover hints hanging, so the film goes without them.
  addEventListener('mouseover', (e) => { for (let n = e.target; n instanceof Element; n = n.parentElement) n.removeAttribute('title') }, true)
  addEventListener('mousedown', () => (dot.style.scale = '0.8'), true)
  addEventListener('mouseup', () => (dot.style.scale = '1'), true)
})
await page.evaluate(() => (localStorage.setItem('starPrompt', 'done'), window.medusa.send('refresh')))
await page.waitForTimeout(800)

const raw = join(temp, 'raw.mkv')
const camera = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'x11grab', '-draw_mouse', '0', '-framerate', '30', '-video_size', '1600x900', '-i', process.env.DISPLAY, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', raw], { stdio: ['pipe', 'inherit', 'inherit'] })
await page.waitForTimeout(700)
const began = Date.now()
const captions = []
const say = (text) => captions.push({ at: (Date.now() - began) / 1000, text })
const beat = (s) => page.waitForTimeout(s * 1000 * fast)
let at = { x: 640, y: 420 }
async function point(locator) {
  await locator.scrollIntoViewIfNeeded()
  const b = await locator.boundingBox()
  const to = { x: b.x + Math.min(b.width / 2, 160), y: b.y + b.height / 2 }
  const steps = Math.max(12, Math.min(34, Math.round(Math.hypot(to.x - at.x, to.y - at.y) / 26)))
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, e = t * t * (3 - 2 * t)
    await page.mouse.move(at.x + (to.x - at.x) * e, at.y + (to.y - at.y) * e)
    await page.waitForTimeout(14)
  }
  at = to
  await beat(0.25)
}
const click = async (locator) => {
  await point(locator)
  await page.mouse.down()
  await beat(0.08)
  await page.mouse.up()
  await beat(0.35)
}
const button = (name, exact = true) => page.getByRole('button', { name, exact }).first()
const state = () => page.evaluate(() => window.medusa.send('state'))
const run = async () => (await state()).runs[0]
const goal = 'Add a dark theme to the notes app, with a switch in Settings'
const go = async (name) => (await click(page.locator('aside .pages button', { hasText: name })), beat(0.6))

const palette = async (label) => {
  await page.keyboard.press('Control+k')
  await page.locator('.palette-input').pressSequentially(label, { delay: 24 })
  await beat(0.4)
  await page.getByRole('option', { name: label }).first().click()
  await beat(0.8)
}
// When the phone app's own recording (demo/phone.mp4, made by record-phone.sh) is laid over the window.
const over = []
const phone = (on = true) => (on ? over.push([(Date.now() - began) / 1000]) : over.at(-1).push((Date.now() - began) / 1000))
const films = { loop: (await import('./films.mjs')).loop, walkthrough: (await import('./films.mjs')).walkthrough }
let failed
try {
  await films[film]({ app, page, say, beat, point, click, button, run, state, goal, go, until, palette, phone })
} catch (e) {
  failed = e
  await page.screenshot({ path: target + '.failed.png' }).catch(() => {})
}
const length = (Date.now() - began) / 1000
camera.stdin.write('q')
await new Promise((r) => camera.on('close', r))
app.process().kill('SIGKILL')
if (failed) throw failed

// Captions sit under the window, never over it.
const stamp = (s) => `0:${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`
const lead = 0.7
const lines = captions.map((c, i) => {
  const end = captions[i + 1]?.at ?? length
  const [big, small] = c.text.split('\n')
  return `Dialogue: 0,${stamp(c.at + lead)},${stamp(end + lead - 0.05)},Big,,0,0,0,,{\\fad(180,120)}${big}${small ? `\\N{\\rSmall}${small}` : ''}`
})
const ass = join(temp, 'captions.ass')
writeFileSync(ass, `[Script Info]
PlayResX: 1920
PlayResY: 1080
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Big,Inter SemiBold,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,8,120,120,952,1
Style: Small,Inter,28,&H00B9C4BE,&H00B9C4BE,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,8,120,120,952,1
Style: Note,Inter,20,&H00808A84,&H00808A84,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,40,40,14,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join('\n')}
Dialogue: 0,${stamp(0)},${stamp(length + 2)},Note,,0,0,0,,Real Medusa window. The agents are scripted for this sample, so its times and costs are not results.
`)
const frame = `pad=1920:1080:160:32:color=0x050807`
const finish = `ass=${ass},fade=t=in:d=0.4,format=yuv420p`
const [from, to] = over[0]?.map((t) => t + lead) ?? []
const corner = 26
const round = `format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='if(gt(hypot(max(max(${corner}-X,X-W+1+${corner}),0),max(max(${corner}-Y,Y-H+1+${corner}),0)),${corner}),0,255)'`
const graph = over.length
  ? `[1:v]trim=duration=${(to - from).toFixed(2)},scale=380:-2,pad=iw+4:ih+4:2:2:color=0x3a4540,${round},fade=t=in:d=0.3:alpha=1,setpts=PTS-STARTPTS+${from.toFixed(2)}/TB[p];[0:v]${frame}[w];[w][p]overlay=600:64:enable='between(t,${from.toFixed(2)},${to.toFixed(2)})':eof_action=pass,${finish}`
  : `[0:v]${frame},${finish}`
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, ...(over.length ? ['-i', phoneFilm] : []), '-filter_complex', graph, '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-movflags', '+faststart', target], { stdio: 'inherit' })
rmSync(temp, { recursive: true, force: true })
console.log(`${target}: ${length.toFixed(1)} s`)
process.exit(0)
