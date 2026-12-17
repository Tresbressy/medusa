import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// Files sent with a goal from the phone: kept outside every repository (a file in the worktree would block the run)
// under the app's own folder, and named in the goal so the agents can read them. At most 3 files of 10 MB each.
export function saveAttachments(root: string, files: { name: unknown; data: unknown }[]) {
  if (files.length > 3) throw Error('Attach up to 3 files')
  if (!files.length) return ''
  // Every file is checked before any is written, so a bad one leaves nothing behind.
  const checked = files.map((f, i) => {
    if (typeof f?.data !== 'string' || typeof f?.name !== 'string') throw Error('Unreadable attachment')
    const bytes = Buffer.from(f.data, 'base64')
    if (bytes.length > 10 * 1024 * 1024) throw Error(f.name + ' is over 10 MB')
    // the base name only, with nothing a path could use, so a name can never point outside the folder
    const name = (f.name.split(/[\\/]/).pop() ?? '').replace(/[^\w.\- ]/g, '_').slice(0, 120) || 'file'
    return { name: i + '-' + name, bytes }
  })
  const dir = join(root, randomUUID().slice(0, 8))
  mkdirSync(dir, { recursive: true })
  const paths = checked.map(({ name, bytes }) => {
    const path = join(dir, name)
    writeFileSync(path, bytes)
    return path
  })
  return '\n\nAttached files (read them from these paths):\n' + paths.map((p) => '- ' + p).join('\n')
}
