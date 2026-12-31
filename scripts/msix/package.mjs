import { Resvg } from '@resvg/resvg-js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const { build, productName, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const release = join(root, 'release')
const staging = resolve(root, process.argv[2] ?? 'release/msix-build/win-unpacked')
const insideRelease = relative(release, staging)
if (!insideRelease || insideRelease === '..' || insideRelease.startsWith('..' + sep) || isAbsolute(insideRelease)) {
  throw Error('MSIX staging must be inside the release directory')
}
const appExe = `${productName}.exe`
if (!existsSync(join(staging, appExe))) throw Error('Build the unpacked x64 app before packaging MSIX')

const kits = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Windows Kits/10/bin')
const makeAppx = process.env.MEDUSA_MAKEAPPX || (existsSync(kits) && readdirSync(kits)
  .filter((name) => /^10\.0\.\d+\.\d+$/.test(name))
  .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  .map((name) => join(kits, name, 'x64/makeappx.exe'))
  .find(existsSync))
if (!makeAppx) throw Error('Install Windows SDK packaging tools or set MEDUSA_MAKEAPPX')

const xml = (value) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('MSIX needs a three-part numeric version')
const publisher = process.env.MEDUSA_MSIX_PUBLISHER || 'CN=Medusa Development'
const manifest = readFileSync(new URL('./AppxManifest.xml', import.meta.url), 'utf8')
  .replaceAll('@APP_ID@', xml(build.appId))
  .replaceAll('@APP_EXE@', xml(appExe))
  .replaceAll('@PRODUCT@', xml(productName))
  .replaceAll('@PUBLISHER@', xml(publisher))
  .replaceAll('@VERSION@', version + '.0')
writeFileSync(join(staging, 'AppxManifest.xml'), manifest)

const assets = join(staging, 'msix-assets')
mkdirSync(assets, { recursive: true })
const logo = readFileSync(join(root, 'src/medusa.svg'), 'utf8')
for (const [name, width] of [['StoreLogo', 50], ['Square44x44Logo', 44], ['Square150x150Logo', 150]]) {
  const png = new Resvg(logo, { fitTo: { mode: 'width', value: width } }).render()
  writeFileSync(join(assets, name + '.png'), png.asPng())
}

const output = resolve(root, 'release', `${productName}-${version}-x64.msix`)
mkdirSync(dirname(output), { recursive: true })
execFileSync(makeAppx, ['pack', '/d', staging, '/p', output, '/o'], { stdio: 'inherit', windowsHide: true })
console.log(output)
