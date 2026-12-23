import { test } from 'node:test'
import assert from 'node:assert/strict'
import { header, row, upsert } from './metrics.mjs'

const data = {
  repo: { stargazers_count: 120, forks_count: 9 },
  releases: [
    { assets: [{ name: 'Medusa-Setup-1.2.1.exe', download_count: 40 }, { name: 'latest.yml', download_count: 300 }, { name: 'Medusa-Setup-1.2.1.exe.blockmap', download_count: 7 }] },
    { assets: [{ name: 'Medusa-Setup-1.2.0.exe', download_count: 10 }, { name: 'latest.yml', download_count: 50 }] },
  ],
  issues: [
    { created_at: '2027-02-05T10:00:00Z', first_reply_at: '2027-02-05T12:00:00Z' },
    { created_at: '2027-02-06T10:00:00Z', first_reply_at: '2027-02-06T16:00:00Z' },
    { created_at: '2027-02-07T10:00:00Z' }, // nobody has replied yet: counted as an issue, not as a reply time
  ],
  prsOpened: 8,
  prsClosed: 6,
  contributors: ['a', 'b', 'c'],
  newContributors: ['c'],
}

test('one row: installer downloads, update checks, median first reply and closure ratio', () => {
  assert.equal(row('2027-02-08', data), '2027-02-08,120,9,50,350,3,4.0,8,6,0.75,3,1')
})

test('empty measures stay empty instead of reading as zero', () => {
  const line = row('2027-02-08', { ...data, issues: [], prsOpened: 0, prsClosed: 0 })
  assert.equal(line.split(',')[6], '')
  assert.equal(line.split(',')[9], '')
})

test('a second run on the same day replaces that day, and days stay in order', () => {
  let csv = upsert('', '2027-02-09,1,0,0,0,0,,0,0,,0,0')
  csv = upsert(csv, '2027-02-08,1,0,0,0,0,,0,0,,0,0')
  csv = upsert(csv, '2027-02-09,2,0,0,0,0,,0,0,,0,0')
  assert.deepEqual(csv.trim().split('\n'), [header, '2027-02-08,1,0,0,0,0,,0,0,,0,0', '2027-02-09,2,0,0,0,0,,0,0,,0,0'])
})
