// Fails when a commit between base and head has no "Signed-off-by:" line from its author.
// Usage: node .github/scripts/dco.mjs <base-sha> <head-sha>
import { execFileSync } from 'node:child_process'

const [base, head] = process.argv.slice(2)
if (!base || !head) {
  console.error('usage: dco.mjs <base> <head>')
  process.exit(2)
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
const shas = git('rev-list', '--no-merges', `${base}..${head}`).split('\n').filter(Boolean)
const missing = []
for (const sha of shas) {
  const [email, ...body] = git('show', '-s', '--format=%ae%n%B', sha).split('\n')
  const signed = body.some((line) => /^Signed-off-by: .+ <(.+)>\s*$/i.test(line) && line.toLowerCase().includes(`<${email.toLowerCase()}>`))
  if (!signed) missing.push(`${sha.slice(0, 7)} ${git('show', '-s', '--format=%s', sha).trim()}`)
}
if (missing.length) {
  console.error(`These commits need a sign-off from their author (git commit -s, or git rebase --signoff):\n${missing.join('\n')}`)
  process.exit(1)
}
console.log(`All ${shas.length} commit(s) are signed off.`)
