import {
  app,
  BrowserWindow,
  Tray,
  Menu,
  dialog,
  ipcMain,
  shell,
  screen,
  clipboard,
  nativeImage,
} from 'electron'
import { join, dirname } from 'node:path'
import { existsSync } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { Engine } from './engine'
import { safeStorage } from 'electron'
import { randomBytes } from 'node:crypto'
import { Workspace } from './team'
const organization = {
  openai: process.env.MEDUSA_ORG_OPENAI_KEY ?? process.env.NEXUS_ORG_OPENAI_KEY,
  anthropic: process.env.MEDUSA_ORG_ANTHROPIC_KEY ?? process.env.NEXUS_ORG_ANTHROPIC_KEY,
}
delete process.env.NEXUS_ORG_OPENAI_KEY
delete process.env.NEXUS_ORG_ANTHROPIC_KEY
delete process.env.MEDUSA_ORG_OPENAI_KEY
delete process.env.MEDUSA_ORG_ANTHROPIC_KEY
let workspace: Workspace
import { Store } from './store'
import type { Provider } from './types'
const smoke = !app.isPackaged && process.env.MEDUSA_SMOKE
if (smoke) app.setPath('userData', smoke)
// Preserve existing encrypted credentials, Git worktree paths and single-instance lock.
const legacy = join(app.getPath('appData'), 'Nexus')
if (
  !smoke &&
  !app.commandLine.hasSwitch('user-data-dir') &&
  !existsSync(join(app.getPath('userData'), 'medusa.sqlite')) &&
  existsSync(join(legacy, 'nexus.sqlite'))
)
  app.setPath('userData', legacy)
if (!app.requestSingleInstanceLock()) app.quit()
let main: BrowserWindow,
  popup: BrowserWindow,
  tray: Tray,
  engine: Engine,
  quitting = false
