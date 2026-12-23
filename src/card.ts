// What Medusa's shareable pictures have in common: a vertical 1080 × 1920 frame, the size of a phone story or a short
// video, with the project's name and address drawn inside it, because a screenshot loses any link beside it. Built as
// SVG text here; the main process turns it into a PNG (recap-image.ts) and the share dialog shows it as it is.
import { repoUrl } from './star'

export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1920
export const site = repoUrl.replace(/^https?:\/\//, '')

// The dark column of DESIGN.md. A picture has no light mode: it is seen outside the app.
export const ink = { bg: '#080E0B', surface: '#171C1A', line: '#303533', text: '#FFFFFF', muted: '#C4C5C4', faint: '#AEB0AF', mint: '#B2F0CB' }

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

type Style = { size: number; fill?: string; weight?: number; anchor?: 'start' | 'middle' | 'end' }
export const text = (x: number, y: number, s: string, { size, fill = ink.text, weight = 400, anchor = 'start' }: Style) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif">${esc(s)}</text>`
export const box = (x: number, y: number, width: number, height: number, fill: string = ink.surface, stroke: string = ink.line) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="32" fill="${fill}" stroke="${stroke}"/>`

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

export const plural = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's')
export const duration = (m: number) => (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''))
export const compact = (n: number) =>
  n < 1000 ? String(n) : n < 999_500 ? Math.round(n / 1000) + 'k' : (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'

// The white shapes of medusa.svg, without its tile.
const shapes = (svg: string) => svg.match(/<g fill="#fff"[\s\S]*<\/g>/)?.[0].replace(/ id="[^"]*"/g, '') ?? ''

// The whole picture: Medusa's mark and name on top, `body` between y = 300 and y = 1690, the address at the bottom.
export function card(label: string, body: string[], mark = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">
<rect x="0" y="0" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="${ink.bg}"/>
${mark && `<g transform="translate(84 92) scale(0.0563) translate(-136 -136)">${shapes(mark)}</g>`}
${text(mark ? 200 : 96, 160, 'Medusa', { size: 52, weight: 700 })}
${text(984, 158, label, { size: 32, fill: ink.faint, anchor: 'end' })}
${body.join('\n')}
<rect x="96" y="1716" width="888" height="2" fill="${ink.line}"/>
${text(96, 1784, site, { size: 44, weight: 700, fill: ink.mint })}
${text(96, 1836, 'Many AI coding agents, one goal. Free and open source.', { size: 32, fill: ink.faint })}
</svg>`
}

// A post ready to edit, opened in the browser. The picture can't travel in the link, so it is copied for pasting.
export const posts = {
  x: (text: string) => 'https://x.com/intent/post?text=' + encodeURIComponent(text),
  bluesky: (text: string) => 'https://bsky.app/intent/compose?text=' + encodeURIComponent(text),
}
export type ShareTo = 'copy' | 'save' | keyof typeof posts
