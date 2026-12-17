// Thinking power: one setting per project that picks how strong, and how costly, the models of a run are.
// Low runs cheap, light models with little thinking; each level up runs stronger ones; Max runs the strongest.
// A run takes the level when it starts (Engine.start), so every agent in it, the lead included, follows it.
import type { Power, Probe, Profile } from './types'

export const powerTitle = 'How hard should agents think?'
export const powerLabels: Record<Power, { label: string; detail: string }> = {
  low: { label: 'Low', detail: 'Light, cheap models that answer fast' },
  medium: { label: 'Medium', detail: 'Balanced models with some thinking' },
  high: { label: 'High', detail: 'Strong models that think carefully' },
  max: { label: 'Max', detail: 'The strongest models, thinking the most' },
}

// Claude Code takes these aliases for the newest model of each family, so the ladder never names a retired model.
// Each level also names the model to fall back to when its own is busy or not on the account's plan.
const claude: Record<Power, { model: string; fallback: string; effort?: string }> = {
  low: { model: 'haiku', fallback: 'sonnet' }, // no effort: the light model answers without extended thinking
  medium: { model: 'sonnet', fallback: 'haiku', effort: 'medium' },
  high: { model: 'opus', fallback: 'sonnet', effort: 'high' },
  max: { model: 'fable', fallback: 'opus', effort: 'max' },
}
// Codex reports the models the account can run (Probe.models), so its ladder only picks from that list and
// otherwise keeps the native default. Codex's highest effort is not on every model, so Max stops at high.
const codexEffort: Record<Power, string> = { low: 'low', medium: 'medium', high: 'high', max: 'high' }
// shortcut: a model's tier is read from its name; when Codex reports tiers itself, read them from the probe instead
const light = /astra|mini|nano|lite/i
const strong = /max|pro\b/i

// The profile a run uses at `power`. A model or effort chosen on the profile itself is kept: the level only fills
// what the profile leaves to the provider. Providers without a known ladder (Antigravity, Cursor) are unchanged.
// If the CLI then refuses what was picked, invoke (providers.ts) runs the call once more on the provider's default.
export function tune(p: Profile, power: Power, probe?: Probe): Profile {
  if (p.provider === 'Claude Code') {
    const pick = claude[power]
    if (p.model) return { ...p, effort: p.effort || pick.effort, power }
    return { ...p, model: pick.model, fallback: pick.fallback, effort: p.effort || pick.effort, power }
  }
  if (p.provider === 'Codex') {
    const models = probe?.models ?? []
    const want = power === 'low' ? light : power === 'max' ? strong : null
    const model = p.model || (want && models.find((m) => want.test(m))) || ''
    return { ...p, model, effort: p.effort || codexEffort[power], power }
  }
  return p
}
