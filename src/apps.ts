// The apps that can connect to Medusa, and how each one is told about it: a row each. `tried` means that the real
// program was set up this way and called Medusa's tools (docs/CONNECTIONS.md); the others follow the app's own
// documentation, and the Connections page says so.
import { NAME } from './connect-tools'

export type Dirs = { home: string; appData: string }
export type Command = { command: string; args: string[]; env: Record<string, string> }
export type AppRow = {
  name: string
  // Where its settings are, first existing one wins, else the first is made. Unset: the person pastes the settings.
  files?: (d: Dirs) => string[]
  // Any of these existing means the app is on this PC.
  found: (d: Dirs) => string[]
  at?: string // the object in that file that lists MCP servers
  shape?: (c: Command) => object
  // Its own command line does the setup, for apps whose settings are not JSON or that rewrite them while they run.
  cli?: { bin: string; add: (c: Command) => string[]; remove: string[] }
  then: string // what the person does next
  tried?: true | string // a string says how far the test went
  also?: (d: Dirs) => string[] // where the app itself may move the entry to
}
const usual = (c: Command) => ({ command: c.command, args: c.args, env: c.env })
const typed = (c: Command) => ({ type: 'stdio', ...usual(c) })
const opencode = (c: Command) => ({ type: 'local', command: [c.command, ...c.args], environment: c.env, enabled: true })
const under = (dir: string, ...names: string[]) => names.map((n) => dir + '/' + n)

