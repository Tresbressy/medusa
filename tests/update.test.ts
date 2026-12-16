import { beforeEach, expect, it, vi } from 'vitest'

const login = { out: 'protocol=https\nhost=github.com\nusername=a\npassword=secret-token\n' }
const asked: string[] = []
vi.mock('node:child_process', () => ({
  execFile: (_: string, args: string[], o: any, done: (e: unknown, out: string) => void) => {
    asked.push(args[1] + ' ' + o.env.GCM_INTERACTIVE)
    queueMicrotask(() => done(login.out ? null : Error('no login'), login.out))
    return { stdin: { on() {}, end() {} } }
  },
}))
const lib = vi.hoisted(() => ({
  on: vi.fn(),
  setFeedURL: vi.fn(),
  checkForUpdates: vi.fn(),
  downloadUpdate: vi.fn(),
  quitAndInstall: vi.fn(),
}))
vi.mock('electron-updater', () => ({ autoUpdater: lib }))
const { Updater } = await import('../src/update')
const found = { isUpdateAvailable: true, updateInfo: { version: '1.2.0' } }
beforeEach(() => {
  vi.clearAllMocks()
  asked.length = 0
  login.out = 'username=a\npassword=secret-token\n'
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
  expect(lib.setFeedURL.mock.calls[0][0].token).toBe('secret-token')
  await u.download()
  await u.check(false) // the timed check leaves a finished download alone
  u.restart()
  expect(lib.quitAndInstall).toHaveBeenCalledWith(true, true)
  expect(seen).toEqual(['checking', 'available', 'downloading', 'ready'])
  expect(JSON.stringify(u.state)).not.toContain('secret-token')
})
it('the timed check never asks for a sign-in and never reports', async () => {
  login.out = ''
  const u = new Updater('1.1.0', true, () => {})
  await u.check(false)
  expect(asked).toEqual(['fill never'])
  expect(u.state.status).toBe('idle')
  await expect(u.check(true)).rejects.toThrow('Sign in to GitHub')
})
it('a failure gives plain words, never the request, and the button works again', async () => {
  const u = new Updater('1.1.0', true, () => {})
  lib.checkForUpdates.mockRejectedValueOnce(Object.assign(Error('authorization: token secret-token'), { statusCode: 401 }))
  await expect(u.check(true)).rejects.toThrow(/^GitHub refused the sign-in saved on this PC$/)
  await u.check(true)
  lib.downloadUpdate.mockRejectedValueOnce(Error('ECONNRESET secret-token'))
  await expect(u.download()).rejects.toThrow(/^Could not reach GitHub/)
  expect(u.state.status).toBe('available')
  await u.download()
  expect(u.state.status).toBe('ready')
})
