// Turns a shareable picture's SVG (card.ts) into a PNG in a hidden window that runs no scripts, so the app's own page keeps its
// strict content security policy. Windows can't be taller than the screen, so the picture is drawn in four strips of
// 1080 × 480 and the strips are joined into one 1080 × 1920 image.
import { BrowserWindow, nativeImage } from 'electron'
import { CARD_HEIGHT, CARD_WIDTH } from './card'

const STRIPS = 4
const STRIP = CARD_HEIGHT / STRIPS

// The same picture, showing only strip `i`.
export function strip(svg: string, i: number) {
  const frame = `width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}"`
  if (!svg.includes(frame)) throw Error('Not a Medusa picture')
  return svg.replace(frame, `width="${CARD_WIDTH}" height="${STRIP}" viewBox="0 ${i * STRIP} ${CARD_WIDTH} ${STRIP}"`)
}

export async function cardPng(svg: string): Promise<Buffer> {
  const w = new BrowserWindow({
    show: false,
    width: CARD_WIDTH,
    height: STRIP,
    useContentSize: true,
    webPreferences: { offscreen: true, javascript: false, sandbox: true },
  })
  try {
    const rows: Buffer[] = []
    for (let i = 0; i < STRIPS; i++) {
      await w.loadURL('data:image/svg+xml;base64,' + Buffer.from(strip(svg, i)).toString('base64'))
      // Gives the strip time to paint before it is captured.
      await new Promise((done) => setTimeout(done, 400))
      let image = await w.webContents.capturePage()
      // On a scaled display the capture can come back larger; every strip is joined at 1080 × 480.
      const size = image.getSize()
      if (size.width !== CARD_WIDTH || size.height !== STRIP)
        image = image.resize({ width: CARD_WIDTH, height: STRIP, quality: 'best' })
      rows.push(image.toBitmap())
    }
    return nativeImage.createFromBitmap(Buffer.concat(rows), { width: CARD_WIDTH, height: CARD_HEIGHT }).toPNG()
  } finally {
    w.destroy()
  }
}
