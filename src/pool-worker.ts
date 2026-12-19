import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { command } from './providers'
import { git, head } from './work'
import { validModel } from './pool'

const limit = 48 * 1024

export async function localModel(
  model: string,
  goal: string,
  context: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!validModel(model)) throw Error('Choose an installed local Ollama model')
  if (!goal.trim() || Buffer.byteLength(goal) + Buffer.byteLength(context) > 16000)
    throw Error('Invalid local task or context')
  const timeout = AbortSignal.timeout(120000)
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout
  async function request(endpoint: string, params: object = {}) {
    stop.throwIfAborted()
    const response = await fetch('http://127.0.0.1:11434/api/' + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, ...params }),
      redirect: 'error',
      signal: stop,
    })
    if (!response.ok || !response.body)
      throw Error('Check Ollama and the installed model (HTTP ' + response.status + ')')
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if ((size += value.length) > 1024 * 1024) {
        await reader.cancel()
        throw Error('Ollama response too large')
      }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }
  // Reject cloud aliases before sending any project data.
  const info = await request('show')
  if (info.remote_host || info.remote_model || info.details?.format !== 'gguf')
    throw Error('Only local GGUF models are supported')
  const result = await request('generate', {
    stream: false,
    prompt:
      'Return a plan or patch for manual review. You have no tools or filesystem access.\nContext:\n' +
      context +
      '\nTask:\n' +
      goal,
    options: { num_predict: 4096 },
  })
  if (
    !result.done ||
    typeof result.response !== 'string' ||
    !result.response.trim() ||
    Buffer.byteLength(result.response) > 24 * 1024
  )
    throw Error('Missing or oversized model response')
  return result.response
}

// Only accept ordinary text diffs produced by exportPatch. Reject renames, links,
// binary data, special modes and paths with ambiguous Windows spellings.
function validate(patch: string) {
  if (!patch || Buffer.byteLength(patch) > limit || /[\0\uFFFD]/.test(patch))
    throw Error('Provide tracked UTF-8 changes up to 48 KB')
  const [prefix, ...files] = patch.split(/^diff --git /m)
  if (prefix || !files.length) throw Error('Invalid Git patch')
  return files.map((file) => {
    const [paths, ...lines] = file.split('\n')
    const name = /^a\/(.+) b\/\1$/.exec(paths)?.[1]
    if (
      !name ||
      name
        .split('/')
        .some(
          (part) =>
            !/^[a-z0-9_. -]+$/i.test(part) ||
            /[. ]$/.test(part) ||
            /^(?:\.git.*|\.env(?:\..*)?|(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?)$/i.test(part),
        )
    )
      throw Error('Unsafe or unsupported file path')
    const added = lines[0] === 'new file mode 100644'
    const deleted = lines[0] === 'deleted file mode 100644'
    if (added || deleted) lines.shift()
    const index = lines.shift() || ''
    const header = (path: string) => (path.includes(' ') ? path + '\t' : path)
    if (
      !/^index [a-f0-9]+\.\.[a-f0-9]+(?: 100644)?$/.test(index) ||
      lines.shift() !== '--- ' + (added ? '/dev/null' : header('a/' + name)) ||
      lines.shift() !== '+++ ' + (deleted ? '/dev/null' : header('b/' + name)) ||
      !lines[0]?.startsWith('@@ ') ||
      lines.some((line) => line && !/^(?:[ +\-]|@@ |\\ No newline at end of file)/.test(line))
    )
      throw Error('Only regular text changes are supported')
    return name
  })
}

export async function exportPatch(root: string) {
  const base = await head(root)
  const patch = await git(
    root,
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    base,
    '--',
  )
  validate(patch)
  return { base, patch }
}

export async function reviewPatch(root: string, base: string, patch: string) {
  const names = validate(patch)
  if (base !== (await head(root))) throw Error('Patch base differs from the current commit')
  const apply = (cwd: string, ...args: string[]) =>
    command('git.exe', ['-c', 'core.hooksPath=NUL', 'apply', ...args, '-'], cwd, undefined, patch, 30000)
  // Git also accepts traditional diffs embedded after a valid Git hunk.
  const stat = (await apply(root, '--numstat', '-z')).split('\0').slice(0, -1)
  if (stat.length !== names.length || stat.some((line, i) => line.replace(/^\d+\t\d+\t/, '') !== names[i]))
    throw Error('Unexpected patch path')
  const path = await mkdtemp(join(tmpdir(), 'medusa-review-'))
  try {
    await git(root, 'worktree', 'add', '--detach', path, base)
  } catch (error) {
    await rmdir(path).catch(() => {})
    throw error
  }
  try {
    await apply(path, '--index', '--whitespace=nowarn')
    return path
  } catch (error) {
    await git(root, 'worktree', 'remove', '--force', path)
    throw error
  }
}
