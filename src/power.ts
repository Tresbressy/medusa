// Thinking power: one setting per project that picks how strong, and how costly, the models of a run are.
// Low gives workers light, cheap models and everyone little thinking; each level up gives more; Max runs the
// strongest models with the most thinking. The lead (the orchestrator) always stays on a strong model.
// A run keeps the level it started with (Run.settings), and the engine tunes each call by role (Engine.as).
import type { Power, Probe, Profile } from './types'

export const powerTitle = 'How hard should agents think?'
export const powerLabels: Record<Power, { label: string; detail: string }> = {
  low: { label: 'Low', detail: 'A strong lead with light, cheap workers' },
  medium: { label: 'Medium', detail: 'A strong lead with balanced workers' },
  high: { label: 'High', detail: 'Strong models that think carefully' },
  max: { label: 'Max', detail: 'The strongest models, thinking the most' },
}

// Claude Code takes these aliases for the newest model of each family, so the ladder never names a retired model.
// Each pick also names the model to fall back to when its own is busy or not on the account's plan.
type Pick = { model: string; fallback: string; effort?: string }
// The lead plans the work and reviews every patch, so it stays on a strong model at every level and only thinks
// less as the level goes down. Workers do the tasks themselves: lower levels give them lighter models too.
const claude: Record<Role, Record<Power, Pick>> = {
  lead: {
    low: { model: 'opus', fallback: 'sonnet', effort: 'low' },
    medium: { model: 'opus', fallback: 'sonnet', effort: 'medium' },
    high: { model: 'opus', fallback: 'sonnet', effort: 'high' },
    max: { model: 'fable', fallback: 'opus', effort: 'max' },
  },
  worker: {
    low: { model: 'haiku', fallback: 'sonnet' }, // no effort: the light model answers without extended thinking
    medium: { model: 'sonnet', fallback: 'haiku', effort: 'medium' },
    high: { model: 'opus', fallback: 'sonnet', effort: 'high' },
    max: { model: 'fable', fallback: 'opus', effort: 'max' },
  },
}
// Codex reports the models the account can run (Probe.models), so its ladder only picks from that list and
// otherwise keeps the native default. Codex's highest effort is not on every model, so Max stops at high.
const codexEffort: Record<Power, string> = { low: 'low', medium: 'medium', high: 'high', max: 'high' }
// shortcut: a model's tier is read from its name; when Codex reports tiers itself, read them from the probe instead
const light = /astra|mini|nano|lite/i
const strong = /max|pro\b/i

// Who a profile is in a run: the lead (plans and reviews) or a worker (does a task).
export type Role = 'lead' | 'worker'

// The profile a run uses at `power` for `role`. A model or effort chosen on the profile itself is kept: the level
// only fills what the profile leaves to the provider. Providers without a known ladder (Antigravity, Cursor) are
// unchanged. If the CLI then refuses what was picked, invoke (providers.ts) runs the call once more on the
// provider's default.
export function tune(p: Profile, power: Power, probe: Probe | undefined, role: Role): Profile {
  if (p.provider === 'Claude Code') {
    const pick = claude[role][power]
    if (p.model) return { ...p, effort: p.effort || pick.effort, power }
    return { ...p, model: pick.model, fallback: pick.fallback, effort: p.effort || pick.effort, power }
  }
  if (p.provider === 'Codex') {
    const models = probe?.models ?? []
    // the lead never gets a light model, only less effort
    const want = power === 'max' ? strong : power === 'low' && role === 'worker' ? light : null
    const model = p.model || (want && models.find((m) => want.test(m))) || ''
    return { ...p, model, effort: p.effort || codexEffort[power], power }
  }
  return p
}

// A small patch (at most this many characters, in at most 3 files) is reviewed on a lighter model at medium
// effort: the lead's strong model is kept for large patches, for Max, and when the profile names its own model.
// shortcut: size stands in for risk; add a check for security-sensitive paths if light reviews miss real bugs.
export const SMALL_PATCH = 6000
export function reviewer(raw: Profile, lead: Profile, power: Power, diff: string): Profile {
  const files = (diff.match(/^diff --git /gm) ?? []).length
  if (power === 'max' || raw.model || diff.length > SMALL_PATCH || files > 3) return lead
  const effort = raw.effort || (power === 'low' ? 'low' : 'medium')
  if (lead.provider === 'Claude Code') return { ...lead, model: 'sonnet', fallback: 'opus', effort }
  if (lead.provider === 'Codex') return { ...lead, effort }
  return lead
}
