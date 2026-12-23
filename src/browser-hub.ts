// The shared browser: one page that every agent of a run reads and moves together, so they all see the same thing
// and a page one agent already read does not cost the next one its tokens again. No Electron here: the page is behind
// `Page` (browser-page.ts in the app, a stand-in in tests) and the agents reach the hub through browser-mcp.ts.
import { createHash, randomBytes } from 'node:crypto'

export type Link = { text: string; href: string }
export type Reading = { url: string; title: string; text: string; links: Link[] }
export interface Page {
  load(url: string): Promise<void>
  read(): Promise<Reading>
  back(): Promise<void>
}
export type BrowserEvent = { at: number; agent: string; action: string; detail: string; saved: number }
// What the app shows on the Browser page. The picture of the page is fetched apart (it is large).
export type BrowserState = {
  url: string
  title: string
  version: number // goes up each time the shared page changes
  reads: number // pages handed to agents
  saved: number // tokens agents did not have to read again, roughly
  log: BrowserEvent[] // newest first
}

export const PART = 6000 // characters of page text in one reply
export const tokens = (chars: number) => Math.ceil(chars / 4)
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)

export const allowed = (url: string) => {
  try {
    const u = new URL(url)
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password
  } catch {
    return false
  }
}

// Links as an agent reads them. It opens them by number, so the address only says where a link goes: links on the same
// site show their path, others their site and path, without the query and cut when long. A link to a place on the page
// itself or with the same address as one before it is left out, and the numbers stay those of the full list.
const LINKS = 80
export function listed(links: Link[], page: string, of = links.map((_, i) => i)) {
  const here = new URL(page)
  const seen = new Set<string>()
  const out: string[] = []
  for (const i of of) {
    const l = links[i]
    let to = l.href
    try {
      const u = new URL(l.href)
      const same = u.origin === here.origin
      if (same && u.pathname === here.pathname && u.search === here.search && u.hash) continue
      to = (same ? '' : u.host) + (u.pathname === '/' && !same ? '' : u.pathname) + (u.search ? '?…' : '')
      if (seen.has(u.origin + u.pathname + u.search)) continue
      seen.add(u.origin + u.pathname + u.search)
    } catch {}
    out.push(`[${i + 1}] ${l.text} ${to.length > 60 ? to.slice(0, 59) + '…' : to}`.replace(/  +/g, ' '))
    if (out.length === LINKS) break
  }
  return out
}

export class BrowserHub {
  state: BrowserState = { url: '', title: '', version: 0, reads: 0, saved: 0, log: [] }
  private page?: Reading & { hash: string }
  private keys = new Map<string, string>() // secret in the agent's server address -> the agent it was given to
  private seen = new Map<string, string>() // reader (one call's secret) -> the page hash it last read in full
  private queue: Promise<unknown> = Promise.resolve()
  private spared = 0 // tokens the last reply did not send again

  constructor(
    private view: Page,
    private changed: () => void = () => {},
  ) {}

  // A new secret for one agent call. Its tools are only answered with it, and its actions are logged under the
  // agent's name. One per call, so "unchanged since you last read it" only ever means this same session read it.
  key(agent: string) {
    const k = randomBytes(18).toString('base64url')
    this.keys.set(k, agent)
    return k
  }
  agent(key: string) {
    return this.keys.get(key)
  }
  forget(key: string) {
    this.keys.delete(key)
  }

