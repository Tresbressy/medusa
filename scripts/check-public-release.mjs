// node scripts/check-public-release.mjs [v1.2.1] — anonymous checks only, no installer execution.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const source = 'Tresbressy/medusa'
const publisher = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).build.publish[0]
const stable = /^v\d+\.\d+\.\d+$/

export async function checkPublicRelease(tag, { request = fetch, report = console.log, feed = publisher, includeSource = false } = {}) {
  if (tag !== undefined && !stable.test(tag)) throw Error('Expected a stable release tag such as v1.2.1')
  if (feed?.provider !== 'github' || feed.private || ![feed.owner, feed.repo].every(s => typeof s === 'string' && /^[\w.-]+$/.test(s)))
    throw Error('The first publish destination must be a public GitHub repository')
  const updater = feed.owner + '/' + feed.repo
  const failures = []
  async function get(url, method = 'GET') {
    const res = await request(url, { method, credentials: 'omit', signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw Error(`HTTP ${res.status} at ${url}`)
    return res
  }

  let first
  for (const repo of new Set(includeSource ? [source, updater] : [updater])) {
    const api = 'https://api.github.com/repos/' + repo
    try {
      const info = await (await get(api)).json()
      if (info.private !== false) throw Error('Repository is not public')
      if (repo === source) {
        const license = info.license?.spdx_id
        // Free downloads do not establish the right to redistribute the source.
        report('Source license (informational): ' + (license && license !== 'NOASSERTION' ? license : 'unidentified, review before claiming open source'))
      }
      const release = await (await get(api + '/releases/' + (tag ? 'tags/' + tag : 'latest'))).json()
      const version = release.tag_name
      if (release.draft || release.prerelease || !stable.test(version) || (tag && version !== tag))
        throw Error('Expected a published stable release' + (tag ? ' for ' + tag : ''))
      if (first && first.tag_name !== version) throw Error(`Found ${version}, expected ${first.tag_name}`)
      const exe = 'Medusa-Setup-' + version.slice(1) + '.exe'
      for (const name of [exe, exe + '.blockmap', 'latest.yml', ...(!includeSource ? ['Medusa.apk'] : [])]) {
        const asset = release.assets.find(a => a.name === name)
        if (asset?.state !== 'uploaded' || !(asset.size > 0)) throw Error('Missing or empty asset ' + name)
        const original = first?.assets.find(a => a.name === name)
        if (original && (original.size !== asset.size || (original.digest && asset.digest && original.digest !== asset.digest)))
          throw Error('Different release assets for ' + name)
        await get(`https://github.com/${repo}/releases/download/${version}/${name}`, 'HEAD')
      }
      first = release
      report(`PASS ${repo} ${version} — installer, blockmap and latest.yml reachable anonymously`)
    } catch (err) {
      failures.push(repo + ' — ' + err.message)
    }
  }
  if (failures.length) throw Error(failures.join('\n'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length > 3) throw Error('Usage: node scripts/check-public-release.mjs [v1.2.1]')
    await checkPublicRelease(process.argv[2])
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  }
}
