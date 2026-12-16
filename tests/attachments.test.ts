import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AttachmentFiles } from '../src/attachment-files'

let home: string
let files: AttachmentFiles
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'medusa-attachments-'))
  files = new AttachmentFiles(home)
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

it('keeps a short, valid Unicode preview and discards an unused snapshot', async () => {
  const source = join(home, 'unicode.txt')
  writeFileSync(source, 'a'.repeat(299) + '😀'.repeat(20000))
  const [file] = await files.pick([source], 5)
  expect(file.preview).toBe('a'.repeat(299))
  expect(files.manifest([file.id])).toEqual([{ id: file.id, name: 'unicode.txt' }])
  files.discard([file.id])
  expect(readdirSync(join(home, 'attachment-files'))).toEqual([])
})

it('keeps exact binary bytes and their extension across restart', async () => {
  const source = join(home, 'archive.zip')
  const bytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(65537, 0xff)])
  writeFileSync(source, bytes)
  const [file] = await files.pick([source], 5)
  expect(file.preview).toBe('')
  const manifest = files.manifest([file.id])
  files.keep([file.id])
  const reopened = new AttachmentFiles(home)
  reopened.cleanUnreferenced([manifest])
  const [reference] = JSON.parse(reopened.prompt(manifest).trimEnd().split('\n').at(-1)!)
  expect(reference.name).toBe('archive.zip')
  expect(reference.path).toMatch(/\.zip$/)
  expect(readFileSync(reference.path)).toEqual(bytes)
})

it('loads a snapshot saved before filenames included extensions', () => {
  const id = '8824ef01-c2c1-4443-988d-9d7c5a0975ca'
  const folder = join(home, 'attachment-files')
  const legacy = join(folder, id)
  mkdirSync(folder)
  writeFileSync(legacy, 'saved text')
  const [reference] = JSON.parse(files.prompt([{ id, name: 'notes.txt' }]).trimEnd().split('\n').at(-1)!)
  expect(reference.path).toBe(legacy)
})

it('rolls back a whole picker batch when a later file cannot be opened', async () => {
  const valid = join(home, 'valid.txt')
  const missing = join(home, 'missing.txt')
  writeFileSync(valid, 'notes')
  await expect(files.pick([valid, missing], 5)).rejects.toThrow('Could not add missing.txt')
  expect(readdirSync(join(home, 'attachment-files'))).toEqual([])
})

it('leaves no staged files when a draft import is aborted', async () => {
  const source = join(home, 'notes.txt')
  writeFileSync(source, 'notes')
  const controller = new AbortController()
  const importing = files.pick([source], 5, controller.signal)
  controller.abort()
  await expect(importing).rejects.toMatchObject({ name: 'AbortError' })
  expect(readdirSync(join(home, 'attachment-files'))).toEqual([])
})