  // One action at a time: agents share a single page, so two of them never move it at once.
  private serial<T>(f: () => Promise<T>): Promise<T> {
    const next = this.queue.then(f, f)
    this.queue = next.catch(() => {})
    return next
  }
  // Hub actions take the reader: a call's secret from the MCP server, or a plain name.
  private note(reader: string, action: string, detail: string, saved = 0) {
    this.state.saved += saved
    this.state.log.unshift({ at: Date.now(), agent: this.keys.get(reader) ?? reader, action, detail: detail.slice(0, 160), saved })
    this.state.log.length = Math.min(this.state.log.length, 40)
    this.changed()
  }
  private async capture() {
    const r = await this.view.read()
    const text = r.text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    const page = { ...r, text, hash: sha(r.url + '\n' + text) }
    if (page.hash !== this.page?.hash) {
      this.state.version++
      this.state.url = page.url
      this.state.title = page.title
    }
    this.page = page
    return page
  }
  // The text an agent gets: the page's head, one part of its text and its links, numbered for browser_click.
  private reply(agent: string, part = 1) {
    const p = this.page!
    const parts = Math.max(1, Math.ceil(p.text.length / PART))
    const n = Math.min(Math.max(1, Math.floor(part)), parts)
    const full = tokens(p.text.length)
    this.spared = 0
    if (n === 1 && this.seen.get(agent) === p.hash) {
      this.spared = full
      return `${p.title}\n${p.url}\nThe shared page is unchanged since you last read it (version ${this.state.version}). Use browser_find to look for something in it.`
    }
    if (n === 1) this.seen.set(agent, p.hash)
    this.state.reads++
    const links = n === parts ? listed(p.links, p.url) : []
    return [
      `${p.title}\n${p.url}\nShared page version ${this.state.version}` + (parts > 1 ? `, part ${n} of ${parts}` : ''),
      p.text.slice((n - 1) * PART, n * PART),
      n < parts ? `(More: browser_read with part ${n + 1}.)` : '',
      links.length ? 'Links (open one with browser_click):\n' + links.join('\n') : '',
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  open(agent: string, url: string) {
    return this.serial(async () => {
      if (!allowed(url)) throw Error('Only http and https addresses can be opened.')
      // Someone already has this page open: no second load, and an agent that read it gets the short answer.
      if (this.page && this.page.url === url) {
        await this.capture()
        const text = this.reply(agent)
        this.note(agent, 'open', url, this.spared)
        return text
      }
      await this.view.load(url)
      const p = await this.capture()
      const text = this.reply(agent)
      this.note(agent, 'open', p.url)
      return text
    })
  }
  read(agent: string, part = 1) {
    return this.serial(async () => {
      if (!this.page) return 'The shared browser has no page open yet. Open one with browser_open.'
      await this.capture()
      const text = this.reply(agent, part)
      this.note(agent, 'read', this.page.url + (part > 1 ? ' part ' + part : this.spared ? ' (unchanged)' : ''), this.spared)
      return text
    })
  }
  find(agent: string, query: string) {
    return this.serial(async () => {
      if (!this.page) return 'The shared browser has no page open yet. Open one with browser_open.'
      const p = await this.capture()
      const q = query.trim().toLowerCase()
      if (!q) throw Error('Say what to look for.')
      const lines = p.text.split('\n')
      const hits: string[] = []
      for (let i = 0; i < lines.length && hits.length < 12; i++)
        if (lines[i].toLowerCase().includes(q)) hits.push(lines.slice(Math.max(0, i - 1), i + 2).join('\n'))
      const links = listed(p.links, p.url, p.links.flatMap((l, i) => ((l.text + ' ' + l.href).toLowerCase().includes(q) ? [i] : []))).slice(0, 20)
      const out = [
        `${p.title}\n${p.url}`,
        hits.length ? hits.join('\n---\n') : `No text on the page contains "${query}".`,
        links.length ? 'Matching links:\n' + links.join('\n') : '',
      ]
        .filter(Boolean)
        .join('\n\n')
      this.note(agent, 'find', `"${query}" on ${p.url}`, Math.max(0, tokens(p.text.length) - tokens(out.length)))
      return out
    })
  }
  click(agent: string, n: number) {
    return this.serial(async () => {
      const l = this.page?.links[Math.floor(n) - 1]
      if (!l) throw Error('No link ' + n + ' on the shared page. Read the page for its numbered links.')
      if (!allowed(l.href)) throw Error('That link is not an http or https address.')
      await this.view.load(l.href)
      await this.capture()
      const text = this.reply(agent)
      this.note(agent, 'click', `[${n}] ${l.text || l.href}`, this.spared)
      return text
    })
  }
  back(agent: string) {
    return this.serial(async () => {
      if (!this.page) return 'The shared browser has no page open yet.'
      await this.view.back()
      const p = await this.capture()
      const text = this.reply(agent)
      this.note(agent, 'back', p.url, this.spared)
      return text
    })
  }
}
