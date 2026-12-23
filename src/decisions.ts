// Decisions the agents of one run share: names, interfaces, file layouts or libraries that the other agents must
// follow. A worker writes them as lines starting with DECISION: in its summary. Once the lead accepts that worker's
// change, they're kept on the run and given to every later worker, so parallel agents don't make clashing choices.
export type Decision = { text: string; by: string; task: string; at: number }

const MAX_TEXT = 200
const PER_TASK = 5
const IN_PROMPT = 20

// The DECISION: lines of a worker summary, at most five, each one line of at most 200 characters.
export function extract(summary: string): string[] {
  const found: string[] = []
  for (const line of String(summary ?? '').split(/\r?\n/)) {
    const m = /^\s*(?:[-*•]\s*)?\**DECISION\**\s*:\s*\**\s*(.+?)\s*$/i.exec(line)
    const text = m?.[1].replace(/\s+/g, ' ').trim()
    if (!text) continue
    const clipped = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT - 1).trimEnd() + '…' : text
    if (!found.includes(clipped)) found.push(clipped)
    if (found.length === PER_TASK) break
  }
  return found
}

// Adds a task's decisions to the run's, skipping any the run already has.
export function record(list: Decision[] | undefined, summary: string, by: string, task: string, at = Date.now()): Decision[] {
  const next = [...(list ?? [])]
  for (const text of extract(summary))
    if (!next.some((d) => d.text.toLowerCase() === text.toLowerCase())) next.push({ text, by, task, at })
  return next
}

// What every worker is told: how to share a decision, and the decisions already made, newest last.
export function section(list: Decision[] | undefined): string {
  const ask =
    'If you decide something the other agents on this goal must follow, such as a name, an interface, a file layout or a library, add one line per decision to your summary that starts with DECISION:.'
  const made = (list ?? []).slice(-IN_PROMPT)
  if (!made.length) return ask
  return (
    ask +
    '\nDecisions other agents on this goal already made, accepted by the lead. Follow them unless your task says otherwise:\n' +
    made.map((d) => `- ${d.text} (${d.by})`).join('\n')
  )
}
