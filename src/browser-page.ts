// The real page behind the shared browser: an Electron window of its own, hidden until the user asks to watch it.
// It keeps nothing between sessions, downloads nothing, opens no popups and grants no permissions.
import { BrowserWindow, session } from 'electron'
import { allowed, type Page, type Reading } from './browser-hub'

const extract = `(() => {
  const seen = new Set(), links = []
  for (const a of document.querySelectorAll('a[href]')) {
    const href = a.href, text = (a.innerText || a.getAttribute('aria-label') || a.title || '').replace(/\\s+/g, ' ').trim()
    if (!/^https?:/.test(href) || seen.has(href) || !(a.offsetWidth || a.offsetHeight)) continue
    seen.add(href)
    links.push({ text: text.slice(0, 80), href })
    if (links.length >= 200) break
  }
  const text = (document.body ? document.body.innerText : '').slice(0, 200000)
  return { url: location.href, title: document.title, text, links }
})()`

export function sharedWindow(keep: () => boolean, icon?: string) {
  const ses = session.fromPartition('medusa-shared-browser') // not persist: cookies go when Medusa closes
  ses.setPermissionRequestHandler((_w, _p, done) => done(false))
  ses.on('will-download', (e) => e.preventDefault())
  const w = new BrowserWindow({
    width: 1100,
    height: 800,
    show: false,
    title: 'Shared browser · Medusa',
    icon,
    autoHideMenuBar: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (allowed(url)) void w.loadURL(url) // a page that opens a new tab opens it here, in the shared page
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e, url) => {
    if (!allowed(url)) e.preventDefault()
  })
  w.on('close', (e) => {
    if (!keep()) return
    e.preventDefault() // closing it only hides it: the agents keep their page
    w.hide()
  })
  return w
}

export function electronPage(w: BrowserWindow): Page {
  const settle = () => new Promise((ok) => setTimeout(ok, 600)) // scripts that fill the page after load
  return {
    async load(url) {
      if (!allowed(url)) throw Error('Only http and https addresses can be opened.')
      await Promise.race([
        w.loadURL(url),
        new Promise((_, no) => setTimeout(() => no(Error('The page took too long to load.')), 30000)),
      ])
      await settle()
    },
    read: () => w.webContents.executeJavaScript(extract, true) as Promise<Reading>,
    async back() {
      if (!w.webContents.navigationHistory.canGoBack()) throw Error('There is no page to go back to.')
      w.webContents.navigationHistory.goBack()
      await new Promise<void>((ok) => w.webContents.once('did-stop-loading', () => ok()))
      await settle()
    },
  }
}