const icon = join(__dirname, 'icon.ico')
function show(page?: string) {
  popup?.hide()
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
  if (page) main.webContents.send('page', page)
}
function broadcast() {
  for (const w of [main, popup]) if (w && !w.isDestroyed()) w.webContents.send('state', engine.state)
}
function openIDE(dir: string, provider?: Provider) {
  if (!existsSync(dir)) throw Error('Workspace missing')
  const name = provider === 'Cursor' ? 'cursor' : provider === 'Antigravity' ? 'antigravity' : 'code'
  try {
    const shim = execFileSync('where.exe', ['$PATH:' + name + '.cmd'], {
      encoding: 'utf8',
      windowsHide: true,
    }).split(/\r?\n/)[0]
    const exe = join(dirname(shim), '..', name + '.exe')
    if (existsSync(exe)) {
      spawn(exe, ['--new-window', dir], { detached: true, stdio: 'ignore' }).unref()
      return
    }
  } catch {}
  return shell.openPath(dir).then((e) => {
    if (e) throw Error(e)
  })
}
const links: Record<Provider, string> = {
  Codex: 'https://chatgpt.com/codex/settings/usage',
  'Claude Code': 'https://claude.ai/settings/usage',
  Antigravity: 'https://antigravity.google/',
  Cursor: 'https://cursor.com/settings',
  ChatGPT: 'https://chatgpt.com/',
}
async function action(op: string, data: any) {
  const s = engine.state
  switch (op) {
    case 'team': {
      const root = s.root
      if (!root || workspace.busy)
        throw Error('Select a repository and wait for active operations to finish')
      const vault = 'org:' + root
      const credentials = engine.store.get<Record<string, string>>('projects', vault) || {}
      if (data.op === 'credentials') {
        const local = await workspace.act(root, 'get')
        if (!local.team || local.team.owner !== local.key) throw Error('Owner only')
        for (const vendor of ['openai', 'anthropic']) {
          const value = data[vendor]?.trim()
          if (data.clear) delete credentials[vendor]
          else if (value) {
            if (!/^[!-~]{16,512}$/.test(value)) throw Error('Invalid organization key format')
            credentials[vendor] = safeStorage.encryptString(value).toString('base64')
          }
        }
        engine.store.put('projects', vault, credentials)
        data.op = 'get'
      }
      const secret = (vendor: keyof typeof organization) =>
        credentials[vendor]
          ? safeStorage.decryptString(Buffer.from(credentials[vendor], 'base64'))
          : organization[vendor]
      workspace.keys = { openai: secret('openai'), anthropic: secret('anthropic') }
      if (['create', 'join'].includes(data.op)) {
        const result = await dialog.showOpenDialog(main, {
          title: 'Choose a private synced folder outside your repository',
          properties: ['openDirectory', 'createDirectory'],
        })
        if (result.canceled) return workspace.act(root, 'get')
        data.dir = result.filePaths[0]
        const dir = data.dir.replaceAll('\\', '/').toLowerCase() + '/'
        if (dir.startsWith(root.toLowerCase() + '/') || root.toLowerCase().startsWith(dir))
          throw Error('Choose a separate folder for team data')
      }
      if (['premium', 'assess'].includes(data.op)) {
        const choice = await dialog.showMessageBox(main, {
          buttons: ['Cancel', 'Authorize one call'],
          defaultId: 0,
          cancelId: 0,
          message:
            data.op === 'assess'
              ? 'Send the task and context to Astra Low?'
              : 'Authorize premium comparison?',
          detail:
            'One organization API call. Up to 4,096 output tokens. Charges depend on the provider. The response is shared with the team.',
        })
        if (choice.response !== 1) return workspace.act(root, 'get')
      }
      return workspace.act(root, data.op, data)
    }
    case 'state':
      return s
    case 'show':
      show(data)
      return
    case 'refresh':
      return engine.refresh()
    case 'select': {
      if (workspace.busy) throw Error('Finish the active team operation first')
      const picked = await dialog.showOpenDialog(main, {
        properties: ['openDirectory'],
        title: 'Select a trusted Git repository',
      })
      if (!picked.canceled) await engine.project(picked.filePaths[0])
      return
    }
    case 'account':
      return engine.account(data.profile, data.link)
    case 'settings':
      return engine.settings(data, true)
    case 'start':
      return engine.start(data.goal, data.settings)
    case 'dashboard':
      if (Object.hasOwn(links, data)) await shell.openExternal(links[data as Provider])
      return
    case 'handoff':
      if (typeof data === 'string' && data.trim()) {
        clipboard.writeText(data)
        await shell.openExternal(links.ChatGPT)
      }
      return
  }
  const r = s.runs.find((x) => x.id === data?.run)
  if (!r) throw Error('Run not found')
  const t = r.tasks.find((t) => t.id === data.task)
  switch (op) {
    case 'open':
      return openIDE(t?.path || r.path, r.profiles.find((p) => p.id === t?.worker)?.provider)
    case 'pause':
      return engine.pause(r)
    case 'resume':
      return engine.resume(r)
    case 'cancel':
      return engine.cancel(r)
    case 'pin':
      if (!t || !['queued', 'blocked'].includes(t.status)) throw Error('Task already started')
      t.pin = data.profile
      engine.save(r, 'Assignment updated')
      return
    case 'merge': {
      const result = await dialog.showMessageBox(main, {
        type: 'question',
        buttons: ['Keep in review', 'Merge changes'],
        cancelId: 0,
        defaultId: 0,
        message: 'Merge into ' + r.branchBase + '?',
        detail: r.root + '\n' + r.settings.test + ' · ' + r.tasks.length + ' accepted tasks',
      })
      if (result.response === 1) await engine.merge(r)
      return
    }
    default:
      throw Error('Unknown command')
  }
}
function windowFor(small: boolean) {
  const w = new BrowserWindow({
    width: small ? 390 : 1320,
    height: small ? 590 : 850,
    minWidth: small ? 390 : 980,
    minHeight: small ? 590 : 680,
    frame: !small,
    show: false,
    alwaysOnTop: small,
    resizable: !small,
    skipTaskbar: small,
    icon,
    backgroundColor: '#f8f9fc',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  w.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      w.hide()
    }
  })
  w.loadFile(join(__dirname, 'index.html'), { hash: small ? 'tray' : '' })
  return w
}
app.on('second-instance', () => {
  if (main) show()
})
app.on('before-quit', (e) => {
  if (engine?.controller && !quitting) {
    e.preventDefault()
    show()
    dialog.showErrorBox('Run in progress', 'Pause or cancel the active run before quitting.')
    return
  }
  quitting = true
})
app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  const home = app.getPath('userData')
  const database = existsSync(join(home, 'nexus.sqlite')) ? 'nexus.sqlite' : 'medusa.sqlite'
  engine = new Engine(new Store(join(home, database)), home, broadcast)
  workspace = new Workspace(
    engine.store,
    app.isPackaged
      ? join(process.resourcesPath, 'medusa-team.exe')
      : join(__dirname, '../team/target/release/medusa-team.exe'),
    home,
    () => {
      const id = 'signing:' + engine.state.root
      const stored = engine.store.get<string>('projects', id)
      if (stored) return safeStorage.decryptString(Buffer.from(stored, 'base64'))
      const seed = randomBytes(32).toString('hex')
      engine.store.put('projects', id, safeStorage.encryptString(seed).toString('base64'))
      return seed
    },
    organization,
  )
  ipcMain.handle('medusa', async (e, op, data) => {
    if (
      ![main.webContents, popup.webContents].includes(e.sender) ||
      e.senderFrame !== e.sender.mainFrame
    )
      throw Error('Invalid sender')
    try {
      return { value: await action(op, data) }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  })
  main = windowFor(false)
  popup = windowFor(true)
  main.once('ready-to-show', () => show())
  popup.on('blur', () => popup.hide())
  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 24, height: 24 }))
  tray.setToolTip('Medusa · Agent usage')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Medusa', click: () => show() },
      { label: 'Quit Medusa', click: () => app.quit() },
    ]),
  )
  tray.on('click', () => {
    if (popup.isVisible()) return popup.hide()
    const pt = screen.getCursorScreenPoint(),
      a = screen.getDisplayNearestPoint(pt).workArea
    popup.setPosition(
      Math.max(a.x, Math.min(pt.x - 190, a.x + a.width - 390)),
      Math.max(a.y, Math.min(pt.y, a.y + a.height - 590)),
    )
    popup.show()
    popup.focus()
    if (!smoke) void engine.refresh()
  })
  if (!smoke) {
    void engine.refresh()
    setInterval(() => {
      if (engine.controller || popup.isVisible() || main.isVisible()) void engine.refresh()
    }, 120000)
  }
})
