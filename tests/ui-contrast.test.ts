import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// The signature gradient carries dark text (.submit, the composer's send button). The comment in ui.css promises
// 4.5:1 across the whole gradient, in both themes and both palettes; this keeps that promise checked.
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

const root = vars(':root')
const themes = {
  'warm light': root,
  'warm dark': { ...root, ...vars(":root[data-theme='dark']") },
  'grove light': { ...root, ...vars(":root[data-palette='grove']") },
  'grove dark': { ...root, ...vars(":root[data-theme='dark']"), ...vars(":root[data-palette='grove']"), ...vars(":root[data-palette='grove'][data-theme='dark']") },
}

it.each(Object.entries(themes))('text on the %s gradient meets 4.5:1 at every stop and in between', (_, v) => {
  expect(v['--grad']).toBe('linear-gradient(135deg, var(--apricot), var(--rose) 52%, var(--violet))')
  const ink = rgb(v['--on-grad'])
  const stops = [v['--apricot'], v['--rose'], v['--violet']].map(rgb)
  for (let s = 0; s < stops.length - 1; s++) {
    for (let i = 0; i <= 20; i++) {
      // browsers blend gradient stops in sRGB, where the blend can be darker than both ends
      const c = stops[s].map((x, k) => x + (stops[s + 1][k] - x) * (i / 20))
      expect(contrast(ink, c), `stop ${s} + ${i * 5} %`).toBeGreaterThanOrEqual(4.5)
    }
  }
})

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

it.each(Object.entries(themes))('the %s start action (flat accent) carries its ink at 4.5:1', (_, v) => {
  expect(contrast(resolve(v, v['--on-grad']), resolve(v, v['--accent']))).toBeGreaterThanOrEqual(4.5)
})

it.each(Object.entries(themes))('the %s focus ring stands out at 3:1 on every surface', (_, v) => {
  const ring = resolve(v, v['--focus'])
  for (const surface of ['--bg', '--panel', '--surface', '--raised'])
    expect(contrast(ring, resolve(v, v[surface])), surface).toBeGreaterThanOrEqual(3)
})
