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
