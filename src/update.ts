import { execFile } from 'node:child_process'
import { autoUpdater } from 'electron-updater'
import type { Update } from './types'

// The repository is private, so a download needs a GitHub sign-in that can read it. The app carries no key of its
// own: it borrows the sign-in Git keeps on this PC, holds it in memory, and never shows or stores it.
const site = 'protocol=https\nhost=github.com\n'
const credential = (op: 'fill' | 'approve', input: string, ask: boolean) =>
  new Promise<string>((resolve) => {
    const child = execFile(
      'git.exe',
      ['credential', op],
      {
        windowsHide: true,
        timeout: ask ? 300000 : 20000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: ask ? 'auto' : 'never' },
      },
      (err, out) => resolve(err ? '' : out),
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(input + '\n')
  })
// Plain words for the user. The library's own text can carry request details, so it is never passed on.
function reason(err: any) {
  const code = err?.statusCode
  if (code === 401 || code === 403) return 'GitHub refused the sign-in saved on this PC'
  if (code === 404 || err?.code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND')
    return 'No release found. Check that your GitHub account can open the Medusa repository'
  if (err?.code === 'ERR_CHECKSUM_MISMATCH') return 'The download was damaged. Try again'
  return 'Could not reach GitHub. Check your connection and try again'
}
export class Updater {
  state: Update
  constructor(
    version: string,
    private packaged: boolean,
    private changed: () => void,
  ) {
    this.state = { version, status: 'idle' }
    if (!packaged) return
    autoUpdater.autoDownload = false
    // Fetching only the changed parts does not work on a private repository: it downloads the whole installer twice
    // to look for its block map, then starts over.
    autoUpdater.disableDifferentialDownload = true
    autoUpdater.on('error', () => {}) // every call below reports its own failure
    autoUpdater.on('download-progress', (p) => {
      const percent = Math.floor(p.percent)
      if (this.state.status === 'downloading' && percent !== this.state.percent) this.set({ percent })
    })
  }
  private set(next: Partial<Update>) {
    this.state = { ...this.state, ...next }
    this.changed()
  }
  // `ask` is a click: it may open GitHub's sign-in window and reports failures. The timed check stays silent.
  async check(ask: boolean) {
    if (!this.packaged) {
      if (ask) throw Error('Updates work in the installed app')
      return
    }
    const before = this.state.status
    if (!['idle', 'latest', 'available'].includes(before)) return
    this.set({ status: 'checking' })
    try {
      const login = await credential('fill', site, ask)
      const token = /^password=(.+)$/m.exec(login)?.[1].trim()
      if (!token) throw Error('Sign in to GitHub in Git on this PC to get updates')
      autoUpdater.setFeedURL({ provider: 'github', owner: 'agnsha', repo: 'medusa', private: true, token })
      const found = await autoUpdater.checkForUpdates().catch((e) => {
        throw Error(reason(e))
      })
      if (ask) await credential('approve', login, false) // Git remembers a sign-in made just now
      this.set(
        found?.isUpdateAvailable
          ? { status: 'available', next: found.updateInfo.version }
          : { status: 'latest', next: undefined },
      )
    } catch (e) {
      this.set({ status: before })
      if (ask) throw e
    }
  }
  async download() {
    if (this.state.status !== 'available') return
    this.set({ status: 'downloading', percent: 0 })
    try {
      await autoUpdater.downloadUpdate()
      this.set({ status: 'ready' })
    } catch (e) {
      this.set({ status: 'available' })
      throw Error(reason(e))
    }
  }
  restart() {
    if (this.state.status === 'ready') autoUpdater.quitAndInstall(true, true) // silent, then open again
  }
}
