import {
  app,
  BrowserWindow,
  Tray,
  Menu,
  dialog,
  ipcMain,
  powerMonitor,
  shell,
  screen,
  clipboard,
  nativeImage,
  Notification,
} from 'electron'
import { join, dirname } from 'node:path'
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { diagnostics } from './diagnostics'
import { Engine } from './engine'
import { bench } from './bench'
import { safeStorage } from 'electron'
import { randomBytes } from 'node:crypto'
import { Workspace, overlaps } from './team'
import { exportPatch } from './pool-worker'
import { networks, identity, invite, type Network } from './phone-network'
import { Remote, port, type Device } from './remote'
import { Updater } from './update'
import { saveAttachments } from './attach'
import { Hear, FILES_READY, voiceWords } from './hear'
import { attachmentCount, type RunAttachment } from './attachments'
const organization = {
  openai: process.env.MEDUSA_ORG_OPENAI_KEY ?? process.env.NEXUS_ORG_OPENAI_KEY,
  anthropic: process.env.MEDUSA_ORG_ANTHROPIC_KEY ?? process.env.NEXUS_ORG_ANTHROPIC_KEY,
}
delete process.env.NEXUS_ORG_OPENAI_KEY
delete process.env.NEXUS_ORG_ANTHROPIC_KEY
delete process.env.MEDUSA_ORG_OPENAI_KEY
delete process.env.MEDUSA_ORG_ANTHROPIC_KEY
let workspace: Workspace
let hear: Hear
let remote: Remote | undefined
let updater: Updater
let pickingAttachments: AbortController | undefined
const seen = new Map<string, string>()
const alerts: Record<string, string> = {
  ready: 'Ready to review and merge',
  blocked: 'Blocked and waiting for you',
  merged: 'Merged',
}
import { freshPath } from './providers'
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
// File events accelerate the selected project's opt-in sync. Network drives may
// drop events, so the periodic fallback stays active.
let watcher: FSWatcher | undefined
let watchedRoot = ''
let syncTimer: NodeJS.Timeout | undefined
function scheduleSync() {
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => void syncSelected(), 600)
}
function observeWorkspace(force = false) {
  if (smoke || !workspace || !main || quitting) return
  const root = engine.state.root
  if (!force && watchedRoot === root) return
  watchedRoot = root
  watcher?.close()
  watcher = undefined
  clearTimeout(syncTimer)
  if (!root || !workspace.syncing(root)) return
  const local = engine.store.get<{ team: { dir: string; key: string; owner: string } }>('projects', 'team:' + root)
  if (!local) return
  const { dir, key, owner } = local.team
  try {
    const current = watch(dir, (_, file) => {
      if (current !== watcher || !file?.endsWith('.json')) return
      const manifest = /^(medusa|nexus)-team\.json$/.test(file)
      if (key === owner ? !manifest : manifest) scheduleSync()
    })
    watcher = current
    current.on('error', () => {
      current.close()
      if (watcher === current) watcher = undefined
    })
  } catch { /* Retry on the periodic check when the drive reconnects. */ }
  scheduleSync()
}
async function syncSelected() {
  const root = engine.state.root
  if (!root || quitting || !workspace.syncing(root)) return
  if (workspace.busy) return scheduleSync()
  const previous = workspace.snapshot(root)
  try {
    const result = await action('team', { op: 'sync' })
    if (!result || typeof result !== 'object' || !('team' in result)) return
    if (root !== engine.state.root || quitting) return
    {
      main.webContents.send('pool-change')
      if (
        !main.isFocused() &&
        Notification.isSupported() &&
        result.team?.jobs.some((j) => j.stage === 'Offered' && j.worker === result.key && !previous?.jobs.some((old) => old.id === j.id && old.stage === 'Offered'))
      )
        new Notification({ title: 'Team workspace', body: 'A team task is available for review.', icon })
          .on('click', () => show('Team workspace'))
          .show()
    }
  } catch (e) {
    main.webContents.send('pool-change', String(e).slice(0, 180))
  }
}
function broadcast() {
  observeWorkspace()
  for (const w of [main, popup]) if (w && !w.isDestroyed()) w.webContents.send('state', engine.state)
  remote?.push()
  // One Windows toast when a run reaches a state that needs the user.
  for (const r of engine.state.runs) {
    const was = seen.get(r.id)
    seen.set(r.id, r.status)
    if (was && was !== r.status && alerts[r.status] && Notification.isSupported() && !main?.isFocused())
      new Notification({ title: r.goal.slice(0, 80), body: alerts[r.status], icon })
        .on('click', () => show())
        .show()
  }
}
// Approval belongs to this process and the exact network selected in Settings.
let grant: Network | undefined
let certificate = ''
let generation = 0
let watchNetwork: NodeJS.Timeout | undefined
let lastCheck = 0
let networkNotice = ''
const deviceKey = 'remote-tls-devices'
function devices(): Device[] {
  return (engine.store.get<Device[]>('projects', deviceKey) || []).filter(d => d.expires > Date.now())
}
const saveDevices = (list: Device[]) => engine.store.put('projects', deviceKey, list)
function closeRemote(reason = '') {
  generation++
  clearInterval(watchNetwork)
  remote?.stop()
  remote = undefined
  grant = undefined
  certificate = ''
  networkNotice = reason
  if (reason && main && !main.isDestroyed()) main.webContents.send('remote-pair', { disconnected: true })
}
async function remoteInfo() {
  const phones = (remote?.devices ?? devices()).map(({id, created, expires, used}) => ({id, created, expires, used}))
  const available = grant ? [grant] : await networks()
  return { on: !!grant, networks: available, devices: phones, notice: networkNotice, port }
}
function revokePhone(id: string) {
  if (remote) remote.revoke(id)
  else saveDevices(devices().filter(d => d.id !== id))
  return remoteInfo()
}
async function setRemote(on: boolean, id?: string) {
  closeRemote()
  if (!on) return remoteInfo()
  const epoch = generation
  const selected = (await networks()).find(n => n.id === id)
  if (!selected) throw Error('Network changed. Refresh and select your trusted network.')
  const consent = await dialog.showMessageBox(main, {
    type: 'warning', title: 'Phone remote', message: 'Allow Phone Remote on this network?',
    detail: selected.name + ' · ' + selected.profile + ' · ' + selected.address +
      '\nOnly approve a trusted home or office network. Paired phones can view code and control runs. Windows settings stay unchanged. Approval ends on network change or app exit.',
    buttons: ['Cancel', 'Allow this network'], defaultId: 0, cancelId: 0,
  })
  if (consent.response !== 1 || epoch !== generation) return remoteInfo()
  if (!safeStorage.isEncryptionAvailable()) throw Error('Secure key storage unavailable.')
  const key = 'remote-tls-identity'
  const stored = engine.store.get<string>('projects', key)
  const saved = stored ? JSON.parse(safeStorage.decryptString(Buffer.from(stored,'base64'))) : undefined
  const tls = await identity(selected.address, saved)
  if (epoch !== generation || !(await networks()).some(n => n.id === id) || epoch !== generation)
    throw Error('Network changed. Select it again.')
  if (saved?.cert !== tls.cert) {
    saveDevices([])
    engine.store.put('projects', key, safeStorage.encryptString(JSON.stringify(tls)).toString('base64'))
  }
  const next = new Remote(() => engine.state, phone, randomBytes(32).toString('hex'), e => {
    if (!main.isDestroyed()) main.webContents.send('remote-pair', e)
  }, pcm => hear.hear(pcm, voiceWords(engine.state.root)), () => workspace.snapshot(engine.state.root))
  next.devices = devices()
  next.onDevices = saveDevices
  lastCheck = Date.now()
  const valid = () => generation === epoch && Date.now() >= lastCheck && Date.now() - lastCheck < 15000
  try {
    await next.start(port, { network: selected, ...tls, valid, approve: async (ip, code) => {
      if (!valid()) return false
      show()
      const result = await dialog.showMessageBox(main, {
        type: 'question', title: 'Medusa', message: 'Approve a new phone?',
        detail: 'Phone address ' + ip + '\nVerification number ' + code + '\nOnly approve if the number matches your phone. The phone can read workspace data and control runs for 30 days.',
        buttons: ['Decline','Approve phone'], defaultId: 0, cancelId: 0,
      })
      return result.response === 1 && valid()
    }})
    if (!valid()) throw Error('Network approval expired.')
  } catch (err: any) {
    next.stop()
    throw Error(err.code === 'EADDRINUSE' ? 'Another program is using port ' + port : err.message)
  }
  remote = next
  certificate = tls.cert
  grant = selected
  let checking = false
  watchNetwork = setInterval(async () => {
    if (generation !== epoch) return
    const stop = () => closeRemote('Network changed or could not be verified. Approve a trusted network again.')
    if (!valid()) return stop()
    for (const d of next.devices) if (d.expires <= Date.now()) next.revoke(d.id)
    if (checking || Date.now() - lastCheck < 4000) return
    checking = true
    const available = await networks().catch(() => [])
    if (generation !== epoch) return
    checking = false
    if (!valid() || !available.some(n => n.id === id)) return stop()
    lastCheck = Date.now()
  }, 1000)
  return remoteInfo()
}
// Asks at the PC before a phone's merge or new schedule goes ahead, and answers the phone at once: the phone reads
// the result in the next snapshot. A closed or hidden window is brought forward first so the question is seen.
function confirmAtPC(options: Electron.MessageBoxOptions, then: () => unknown) {
  if (main.isMinimized()) main.restore()
  main.show()
  void dialog
    .showMessageBox(main, options)
    .then(async (r) => {
      if (r.response === 1) await then()
    })
    .catch((e) => console.warn('Phone request not done: ' + (e as Error).message))
  return { note: 'Confirm on your PC' }
}
// Phone actions, limited to the selected repository. Full access, merges and new schedules are decided at the PC.
async function phone(op: string, data: any) {
  const s = engine.state
  const phoneActions = new Map([
    ['poolPause', 'poolPause'], ['poolAccept', 'accept'], ['poolApprove', 'approve'],
    ['poolRelease', 'release'], ['poolAnswer', 'answer'],
  ])
  const phoneOp = phoneActions.get(op)
  if (phoneOp) {
    if (!s.root || s.root !== data.root || workspace.snapshot(s.root)?.revision !== data.revision)
      throw Error('Workspace changed')
    await workspace.act(s.root, phoneOp, { id: data.id, answer: data.answer })
    if (phoneOp === 'approve' && workspace.syncing(s.root)) scheduleSync()
    remote?.push()
    main.webContents.send('pool-change')
    return
  }
  if (op === 'refresh') return engine.refresh()
  if (op === 'start') {
    const files: { name: unknown; data: unknown }[] = Array.isArray(data.files) ? data.files : []
    const text = typeof data.goal === 'string' ? data.goal.trim() : ''
    if ((!text && !files.length) || text.length > 7000) throw Error('Describe the task in under 7,000 characters')
    if (!s.root) throw Error('Select a repository on the PC first')
    return engine.start((text || 'Look at the attached files.') + saveAttachments(join(app.getPath('userData'), 'attachments'), files), s.settings)
  }
  if (op === 'save' || op === 'unsave') return void engine.keep(String(data.goal ?? ''), op === 'save')
  if (op === 'schedule') {
    const goal = String(data.goal ?? '').trim(),
      at = Number(data.at),
      daily = data.daily === true
    if (!goal || goal.length > 7000 || !Number.isFinite(at)) throw Error('Give the goal and a time')
    return confirmAtPC(
      {
        type: 'question',
        buttons: ['Not now', 'Schedule run'],
        cancelId: 0,
        defaultId: 0,
        message: 'Schedule this run from your phone?',
        detail: goal.slice(0, 300) + '\n' + (daily ? 'Every day from ' : 'At ') + new Date(at).toLocaleString(),
      },
      () => engine.schedule(goal, at, daily),
    )
  }
  if (op === 'unschedule') return void engine.unschedule(String(data.id ?? ''))
  if (op === 'access' || op === 'power') {
    if (!s.root) throw Error('Select a repository on the PC first')
    return void engine.settings({ ...s.settings, [op]: data.level }, true)
  }
  const r = s.runs.find((x) => x.id === data.run && x.root === s.root)
  if (!r) throw Error('Run not found')
  // Run again: the same goal as a new run, with the project's settings now.
  if (op === 'again') return engine.start(r.goal, s.settings)
  if (op === 'merge') {
    if (r.status !== 'ready') throw Error('Run is not ready to merge')
    return confirmAtPC(
      {
        type: 'question',
        buttons: ['Keep in review', 'Merge changes'],
        cancelId: 0,
        defaultId: 0,
        message: 'Merge into ' + r.branchBase + '? Your phone asked.',
        detail: r.root + '\n' + r.settings.test + ' · ' + r.tasks.length + ' accepted tasks',
      },
      () => r.status === 'ready' && engine.merge(r),
    )
  }
  return action(op, { run: r.id })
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
      if (!root) throw Error('Choose a repository first')
      // Let a short background sync finish before processing a foreground action.
      const deadline = Date.now() + 5000
      while (workspace.busy && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
      if (root !== engine.state.root || workspace.busy) throw Error('Workspace busy or changed. Please retry.')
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
        if (overlaps(data.dir, root)) throw Error('Choose a separate folder for team data')
      }
      if (data.op === 'review') {
        const local = await workspace.act(root, 'get')
        const team = local.team
        const job = team?.jobs.find((j) => j.id === data.id)
        if (
          !team?.members.some((m) => m.key === local.key && m.cap) ||
          job?.stage !== 'Complete' ||
          !job.patch ||
          !job.base
        )
          throw Error('No patch to review')
        const test = s.settings.test
        const choice = await dialog.showMessageBox(main, {
          message: 'Import this patch into a separate review worktree?',
          detail:
            'Review the diff first. ' +
            (test === 'Manual review'
              ? 'No tests will run.'
              : 'Only run ' + test + ' if you trust this code. Tests can access this PC.') +
            ' Merging requires separate approval.',
          buttons: [
            'Cancel',
            'Import for review',
            ...(test === 'Manual review' ? [] : ['Import and run ' + test]),
          ],
          defaultId: 0,
          cancelId: 0,
        })
        if (choice.response === 0) return local
        if (root !== s.root) throw Error('Repository changed')
        const path = await engine.importPatch(
          job.goal,
          job.base,
          job.patch,
          job.chosen || 'Volunteer',
          choice.response === 2 ? test : 'Manual review',
        )
        return { ...local, message: 'Open Outputs to inspect and merge. Worktree: ' + path }
      }
      if (data.op === 'patch') {
        const { base, patch } = await exportPatch(root)
        const choice = await dialog.showMessageBox(main, {
          message: 'Share all tracked changes with everyone in the workspace?',
          detail:
            'Inspect the changes for secrets first. ' +
            Buffer.byteLength(patch) +
            ' bytes will be shared.\n' +
            patch.slice(0, 1200),
          buttons: ['Cancel', 'Share patch'],
          defaultId: 0,
          cancelId: 0,
        })
        if (choice.response !== 1) return workspace.act(root, 'get')
        data = { op: 'patch', id: data.id, base, patch }
      }
      if (['premium', 'assess', 'approve'].includes(data.op)) {
        const choice = await dialog.showMessageBox(main, {
          buttons: ['Cancel', 'Authorize one call'],
          defaultId: 0,
          cancelId: 0,
          message:
            data.op !== 'premium'
              ? 'Send the task and context to Astra Low?'
              : 'Authorize premium comparison?',
          detail:
            'One organization API call. Up to 4,096 output tokens. Charges depend on the provider. The response is shared with the team.',
        })
        if (choice.response !== 1) return workspace.act(root, 'get')
      }
      if (root !== s.root) throw Error('Repository changed')
      const result = await workspace.act(root, data.op, data)
      if (['create', 'join', 'autoSync'].includes(data.op)) observeWorkspace(true)
      if (!smoke && ['approve', 'submit'].includes(data.op) && workspace.syncing(root)) scheduleSync()
      if (data.op !== 'get') remote?.push()
      return result
    }
    case 'state':
      return s
    // Benchmark (bench.ts): real agent calls on the person's accounts, so it asks first.
    case 'bench': {
      const choice = await dialog.showMessageBox(main, {
        buttons: ['Cancel', 'Run benchmark'],
        defaultId: 0,
        cancelId: 0,
        message: 'Benchmark Medusa?',
        detail:
          'Medusa does three small coding tasks twice in temporary folders: once as one plain agent call and once as a full Medusa run at your thinking power. It uses your agents\u2019 usage and can take a while.',
      })
      if (choice.response === 1) void bench(engine).catch((e) => console.error('Benchmark:', e.message))
      return
    }
    // Voice typing: {warm} as recording starts (loads the model meanwhile), then {pcm} with what was said.
    case 'hear':
      if (data?.warm) return void hear.warm()
      if (!(data?.pcm instanceof Float32Array)) throw Error('Nothing was recorded')
      return hear.hear(data.pcm, voiceWords(s.root))
    case 'remote':
      if (typeof data?.revoke === 'string') return revokePhone(data.revoke)
      return data && typeof data.on === 'boolean' ? setRemote(data.on, data.network) : remoteInfo()
    case 'remotePair':
      if (!remote) throw Error('Turn on the phone remote first')
      if (!grant) throw Error('Approve a network first')
      const challenge = remote.issuePair()
      return { ...challenge, invitation: invite(grant.address + ':' + port, certificate, challenge.code) }
    case 'show':
      show(data)
      return
    case 'refresh':
      freshPath()
      return engine.refresh()
    case 'update':
      if (data === 'check') await updater.check(true)
      if (data === 'download') await updater.download()
      if (data === 'restart') {
        if (engine.controller || engine.merging || workspace.busy)
          throw Error('Pause or finish the active run before updating')
        updater.restart()
      }
      return updater.state
    case 'select': {
      if (workspace.busy) throw Error('Finish the active team operation first')
      const picked = await dialog.showOpenDialog(main, {
        properties: ['openDirectory'],
        title: 'Select a trusted Git repository',
      })
      if (!picked.canceled) await engine.project(picked.filePaths[0])
      return !picked.canceled
    }
    case 'account':
      return engine.account(data.profile, data.link)
    case 'settings':
      // a window's copy may be a moment behind the phone: these two lists change only through their own calls
      return engine.settings({ ...data, saved: s.settings.saved, schedules: s.settings.schedules }, true)
    case 'keep':
      return engine.keep(String(data?.goal ?? ''), data?.on !== false)
    case 'schedule':
      return engine.schedule(String(data?.goal ?? ''), Number(data?.at), data?.daily === true)
    case 'unschedule':
      return engine.unschedule(String(data ?? ''))
    case 'pickAttachments': {
      if (pickingAttachments) throw Error('Already adding files')
      const remaining = attachmentCount - engine.attachments.manifest(data).length
      if (!remaining) throw Error('Add up to 5 files to a task')
      pickingAttachments = new AbortController()
      try {
        const picked = await dialog.showOpenDialog(main, {
          title: 'Add files',
          defaultPath: s.root || undefined,
          properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
        })
        if (picked.canceled) return []
        return await engine.attachments.pick(picked.filePaths, remaining, pickingAttachments.signal)
      } finally {
        pickingAttachments = undefined
      }
    }
    case 'cancelAttachmentPick':
      return pickingAttachments?.abort()
    case 'discardAttachments':
      return engine.attachments.discard(data)
    case 'start':
      return engine.start(data.goal, data.settings, data.attachments)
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
    case 'again':
      return engine.start(r.goal, s.settings)
    case 'resume':
      return engine.resume(r)
    case 'approve':
      return engine.approve(r, data.task)
    case 'cancel':
      return engine.cancel(r)
    case 'pin':
      engine.mine(r)
      if (!t || !['queued', 'blocked'].includes(t.status)) throw Error('Task already started')
      if (data.profile && !r.profiles.some((p) => p.id === data.profile)) throw Error('Unknown profile')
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
    width: small ? 390 : Math.min(1080, screen.getPrimaryDisplay().workArea.width - 32),
    height: small ? 590 : Math.min(850, screen.getPrimaryDisplay().workArea.height - 36),
    minWidth: small ? 390 : 340,
    minHeight: small ? 590 : 480,
    frame: !small,
    show: false,
    alwaysOnTop: small,
    resizable: !small,
    skipTaskbar: small,
    icon,
    backgroundColor: '#080E0B',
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
  w.loadFile(join(__dirname, 'index.html'), {
    hash: small ? 'tray' : process.argv.includes('--team-pool') ? 'team-pool' : '',
  })
  return w
}
app.on('second-instance', () => {
  if (main) show()
})
app.on('before-quit', (e) => {
  if ((engine?.controller || engine?.merging || workspace?.busy) && !quitting) {
    e.preventDefault()
    show()
    dialog.showErrorBox('Work in progress', 'Wait for the active operation to finish or pause the active run before quitting.')
    return
  }
  quitting = true
  watcher?.close()
  clearTimeout(syncTimer)
  closeRemote()
  hear?.stop()
})
app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  app.setAppUserModelId('local.nexus.desktop') // toasts need the installer's app id
  const home = app.getPath('userData')
  const database = existsSync(join(home, 'nexus.sqlite')) ? 'nexus.sqlite' : 'medusa.sqlite'
  engine = new Engine(new Store(join(home, database)), home, broadcast)
  const crashes = diagnostics(engine.store, process.env.MEDUSA_DESKTOP_DSN || '', app.getVersion(), app.isPackaged)
  process.on('uncaughtExceptionMonitor', crashes.markFatal)
  app.on('render-process-gone', (_, __, details) => {
    if (['crashed', 'oom', 'abnormal-exit'].includes(details.reason)) void crashes.report('renderer-crash')
  })
  app.on('child-process-gone', (_, details) => {
    if (['crashed', 'oom', 'abnormal-exit'].includes(details.reason)) void crashes.report('child-crash')
  })
  const voice = join(home, 'voice')
  hear = new Hear(
    app.isPackaged
      ? join(process.resourcesPath, 'medusa-hear.exe')
      : join(__dirname, '../hear/target/release/medusa-hear' + (process.platform === 'win32' ? '.exe' : '')),
    voice,
    (p) => main?.isDestroyed() === false && main.webContents.send('hear', p),
  )
  // Already downloaded: load it now, so the first recording is written down at once.
  if (!smoke && FILES_READY(voice)) hear.warm()
  // Scheduled runs start from here, while Medusa is open (in the tray counts).
  setInterval(() => engine.due(), 30_000).unref()
  try {
    engine.attachments.cleanUnreferenced(engine.store.list<RunAttachment[]>('run_attachments'))
  } catch (error) {
    console.error('Attachment cleanup:', error)
  }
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
      if (op === 'diagnostics') return { value: crashes.settings(data) }
      if (op === 'renderer-error' || op === 'renderer-rejection') {
        void crashes.report(op)
        return {}
      }
      return { value: await action(op, data) }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  })
  updater = new Updater(app.getVersion(), app.isPackaged, () => {
    if (main && !main.isDestroyed()) main.webContents.send('update', updater.state)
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
  // Network approval never survives app exit or system sleep.
  powerMonitor.on('suspend', () => closeRemote('Approve the network again after sleep.'))
  if (!smoke) {
    observeWorkspace(true)
    setInterval(() => {
      if (!watcher) observeWorkspace(true)
      void syncSelected()
    }, 30000)
    void engine.refresh()
    setInterval(() => {
      if (engine.controller || popup.isVisible() || main.isVisible()) void engine.refresh()
    }, 120000)
    void updater.check(false)
    setInterval(() => void updater.check(false), 4 * 3600000)
  }
})
