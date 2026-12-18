import { expect, it } from 'vitest'
import { Remote, addresses, port, privateIP, publicFrom, reaches, refreshNetworks } from '../src/remote'

const nic = (address: string, family: 'IPv4' | 'IPv6' = 'IPv4', internal = false) =>
  ({ address, family, internal, netmask: '', mac: '', cidr: null }) as any

it('only private, link-local and loopback addresses count as the private network', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.9', '192.168.1.20', '169.254.3.4', '::ffff:192.168.1.20', '::1', 'fd12:3456::1', 'fe80::1'])
    expect(privateIP(ip), ip).toBe(true)
  for (const ip of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.64.0.1', '203.0.113.7', '::ffff:8.8.8.8', '2001:db8::1', ''])
    expect(privateIP(ip), ip).toBe(false)
})

it('reads the Windows network profiles, whether one network or many, as a number or a name', () => {
  expect([...publicFrom('{"InterfaceAlias":"Wi-Fi","NetworkCategory":0}')]).toEqual(['Wi-Fi'])
  expect([...publicFrom('[{"InterfaceAlias":"Wi-Fi","NetworkCategory":1},{"InterfaceAlias":"Ethernet","NetworkCategory":"Public"},{"InterfaceAlias":"Work","NetworkCategory":2}]')]).toEqual(['Ethernet'])
  expect(publicFrom('').size).toBe(0)
})

it('offers the phone only private addresses, and none on a network Windows marks Public', () => {
  const nets = { 'Wi-Fi': [nic('192.168.1.20'), nic('fe80::1', 'IPv6')], Cafe: [nic('10.1.2.3')], Modem: [nic('203.0.113.7')], lo: [nic('127.0.0.1', 'IPv4', true)] }
  expect(addresses(nets, new Set())).toEqual(['192.168.1.20:' + port, '10.1.2.3:' + port])
  expect(addresses(nets, new Set(['Cafe'])).map((a) => a.split(':')[0])).toEqual(['192.168.1.20'])
  expect(reaches('10.1.2.9', '10.1.2.3', nets, new Set(['Cafe']))).toBe(false)
  expect(reaches('::ffff:192.168.1.30', '::ffff:192.168.1.20', nets, new Set(['Cafe']))).toBe(true)
  expect(reaches('203.0.113.50', '192.168.1.20', nets, new Set())).toBe(false)
})

it('still answers the phone on the same machine once the private-network check is in place', async () => {
  const r = new Remote(() => ({}) as any, async () => undefined, 'a'.repeat(48))
  await r.start(0)
  try {
    const res = await fetch('http://127.0.0.1:' + (r.server!.address() as { port: number }).port + '/api/state')
    expect(res.status).toBe(401) // reached the server, which then asks for the token
  } finally {
    r.stop()
  }
})

it.runIf(process.platform === 'win32')('asks Windows for its real network profiles without failing', async () => {
  const found = await refreshNetworks()
  expect(found).toBeInstanceOf(Set)
  console.log('Public networks on this runner:', [...found])
  // A second look within the minute answers at once instead of starting PowerShell again.
  const at = Date.now()
  expect(await refreshNetworks()).toEqual(found)
  expect(Date.now() - at).toBeLessThan(200)
})
