// What the bridge (connect-bridge.ts) needs without Medusa: the tools, and how to find the app. Kept apart so the
// bridge stays a few kilobytes.
import { readFileSync } from 'node:fs'

export const NAME = 'medusa'
export const INSTRUCTIONS = 'Medusa runs a team of coding agents on one goal in the project open in the Medusa app.'
const str = { type: 'string' } as const
// Every word here is sent to every connected app's model on every call, so they stay short.
export const tools = [
  {
    name: 'medusa_status',
    description: 'List runs, or one run with its steps. wait holds until it changes (45 s at most); use it instead of polling.',
    inputSchema: { type: 'object', properties: { run: str, wait: { type: 'boolean' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'medusa_start',
    description: 'Start a run on a coding goal. The person confirms it in Medusa first.',
    inputSchema: { type: 'object', properties: { goal: str }, required: ['goal'] },
  },
  {
    name: 'medusa_control',
    description: 'Pause, resume or stop a run you started.',
    inputSchema: { type: 'object', properties: { run: str, action: { enum: ['pause', 'resume', 'stop'] } }, required: ['run', 'action'] },
  },
  {
    name: 'medusa_diff',
    description: 'Read what one step of a run changed.',
    inputSchema: { type: 'object', properties: { run: str, step: str, part: { type: 'number' } }, required: ['run', 'step'] },
    annotations: { readOnlyHint: true },
  },
]
// The port and key Medusa wrote for one app (connect.ts), or undefined while it is off.
export const readKey = (file: string): { port: number; key: string } | undefined => {
  try {
    const { port, key } = JSON.parse(readFileSync(file, 'utf8'))
    if (Number.isInteger(port) && port > 0 && port < 65536 && /^[\w-]{20,}$/.test(key)) return { port, key }
  } catch {}
}
