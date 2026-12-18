// Runs Medusa's own Updater (src/update.ts, bundled to update.cjs by the workflow) in Electron, as the installed
// app does: it must find the newest release on the feed and download its installer, which electron-updater only
// accepts when the file matches the release's sha512. This app says it is version 0.0.1, so any release is newer.
// MEDUSA_CHECK_PRIVATE=owner/repo with GH_TOKEN reads a private repository instead (the CI proof of this harness).
const { app } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

app.whenReady().then(async () => {
  const done = (result, code) => {
    console.log(JSON.stringify(result))
    app.exit(code)
  }
  try {
    // A packaged app reads app-update.yml from its resources; outside one electron-updater reads this file.
    writeFileSync(join(app.getAppPath(), 'dev-app-update.yml'), 'provider: github\nupdaterCacheDirName: medusa-update-check\n')
    const { autoUpdater } = require('electron-updater')
    const { Updater, feed } = require('./update.cjs')
    autoUpdater.forceDevUpdateConfig = true
    const u = new Updater(app.getVersion(), true, () => {})
    const other = process.env.MEDUSA_CHECK_PRIVATE
    const [owner, repo] = other ? other.split('/') : [feed.owner, feed.repo]
    if (other) autoUpdater.setFeedURL({ provider: 'github', owner, repo, private: true, token: process.env.GH_TOKEN })
    await u.check(true)
    if (u.state.status !== 'available') return done({ feed: owner + '/' + repo, state: u.state, ok: false }, 1)
    await u.download()
    done({ feed: owner + '/' + repo, state: u.state, ok: u.state.status === 'ready' }, u.state.status === 'ready' ? 0 : 1)
  } catch (e) {
    done({ error: e instanceof Error ? e.message : String(e), ok: false }, 1)
  }
})
