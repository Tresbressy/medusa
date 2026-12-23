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
// What Claude Code 2.1 really sends: usage per window, nothing at the top level.
writeFileSync(
  join(bin, 'claude.js'),
  `const w = (utilization, resetsAt) => ({ utilization, resetsAt, status: 'allowed' })
console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1797376800,
  rateLimitType: 'five_hour', unifiedWindows: { five_hour: w(0.23, 1797376800), seven_day: w(0.03, 1797645600) } } }))
console.log(JSON.stringify({ type: 'result', is_error: false, result: 'ready', total_cost_usd: 0.0123,
  usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 } }))`,
)
writeFileSync(join(bin, 'claude.cmd'), `"%_prog%"  "%dp0%\\claude.js" %*\r\n`)
where.claude = join(bin, 'claude.cmd')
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
      '-c',
      'approval_policy="never"',
      '-c',
      'agents.enabled=false',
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
it('Claude Code usage is read from every window it reports', async () => {
  const limits: unknown[] = []
  const spent: unknown[] = []
  const p = { id: '', provider: 'Claude Code' as const, label: '', model: '', monitor: false, allowUnknown: false }
  const said = await invoke(p, bin, 'hi', true, new AbortController().signal, (_, l, s) => {
    if (l) limits.push(l)
    if (s) spent.push(s)
  })
  expect(said).toBe('ready')
  // The call's own price and tokens, for the run's cost and the benchmark.
  expect(spent).toEqual([{ usd: 0.0123, tokens: 100, input: 10, output: 20, cacheWrite: 30, cacheRead: 40, calls: 1 }])
  expect(limits).toEqual([
    { name: 'five_hour', left: 77, reset: 1797376800000 },
    { name: 'seven_day', left: 97, reset: 1797645600000 },
  ])
})
it('ChatGPT stays a manual handoff', async () => {
  await expect(call('ChatGPT', false)).rejects.toThrow('CLI unavailable')
})
