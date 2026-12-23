// A finished run as one vertical 1080 × 1920 picture, the size of a phone story or a short video, so people can show
// what their agents did together. Built as SVG text here and turned into a PNG by the main process (main.ts).
import type { Run } from './types'
import { repoUrl } from './star'

export const RECAP_WIDTH = 1080
export const RECAP_HEIGHT = 1920

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

// Greedy word wrap to `width` characters, at most `lines` lines, the last one ending in … when text is left over.
export function wrap(text: string, width: number, lines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const out: string[] = []
  let line = ''
  for (const w of words) {
    const word = w.length > width ? w.slice(0, width - 1) + '…' : w
    if (!line) line = word
    else if ((line + ' ' + word).length <= width) line += ' ' + word
    else {
      out.push(line)
      line = word
    }
  }
  if (line) out.push(line)
  if (out.length <= lines) return out
  const kept = out.slice(0, lines)
  const last = kept[lines - 1]
  kept[lines - 1] = (last.length >= width ? last.slice(0, width - 1) : last) + '…'
  return kept
}

// The plain facts the picture shows, also used by tests.
export function recapFacts(run: Run, now = Date.now()) {
  const done = run.tasks.filter((t) => t.status === 'accepted')
  const byAgent = new Map<string, number>()
  for (const t of done) {
    const name = (t.agent ?? run.profiles.find((p) => p.id === t.worker)?.provider ?? 'Agent').split(' · ')[0]
    byAgent.set(name, (byAgent.get(name) ?? 0) + 1)
  }
  const end = Math.max(run.created, ...done.map((t) => t.finished ?? 0)) || now
  const minutes = Math.max(1, Math.round(((done.length ? end : now) - run.created) / 60000))
  return {
    goal: run.goal,
    done: done.length,
    total: run.tasks.length,
    minutes,
    agents: [...byAgent.entries()].sort((a, b) => b[1] - a[1]),
    lead: run.leadAgent?.split(' · ')[0],
    relays: run.tasks.filter((t) => t.relay).map((t) => ({ from: t.relay!, to: (t.agent ?? '').split(' · ')[0] })),
    decisions: run.decisions?.length ?? 0,
    usd: run.spent?.usd ?? 0,
  }
}

const duration = (m: number) => (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 ? (m % 60) + ' min' : '')).trim()

export function recap(run: Run, now = Date.now()): string {
  const f = recapFacts(run, now)
  const font = `font-family="Segoe UI, Inter, Helvetica, Arial, sans-serif"`
  const parts: string[] = []
  let y = 300
  for (const line of wrap(f.goal, 24, 4)) {
    parts.push(`<text x="96" y="${y}" font-size="76" font-weight="700" fill="#f5f3ff" ${font}>${esc(line)}</text>`)
    y += 92
  }
  y += 40
  const stats: [string, string][] = [
    [`${f.done}/${f.total}`, 'tasks done'],
    [String(f.agents.length), f.agents.length === 1 ? 'agent' : 'agents'],
    [duration(f.minutes), 'start to finish'],
  ]
  stats.forEach(([value, label], i) => {
    const x = 96 + i * 300
    parts.push(
      `<rect x="${x}" y="${y}" width="276" height="200" rx="32" fill="#1e1b2e" stroke="#3b3355"/>`,
      `<text x="${x + 32}" y="${y + 100}" font-size="60" font-weight="700" fill="#c4b5fd" ${font}>${esc(value)}</text>`,
      `<text x="${x + 32}" y="${y + 156}" font-size="32" fill="#a1a1aa" ${font}>${esc(label)}</text>`,
    )
  })
  y += 290
  parts.push(`<text x="96" y="${y}" font-size="34" font-weight="600" fill="#a1a1aa" letter-spacing="2" ${font}>THE TEAM</text>`)
  y += 30
  for (const [name, count] of f.agents.slice(0, 5)) {
    const lead = name === f.lead ? ' · lead' : ''
    parts.push(
      `<rect x="96" y="${y}" width="888" height="104" rx="28" fill="#17141f" stroke="#2e2840"/>`,
      `<circle cx="152" cy="${y + 52}" r="14" fill="#8b5cf6"/>`,
      `<text x="190" y="${y + 66}" font-size="42" font-weight="600" fill="#f5f3ff" ${font}>${esc(name + lead)}</text>`,
      `<text x="952" y="${y + 66}" font-size="38" fill="#c4b5fd" text-anchor="end" ${font}>${count} ${count === 1 ? 'task' : 'tasks'}</text>`,
    )
    y += 124
  }
  const highlights: string[] = []
  for (const r of f.relays.slice(0, 2))
    highlights.push(r.to ? `${r.to} picked up ${r.from}'s work after a usage limit` : `Work carried over after ${r.from}'s usage limit`)
  if (f.decisions) highlights.push(`${f.decisions} shared ${f.decisions === 1 ? 'decision' : 'decisions'} kept the agents in step`)
  if (f.usd > 0) highlights.push(`$${f.usd.toFixed(2)} of agent usage`)
  if (highlights.length) {
    y += 40
    for (const h of highlights.slice(0, 3)) {
      // Kept clear of the footer: a run with many agents shows fewer highlights.
      if (y > 1700) break
      for (const line of wrap(h, 44, 2)) {
        parts.push(`<text x="96" y="${y}" font-size="38" fill="#e4e4e7" ${font}>${esc(line)}</text>`)
        y += 50
      }
      y += 16
    }
  }
  const site = repoUrl.replace(/^https?:\/\//, '')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${RECAP_WIDTH}" height="${RECAP_HEIGHT}" viewBox="0 0 ${RECAP_WIDTH} ${RECAP_HEIGHT}">
<defs><linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${RECAP_HEIGHT}"><stop offset="0" stop-color="#1a1033"/><stop offset="1" stop-color="#09090b"/></linearGradient></defs>
<rect x="0" y="0" width="${RECAP_WIDTH}" height="${RECAP_HEIGHT}" fill="url(#bg)"/>
<circle cx="140" cy="150" r="44" fill="none" stroke="#8b5cf6" stroke-width="10"/>
<text x="210" y="168" font-size="52" font-weight="700" fill="#f5f3ff" ${font}>Medusa</text>
<text x="984" y="166" font-size="32" fill="#a1a1aa" text-anchor="end" ${font}>Run recap</text>
${parts.join('\n')}
<text x="96" y="1790" font-size="36" font-weight="600" fill="#f5f3ff" ${font}>Many AI coding agents, one goal.</text>
<text x="96" y="1846" font-size="32" fill="#a1a1aa" ${font}>Free and open source · ${esc(site)}</text>
</svg>`
}
