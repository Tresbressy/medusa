// Puts Medusa into another app's list of MCP servers and takes it out again, touching nothing else in the file:
// comments, order and layout stay (jsonc-parser). The file as it was
// before the last change is kept in Medusa's own folder.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, normalize } from 'node:path'
import { applyEdits, modify, parse, type ParseError } from 'jsonc-parser'
import { apps, type AppRow, type Command, type Dirs } from './apps'
import { NAME } from './connect-tools'

export type Setup = 'no' | 'yes' | 'stale' // stale: it points at a Medusa that is somewhere else now
export const row = (name: unknown): AppRow => {
  const a = apps.find((x) => x.name === name)
  if (!a) throw Error('Unknown app')
  return a
}
const file = (a: AppRow, d: Dirs) => {
  const all = a.files!(d).map(normalize)
  return all.find((f) => existsSync(f)) ?? all[0]
}
export const found = (a: AppRow, d: Dirs) => a.found(d).some((p) => existsSync(p))
function read(path: string) {
  if (!existsSync(path)) return { text: '', data: {} as any }
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  const errors: ParseError[] = []
  const data = text.trim() ? parse(text, errors, { allowTrailingComma: true }) : {}
  // A file that is broken already, or isn't a list of settings, is the person's to mend. Nothing is written to it.
  if (errors.length || !data || typeof data !== 'object' || Array.isArray(data))
    throw Error('Medusa could not read ' + path + ', so it left it alone. Fix that file, or paste the settings yourself.')
  return { text, data }
}
// Set up when an entry starts this very Medusa with this app's own key file, however the app has rewritten the rest.
export function setup(a: AppRow, d: Dirs, c: Command): Setup {
  if (!a.files) return 'no'
  const entries = [...a.files(d).map((f) => [f, a.at!]), ...(a.also?.(d) ?? []).map((f) => [f, 'mcpServers'])].flatMap(([f, at]) => {
    try {
      return read(normalize(f)).data[at]?.[NAME] ?? []
    } catch {
      return []
    }
  })
  const has = (e: object, s: string) => JSON.stringify(e).includes(JSON.stringify(s))
  return !entries.length ? 'no' : entries.some((e) => [c.command, ...c.args].every((s) => has(e, s))) ? 'yes' : 'stale'
}
// `c` puts it in, undefined takes it out. An entry the app moved to a file it shares with
// another app stays there: it does nothing once Medusa has dropped the key.
export function change(a: AppRow, d: Dirs, c: Command | undefined, backups: string) {
  if (c) return edit(a, file(a, d), a.at!, c, backups)
  for (const f of a.files!(d)) if (existsSync(f)) edit(a, normalize(f), a.at!, undefined, backups)
}
function edit(a: AppRow, path: string, at: string, c: Command | undefined, backups: string) {
  const { text, data } = read(path)
  if (!c && data[at]?.[NAME] === undefined) return
  const list = data[at]
  if (list !== undefined && (!list || typeof list !== 'object' || Array.isArray(list)))
    throw Error('Medusa could not read ' + path + ', so it left it alone. Paste the settings yourself.')
  const tab = /^(\t| +)\S/m.exec(text)?.[1] ?? '  '
  const formattingOptions = { insertSpaces: tab !== '\t', tabSize: tab === '\t' ? 1 : tab.length, eol: text.includes('\r\n') ? '\r\n' : '\n' }
  const start = text.trim() ? text : '{}'
  const next = applyEdits(start, modify(start, [at, NAME], c && a.shape!(c), { formattingOptions }))
  mkdirSync(dirname(path), { recursive: true })
  if (existsSync(path)) {
    mkdirSync(backups, { recursive: true })
    copyFileSync(path, join(backups, a.name.replace(/\W+/g, '-') + '-' + basename(path)))
  }
  writeFileSync(path, next)
}
