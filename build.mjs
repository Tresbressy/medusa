import { build } from 'esbuild'
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
mkdirSync('dist', { recursive: true })
await build({
  entryPoints: ['src/main.ts', 'src/preload.ts'],
  platform: 'node',
  external: ['electron'],
  bundle: true,
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
})
await build({ entryPoints: ['src/ui.tsx'], bundle: true, minify: true, outfile: 'dist/ui.js' })
copyFileSync('src/index.html', 'dist/index.html')
// 32-bit Windows icon with the Medusa monogram.
const size = 256,
  icon = Buffer.alloc(62 + size * size * 4 + (size * size) / 8)
icon[2] = 1
icon[4] = 1
icon[10] = 1
icon[12] = 32
icon.writeUInt32LE(icon.length - 22, 14)
icon[18] = 22
icon[22] = 40
icon.writeUInt32LE(size, 26)
icon.writeUInt32LE(size * 2, 30)
icon[34] = 1
icon[36] = 32
for (let i = 0; i < size * size; i++) {
  const x = (i % size) - 128,
    y = 127 - (i >> 8)
  const solid = Math.hypot(Math.max(0, Math.abs(x) - 70), Math.max(0, Math.abs(y) - 70)) < 56
  const stroke =
    Math.abs(y) < 62 &&
    (Math.abs(Math.abs(x) - 59) < 13 ||
      (Math.abs(x) <= 59 && Math.abs(y + 14 - Math.abs(x) * 1.22) < 20))
  icon.writeUInt32LE(stroke ? 0xffffffff : solid ? 0xff7052ec : 0, 62 + i * 4)
}
writeFileSync('dist/icon.ico', icon)
