import { expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync, symlinkSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Each provider's CLI is replaced by one script that echoes its arguments and stdin back.
const bin = mkdtempSync(join(tmpdir(), 'medusa-cli-'))
// Windows without Developer Mode refuses symlinks; a copy works the same here.
try {
  symlinkSync(process.execPath, join(bin, 'node.exe'))
} catch {
  copyFileSync(process.execPath, join(bin, 'node.exe'))
}
writeFileSync(
  join(bin, 'echo.js'),
  `let input = ''
process.stdin.on('data', (d) => (input += d)).on('end', () => {
  const text = JSON.stringify({ argv: process.argv.slice(2), input })
  if (process.argv.includes('--output-format') && process.argv.includes('json'))
    console.log(JSON.stringify({ response: text }))
  else console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }))
})`,
)
const where: Record<string, string> = { node: join(bin, 'node.exe') }
for (const name of ['codex', 'cursor-agent']) {
  writeFileSync(join(bin, name + '.cmd'), `"%_prog%"  "%dp0%\\echo.js" %*\r\n`)
  where[name] = join(bin, name + '.cmd')
}
vi.mock('node:child_process', async (actual) => ({
  ...(await actual<typeof import('node:child_process')>()),
  execFileSync: (_: string, [query]: string[]) => where[query.split(':').pop()!] ?? '',
}))
const { invoke } = await import('../src/providers')
const call = async (provider: any, readonly: boolean) =>
  JSON.parse(
    await invoke(
      {
        id: '',
        provider,
        label: '',
        model: 'm1',
        effort: 'high',
        monitor: false,
        allowUnknown: false,
      },
      bin,
      'the prompt',
      readonly,
      new AbortController().signal,
      () => {},
    ),
  )

it('Codex gets its exec arguments and the prompt on stdin', async () => {
  expect(await call('Codex', true)).toEqual({
    argv: [
      'exec',
      '--json',
      '--ephemeral',
      '-s',
      'read-only',
      '--model',
      'm1',
      '-c',
      'model_reasoning_effort="high"',
      '-',
    ],
    input: 'the prompt',
  })
})
it('Cursor gets the prompt as an argument and its JSON result is read', async () => {
  expect(await call('Cursor', false)).toEqual({
    argv: ['-p', 'the prompt', '--output-format', 'json', '--model', 'm1'],
    input: '',
  })
})
it('ChatGPT stays a manual handoff', async () => {
  await expect(call('ChatGPT', false)).rejects.toThrow('CLI unavailable')
})
