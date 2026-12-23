import { beforeEach, expect, it, vi } from 'vitest'

const lib = vi.hoisted(() => ({
  on: vi.fn(),
  setFeedURL: vi.fn(),
  checkForUpdates: vi.fn(),
  downloadUpdate: vi.fn(),
  quitAndInstall: vi.fn(),
}))
vi.mock('electron-updater', () => ({ autoUpdater: lib }))
const { Updater, feed } = await import('../src/update')
import { readFileSync } from 'node:fs'
const found = { isUpdateAvailable: true, updateInfo: { version: '1.2.0' } }
beforeEach(() => {
  vi.clearAllMocks()
  lib.checkForUpdates.mockResolvedValue(found)
  lib.downloadUpdate.mockResolvedValue([])
})

it('checks, downloads, then restarts, and only in that order', async () => {
  const seen: string[] = []
  const u = new Updater('1.1.0', true, () => seen.push(u.state.status))
  await u.download()
  u.restart()
  expect(lib.downloadUpdate).not.toHaveBeenCalled()
  expect(lib.quitAndInstall).not.toHaveBeenCalled()
  await u.check(true)
  expect(u.state).toMatchObject({ status: 'available', next: '1.2.0' })
  // The public releases repository, with no token: any copy updates without a GitHub sign-in.
  expect(lib.setFeedURL).toHaveBeenCalledWith({ provider: 'github', owner: 'Tresbressy', repo: 'medusa-releases' })
  await u.download()
  await u.check(false) // the timed check leaves a finished download alone
  u.restart()
  expect(lib.quitAndInstall).toHaveBeenCalledWith(true, true)
  expect(seen).toEqual(['checking', 'available', 'downloading', 'ready'])
})
it('the timed check never reports a failure; a click does', async () => {
  lib.checkForUpdates.mockRejectedValue(Object.assign(Error('HttpError: 404'), { statusCode: 404 }))
  const u = new Updater('1.1.0', true, () => {})
  await u.check(false)
  expect(u.state.status).toBe('idle')
  await expect(u.check(true)).rejects.toThrow(/^No release found yet$/)
})
it('the installer publishes first to the same public repository the app updates from', () => {
  const publish = JSON.parse(readFileSync('package.json', 'utf8')).build.publish
  expect(publish[0]).toEqual({ ...feed, releaseType: 'release' })
  // Copies from before the move check the private repository, so releases still go there too for now.
  expect(publish[1]).toMatchObject({ owner: 'Tresbressy', repo: 'medusa', private: true })
})
it('a failure gives plain words, never the request, and the button works again', async () => {
  const u = new Updater('1.1.0', true, () => {})
  lib.checkForUpdates.mockRejectedValueOnce(Object.assign(Error('rate limit https://api.github.com/x'), { statusCode: 403 }))
  await expect(u.check(true)).rejects.toThrow(/^GitHub is busy/)
  await u.check(true)
  lib.downloadUpdate.mockRejectedValueOnce(Error('ECONNRESET https://github.com/x'))
  await expect(u.download()).rejects.toThrow(/^Could not reach GitHub/)
  expect(u.state.status).toBe('available')
  await u.download()
  expect(u.state.status).toBe('ready')
})
