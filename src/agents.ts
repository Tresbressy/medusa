// The coding agents that join a run through the Agent Client Protocol: one row each, all served by the one client in
// acp.ts. The commands are the ones each agent's own documentation gives. To add an agent, add its name to
// `moreProviders` in types.ts and a row here.
import { moreProviders, type MoreProvider, type Provider } from './types'

export type AgentRow = {
  bin: string // command name looked up on PATH
  args: string[] // what makes it speak ACP on stdin and stdout
  signIn: string
  site: string // where the person gets it
  // It has a read-only mode, so it may plan and review as well as work.
  lead?: boolean
  // Ran a real task here through the real program, against a stand-in model. Unset: built from its documentation only,
  // and the app says so.
  tried?: boolean
  // Rules for agents that otherwise run commands without asking, passed for one call and never saved.
  env?: (full: boolean, readonly: boolean) => Record<string, string>
}
// OpenCode and Kilo Code allow everything unless told otherwise. Commands and the internet are left out of the
// agent's tools unless the person chose Full access. Medusa's own tools are off too, so a worker never starts a run.
const rules = (name: string) => (full: boolean, readonly: boolean) => ({
  [name]: JSON.stringify({
    ...(full ? {} : { permission: { bash: 'deny', webfetch: 'deny', websearch: 'deny', external_directory: 'deny', edit: readonly ? 'deny' : 'ask' } }),
    mcp: { medusa: { type: 'local', command: ['medusa'], enabled: false } },
  }),
})
export const agents: Record<MoreProvider, AgentRow> = {
  OpenCode: { bin: 'opencode', args: ['acp'], signIn: 'opencode auth login', site: 'https://opencode.ai', lead: true, tried: true, env: rules('OPENCODE_CONFIG_CONTENT') },
  'Gemini CLI': { bin: 'gemini', args: ['--acp'], signIn: 'gemini', site: 'https://geminicli.com', lead: true, tried: true },
  'Qwen Code': { bin: 'qwen', args: ['--acp'], signIn: 'qwen', site: 'https://qwenlm.github.io/qwen-code-docs', lead: true, tried: true },
  'Kilo Code': { bin: 'kilo', args: ['acp'], signIn: 'kilo auth login', site: 'https://kilo.ai', lead: true, tried: true, env: rules('KILO_CONFIG_CONTENT') },
  'Kimi Code': { bin: 'kimi', args: ['acp'], signIn: 'kimi login', site: 'https://moonshotai.github.io/kimi-code', lead: true, tried: true },
  Cline: { bin: 'cline', args: ['--acp'], signIn: 'cline auth', site: 'https://cline.bot' },
  'GitHub Copilot': { bin: 'copilot', args: ['--acp', '--stdio'], signIn: 'copilot login', site: 'https://github.com/features/copilot/cli' },
  Goose: { bin: 'goose', args: ['acp'], signIn: 'goose configure', site: 'https://block.github.io/goose', env: (full) => ({ GOOSE_MODE: full ? 'auto' : 'approve' }) },
  Kiro: { bin: 'kiro-cli', args: ['acp'], signIn: 'kiro-cli login', site: 'https://kiro.dev/cli' },
  Auggie: { bin: 'auggie', args: ['--acp'], signIn: 'auggie login', site: 'https://docs.augmentcode.com/cli' },
  'Factory Droid': { bin: 'droid', args: ['exec', '--output-format', 'acp'], signIn: 'droid', site: 'https://factory.ai' },
  Junie: { bin: 'junie', args: ['--acp', 'true'], signIn: 'junie', site: 'https://junie.jetbrains.com' },
  'Mistral Vibe': { bin: 'vibe-acp', args: [], signIn: 'vibe --setup', site: 'https://docs.mistral.ai/vibe' },
  'Grok Build': { bin: 'grok', args: ['agent', 'stdio'], signIn: 'grok login', site: 'https://docs.grok.com/build' },
  Qoder: { bin: 'qoder', args: ['--acp'], signIn: 'qoder', site: 'https://docs.qoder.com/cli/acp' },
  OpenHands: { bin: 'openhands', args: ['acp'], signIn: 'openhands', site: 'https://docs.openhands.dev' },
  // Any other agent that speaks the protocol, by the command the person gives (setOther).
  'Other agent': { bin: '', args: [], signIn: 'your agent', site: 'https://agentclientprotocol.com/get-started/agents' },
}
export const isMore = (p: Provider): p is MoreProvider => (moreProviders as readonly string[]).includes(p)
// Who may plan and review a run. The agents every install lists always could.
export const canLead = (p: Provider) => !isMore(p) || !!agents[p].lead
// "my-agent acp --flag" as its parts. Only a plain command name: a path or a shell line is refused, since Medusa runs
// it as it stands. An empty line clears it.
export function setOther(line: string) {
  const parts = line.trim().split(/\s+/).filter(Boolean)
  if (parts.length && (!/^[\w.-]{1,64}$/.test(parts[0]) || line.length > 300 || parts.some((x) => /["'`|&;<>^%]/.test(x))))
    throw Error('Give the command as you would type it, such as "my-agent acp"')
  agents['Other agent'] = { ...agents['Other agent'], bin: parts[0] ?? '', args: parts.slice(1), signIn: parts[0] ?? 'your agent' }
}
