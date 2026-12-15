import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Medusa is black, white and mint (DESIGN.md). Text holds 4.5:1 and marks 3:1 on every surface in both modes; these
// tests read the tokens straight out of ui.css so a palette edit that breaks contrast fails here.
const css = readFileSync(join(import.meta.dirname, '..', 'src', 'ui.css'), 'utf8')

/** The custom properties declared in the first rule whose selector is exactly `selector`. */
function vars(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  expect(start, selector).toBeGreaterThanOrEqual(0)
  const body = css.slice(start, css.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
const luminance = (c: number[]) => {
  const [r, g, b] = c.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Resolves a token to a hex colour: plain hex, var(--x), or color-mix(in srgb, A p%, B) as the stylesheet writes it.
function resolve(v: Record<string, string>, value: string): number[] {
  const t = value.trim()
  const ref = t.match(/^var\((--[\w-]+)\)$/)
  if (ref) return resolve(v, v[ref[1]])
  const mix = t.match(/^color-mix\(in srgb, (.+?) (\d+)%, (.+)\)$/)
  if (mix) {
    const [a, b, p] = [resolve(v, mix[1]), resolve(v, mix[3]), +mix[2] / 100]
    return a.map((x, i) => x * p + b[i] * (1 - p))
  }
  if (/^#[0-9a-f]{3}$/i.test(t)) return rgb('#' + [...t.slice(1)].map((c) => c + c).join(''))
  expect(t, 'unresolved colour').toMatch(/^#[0-9a-f]{6}$/i)
  return rgb(t)
}

const root = vars(':root')
const themes: Record<string, Record<string, string>> = {
  'Medusa dark': root,
  'Medusa light': { ...root, ...vars(":root[data-theme='light']") },
}
const surfaces = ['--bg', '--panel', '--surface', '--raised', '--high']
const hex = (v: Record<string, string>, token: string) => resolve(v, v[token])

it.each(Object.entries(themes))('%s text tokens meet 4.5:1 on every surface', (_, v) => {
  for (const token of ['--text', '--muted', '--faint', '--accent-ink', '--warn-ink', '--err-ink', '--ok-ink'])
    for (const surface of surfaces)
      expect(contrast(hex(v, token), hex(v, surface)), `${token} on ${surface}`).toBeGreaterThanOrEqual(4.5)
})

it.each(Object.entries(themes))('%s ink on mint (buttons, pills, ticks) meets 4.5:1', (_, v) => {
  expect(contrast(hex(v, '--on-accent'), hex(v, '--accent'))).toBeGreaterThanOrEqual(4.5)
})

it.each(Object.entries(themes))('%s focus ring and marks stand out at 3:1 on every surface', (_, v) => {
  for (const token of ['--focus', '--mark'])
    for (const surface of surfaces)
      expect(contrast(hex(v, token), hex(v, surface)), `${token} on ${surface}`).toBeGreaterThanOrEqual(3)
})

it.each(Object.entries(themes))('%s progress fill stands out at 3:1 on its track and surfaces', (_, v) => {
  // The fill is --accent-ink: mint on dark, near-black on white. Tracks and cards use the raised surfaces.
  for (const surface of ['--raised', '--surface', '--high'])
    expect(contrast(hex(v, '--accent-ink'), hex(v, surface)), surface).toBeGreaterThanOrEqual(3)
})

it('mint ticks and selected tabs get a dark boundary on white (3:1) and a dark tick on mint', () => {
  const light = themes['Medusa light']
  for (const surface of surfaces)
    expect(contrast(hex(light, '--accent-ink'), hex(light, surface)), surface).toBeGreaterThanOrEqual(3)
  for (const v of Object.values(themes))
    expect(contrast(hex(v, '--on-accent'), hex(v, '--accent'))).toBeGreaterThanOrEqual(3)
})

it('holds the approved background, text and mint values', () => {
  const [dark, light] = [themes['Medusa dark'], themes['Medusa light']]
  expect([dark['--bg'], dark['--text'], dark['--accent']].map((x) => x.toUpperCase())).toEqual([
    '#080E0B',
    '#FFFFFF',
    '#B2F0CB',
  ])
  expect([light['--bg'], light['--text'], light['--accent']].map((x) => x.toUpperCase())).toEqual([
    '#FFFFFF',
    '#080E0B',
    '#B2F0CB',
  ])
  expect(dark['--on-accent'].toUpperCase()).toBe('#080E0B')
})

it('uses near-black for focus and accent ink on white, and mint on dark', () => {
  const [dark, light] = [themes['Medusa dark'], themes['Medusa light']]
  expect(light['--focus'].toUpperCase()).toBe('#080E0B')
  expect(light['--accent-ink'].toUpperCase()).toBe('#080E0B')
  expect(dark['--focus'].toUpperCase()).toBe('#B2F0CB')
  expect(dark['--accent-ink'].toUpperCase()).toBe('#B2F0CB')
})

it('keeps blocked and failed in full-strength text, never a hue', () => {
  for (const v of Object.values(themes)) {
    expect(v['--warn']).toBe(v['--text'])
    expect(v['--err']).toBe(v['--text'])
    expect(hex(v, '--err-ink')).toEqual(hex(v, '--text'))
    expect(hex(v, '--warn-ink')).toEqual(hex(v, '--text'))
  }
})

it('has no removed palette selectors or signature gradient tokens', () => {
  expect(css).not.toMatch(/data-palette|data-theme='dark'|--grad\b|--on-grad|--apricot|--rose|--violet|grove|warm/i)
  const tokens = Object.keys(root).join(' ')
  expect(tokens).not.toMatch(/--(canvas|ink|soft|green|red|orange)\b/)
})