export const apps: AppRow[] = [
  {
    name: 'VS Code',
    files: (d) => [d.appData + '/Code/User/mcp.json'],
    found: (d) => [d.appData + '/Code/User'],
    at: 'servers',
    shape: typed,
    // VS Code offers to move this file's servers to Copilot's own, which it shares with Copilot CLI.
    also: (d) => [d.home + '/.copilot/mcp-config.json'],
    then: 'Open the chat in Agent mode. VS Code asks once if you trust Medusa.',
    tried: 'Tested with VS Code\u2019s open-source build, without a chat.',
  },
  {
    name: 'Cursor',
    files: (d) => [d.home + '/.cursor/mcp.json'],
    found: (d) => [d.home + '/.cursor'],
    at: 'mcpServers',
    shape: usual,
    then: 'Restart Cursor.',
  },
  {
    name: 'OpenCode',
    files: (d) => under(d.home + '/.config/opencode', 'opencode.jsonc', 'opencode.json'),
    found: (d) => [d.home + '/.config/opencode', d.home + '/.local/share/opencode'],
    at: 'mcp',
    shape: opencode,
    then: 'Restart OpenCode.',
    tried: true,
  },
  {
    name: 'Claude Code',
    found: (d) => [d.home + '/.claude'],
    cli: {
      bin: 'claude',
      add: (c) => ['mcp', 'add', '--scope', 'user', ...Object.entries(c.env).flatMap(([k, v]) => ['--env', k + '=' + v]), '--', NAME, c.command, ...c.args],
      remove: ['mcp', 'remove', '--scope', 'user', NAME],
    },
    then: 'Start a new session in Claude Code.',
    tried: true,
  },
  {
    name: 'Codex',
    found: (d) => [d.home + '/.codex'],
    cli: {
      bin: 'codex',
      add: (c) => ['mcp', 'add', NAME, ...Object.entries(c.env).flatMap(([k, v]) => ['--env', k + '=' + v]), '--', c.command, ...c.args],
      remove: ['mcp', 'remove', NAME],
    },
    then: 'Start a new session in Codex.',
    tried: true,
  },
  {
    name: 'Claude Desktop',
    files: (d) => [d.appData + '/Claude/claude_desktop_config.json'],
    found: (d) => [d.appData + '/Claude'],
    at: 'mcpServers',
    shape: usual,
    then: 'Quit Claude Desktop completely and open it again.',
  },
  {
    name: 'Gemini CLI',
    files: (d) => [d.home + '/.gemini/settings.json'],
    found: (d) => [d.home + '/.gemini/settings.json', d.home + '/.gemini/tmp'],
    at: 'mcpServers',
    shape: usual,
    then: 'Restart Gemini CLI.',
    tried: true,
  },
  {
    name: 'Antigravity',
    files: (d) => [d.home + '/.gemini/config/mcp_config.json'],
    found: (d) => [d.home + '/.gemini/config', d.home + '/.antigravity'],
    at: 'mcpServers',
    shape: usual,
    then: 'Restart Antigravity.',
  },
  {
    name: 'GitHub Copilot CLI',
    files: (d) => [d.home + '/.copilot/mcp-config.json'],
    found: (d) => [d.home + '/.copilot'],
    at: 'mcpServers',
    shape: (c) => ({ type: 'local', ...usual(c), tools: ['*'] }),
    then: 'Restart Copilot CLI.',
  },
  {
    name: 'Qwen Code',
    files: (d) => [d.home + '/.qwen/settings.json'],
    found: (d) => [d.home + '/.qwen'],
    at: 'mcpServers',
    shape: usual,
    then: 'Restart Qwen Code.',
    tried: true,
  },
  {
    name: 'Kilo Code',
    files: (d) => under(d.home + '/.config/kilo', 'kilo.jsonc', 'kilo.json'),
    found: (d) => [d.home + '/.config/kilo', d.home + '/.local/share/kilo'],
    at: 'mcp',
    shape: opencode,
    then: 'Restart Kilo Code.',
    tried: true,
  },
  {
    name: 'Kimi Code',
    files: (d) => [d.home + '/.kimi-code/mcp.json'],
    found: (d) => [d.home + '/.kimi-code'],
    at: 'mcpServers',
    shape: usual,
    then: 'Restart Kimi Code.',
    tried: true,
  },
  {
    name: 'Cline',
    files: (d) => [d.home + '/.cline/data/settings/cline_mcp_settings.json'],
    found: (d) => [d.home + '/.cline'],
    at: 'mcpServers',
    shape: usual,
    then: 'Restart Cline.',
    tried: true,
  },
  {
    name: 'Windsurf (Devin)',
    files: (d) => [d.appData + '/devin/mcp_config.json'],
    found: (d) => [d.appData + '/devin', d.home + '/.codeium/windsurf'],
    at: 'mcpServers',
    shape: usual,
    then: 'Refresh the MCP servers in Cascade.',
  },
  {
    name: 'Zed',
    files: (d) => [d.appData + '/Zed/settings.json'],
    found: (d) => [d.appData + '/Zed'],
    at: 'context_servers',
    shape: usual,
    then: 'Zed picks it up at once.',
  },
  {
    name: 'Kiro',
    files: (d) => [d.home + '/.kiro/settings/mcp.json'],
    found: (d) => [d.home + '/.kiro'],
    at: 'mcpServers',
    shape: usual,
    then: 'Kiro picks it up at once.',
  },
  {
    name: 'Factory Droid',
    files: (d) => [d.home + '/.factory/mcp.json'],
    found: (d) => [d.home + '/.factory'],
    at: 'mcpServers',
    shape: usual,
    then: 'Restart Droid.',
  },
  {
    name: 'Junie',
    files: (d) => [d.home + '/.junie/mcp/mcp.json'],
    found: (d) => [d.home + '/.junie'],
    at: 'mcpServers',
    shape: usual,
    then: 'Restart Junie.',
  },
  {
    name: 'Visual Studio',
    files: (d) => [d.home + '/.mcp.json'],
    found: (d) => [d.home + '/.mcp.json', d.appData + '/Microsoft/VisualStudio'],
    at: 'servers',
    shape: typed,
    then: 'Open Copilot Chat in Agent mode and allow the Medusa tools.',
  },
  {
    name: 'LM Studio',
    files: (d) => [d.home + '/.lmstudio/mcp.json'],
    found: (d) => [d.home + '/.lmstudio'],
    at: 'mcpServers',
    shape: usual,
    then: 'Turn Medusa on in a chat, under Program.',
  },
  // JetBrains keeps these inside the IDE, so its settings are pasted there.
  {
    name: 'JetBrains AI Assistant',
    found: (d) => [d.appData + '/JetBrains'],
    then: 'Paste it in Settings, Tools, AI Assistant, Model Context Protocol, Add.',
  },
  { name: 'Another app', found: () => [], then: 'Paste it where the app lists its MCP servers, or start the command shown in "command" with the same "args" and "env".' },
]
// What the person pastes, in the form most apps share.
export const snippet = (c: Command) => JSON.stringify({ mcpServers: { [NAME]: usual(c) } }, null, 2)
