import { autoUpdater } from 'electron-updater'
import type { Update } from './types'

// Installers are published to a public repository of their own, apart from the private source, so any copy of
// Medusa can update with no GitHub sign-in. package.json's build.publish lists the same one first, and a test
// checks that both agree.
export const feed = { provider: 'github', owner: 'Tresbressy', repo: 'medusa-releases' } as const
// Plain words for the user. The library's own text can carry request details, so it is never passed on.
function reason(err: any) {
  const code = err?.statusCode
  if (code === 403 || code === 429) return 'GitHub is busy. Try again in a few minutes'
  if (code === 404 || err?.code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND') return 'No release found yet'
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
    autoUpdater.setFeedURL(feed)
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
  // `ask` is a click and reports failures. The timed check stays silent.
  async check(ask: boolean) {
    if (!this.packaged) {
      if (ask) throw Error('Updates work in the installed app')
      return
    }
    const before = this.state.status
    if (!['idle', 'latest', 'available'].includes(before)) return
    this.set({ status: 'checking' })
    try {
      const found = await autoUpdater.checkForUpdates().catch((e) => {
        throw Error(reason(e))
      })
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
