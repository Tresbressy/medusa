import { expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const where: Record<string, string> = {}
vi.mock('node:child_process', async (actual) => ({
  ...(await actual<typeof import('node:child_process')>()),
  execFileSync: (_: string, [query]: string[]) => where[query.split(':').pop()!] ?? '',
}))
const { cli, quota } = await import('../src/providers')

it('reads Antigravity quota fractions, including exhausted and unavailable buckets', () => {
  const resetTime = '2026-12-21T13:33:06Z'
  const limits = quota({
    groups: [{
      buckets: [
        { name: 'Weekly Limit Remaining', remaining_fraction: 0.9, reset_time: resetTime },
        { name: 'Five Hour Limit Remaining', remaining_fraction: 0, reset_time: resetTime },
        { name: 'Unknown', reset_time: resetTime },
      ],
    }],
  })
  expect(limits.map((limit) => limit.left)).toEqual([90, 0, null])
  expect(limits[0].reset).toBe(Date.parse(resetTime))
})

it('BUG G: finds Claude Code, Antigravity and Cursor installed as npm shims', () => {
  const bin = mkdtempSync(join(tmpdir(), 'medusa-npm-'))
  where.node = join(bin, 'node.exe') + '\r\n'
  writeFileSync(join(bin, 'node.exe'), '')
  const shim = (name: string, target: string) => {
    mkdirSync(join(bin, target, '..'), { recursive: true })
    writeFileSync(join(bin, target), '')
    writeFileSync(
      join(bin, name + '.cmd'),
      `@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (SET "_prog=%dp0%\\node.exe")\r\n"%_prog%"  "%dp0%\\${target}" %*\r\n`,
    )
    where[name] = join(bin, name) + '\r\n' + join(bin, name + '.cmd') + '\r\n'
  }
  shim('claude', 'claude-cli.js')
  shim('agy', 'agy.mjs')
  shim('cursor-agent', 'cursor-agent.exe')
  shim('codex', 'codex.js')
  const js = (file: string) => ({ file: join(bin, 'node.exe'), args: [join(bin, file)] })
  expect(cli('Claude Code')).toEqual(js('claude-cli.js'))
  expect(cli('Antigravity')).toEqual(js('agy.mjs'))
  expect(cli('Codex')).toEqual(js('codex.js'))
  expect(cli('Cursor')).toEqual({ file: join(bin, 'cursor-agent.exe'), args: [] })
})

it('M: a shim whose target has no extension runs that script, never node.exe itself', () => {
  const bin = mkdtempSync(join(tmpdir(), 'medusa-npm-'))
  where.node = join(bin, 'node.exe') + '\r\n'
  writeFileSync(join(bin, 'node.exe'), '')
  writeFileSync(join(bin, 'agy'), '')
  writeFileSync(
    join(bin, 'agy.cmd'),
    `@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (SET "_prog=%dp0%\\node.exe")\r\n"%_prog%"  "%dp0%\\agy" %*\r\n`,
  )
  where.agy = join(bin, 'agy.cmd') + '\r\n'
  expect(cli('Antigravity')).toEqual({
    file: join(bin, 'node.exe'),
    args: [join(bin, 'agy')],
  })
})
it('M: a shim that runs a shell script is not treated as a node script', () => {
  const bin = mkdtempSync(join(tmpdir(), 'medusa-npm-'))
  writeFileSync(join(bin, 'tool.sh'), '')
  writeFileSync(join(bin, 'codex.cmd'), `@ECHO off\r\n"%_prog%"  "%dp0%\\tool.sh" %*\r\n`)
  where.codex = join(bin, 'codex.cmd') + '\r\n'
  expect(cli('Codex')).toBeUndefined()
})
