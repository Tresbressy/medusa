import { build } from 'esbuild'
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
mkdirSync('dist', { recursive: true })
// Both bundles' inputs go to dist/meta.json (not shipped) so notices.mjs can list exactly what is bundled.
const main = await build({
  entryPoints: ['src/main.ts', 'src/preload.ts', 'src/connect-bridge.ts'],
  platform: 'node',
  external: ['electron'],
  // Its default build for Node loads its own files at run time, which a bundle doesn't have.
  alias: { 'jsonc-parser': 'jsonc-parser/lib/esm/main.js' },
  bundle: true,
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  metafile: true,
})
const ui = await build({ entryPoints: ['src/ui.tsx'], bundle: true, minify: true, loader: { '.svg': 'text' }, outfile: 'dist/ui.js', metafile: true })
writeFileSync('dist/meta.json', JSON.stringify({ inputs: [...new Set([...Object.keys(main.metafile.inputs), ...Object.keys(ui.metafile.inputs)])].sort() }, null, 1))
copyFileSync('src/index.html', 'dist/index.html')
// Inter, the phone's typeface, ships with the desktop too (src/fonts.css), with its licence
copyFileSync('src/fonts.css', 'dist/fonts.css')
mkdirSync('dist/fonts', { recursive: true })
for (const f of ['Inter-Regular.otf', 'Inter-Medium.otf', 'Inter-SemiBold.otf', 'InterDisplay-SemiBold.otf', 'InterDisplay-Bold.otf', 'OFL.txt'])
  copyFileSync('mobile/assets/fonts/' + f, 'dist/fonts/' + f)
// Windows shell surfaces require ICO. Render each size directly from the SVG.
copyFileSync('src/medusa.svg', 'dist/medusa.svg')
const svg = readFileSync('src/medusa.svg', 'utf8')
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const directory = Buffer.alloc(6 + 16 * sizes.length)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(sizes.length, 4)
let offset = directory.length
const frames = sizes.map((size, index) => {
  // resvg has no CSS viewport. Match the SVG's small-size media rules.
  const weight = size <= 24 ? 40 : size <= 48 ? 18 : 0
  const source = svg.replace('stroke-width="0"', 'stroke-width="' + weight + '"')
  const png = new Resvg(source, { fitTo: { mode: 'width', value: size } }).render().asPng()
  const entry = 6 + index * 16
  directory[entry] = directory[entry + 1] = size % 256
  directory.writeUInt16LE(1, entry + 4)
  directory.writeUInt16LE(32, entry + 6)
  directory.writeUInt32LE(png.length, entry + 8)
  directory.writeUInt32LE(offset, entry + 12)
  offset += png.length
  return png
})
writeFileSync('dist/icon.ico', Buffer.concat([directory, ...frames]))
