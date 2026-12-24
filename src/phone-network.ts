import { execFile } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import { BlockList } from 'node:net'
import { X509Certificate } from 'node:crypto'
import { generate } from 'selfsigned'
import { promisify } from 'node:util'

export type Network = { id: string; name: string; address: string; prefix: number; profile: string }
type Profile = { InterfaceAlias: string; InstanceID: string; NetworkCategory: number; Name: string }

export function candidates(profiles: Profile[], nets = networkInterfaces()): Network[] {
  return profiles.flatMap(p => {
    const profile = ['Public', 'Private', 'Domain'][p.NetworkCategory]
    if (!profile || !p.InstanceID || !p.Name) return []
    return (nets[p.InterfaceAlias] || []).flatMap(n => {
      if (n.internal || n.family !== 'IPv4' || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)) return []
      const prefix = Number(n.cidr?.split('/')[1])
      if (!(prefix >= 8 && prefix <= 30)) return []
      const id = JSON.stringify([p.InstanceID, p.InterfaceAlias, p.Name, profile, n.mac, n.cidr])
      return [{ id, address: n.address, prefix, profile, name: p.Name + ' · ' + p.InterfaceAlias }]
    })
  })
}

export async function networks() {
  if (process.platform !== 'win32') return []
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-NetConnectionProfile | Select-Object InterfaceAlias,InstanceID,NetworkCategory,Name | ConvertTo-Json -Compress"
  ], { timeout: 6000, windowsHide: true })
  const profiles = JSON.parse(stdout || '[]')
  return candidates(Array.isArray(profiles) ? profiles : [profiles])
}

export function subnet(n: Network) {
  const peers = new BlockList()
  peers.addSubnet(n.address, n.prefix)
  return (ip: string) => peers.check(ip)
}

export async function identity(address: string, saved?: { key: string; cert: string }) {
  if (saved) {
    const cert = new X509Certificate(saved.cert)
    if (cert.checkIP(address) && Date.parse(cert.validTo) > Date.now() + 86400000) return saved
  }
  const pair = await generate([{ name: 'commonName', value: 'Medusa Phone Remote' }], {
    keyType: 'ec', curve: 'P-256', algorithm: 'sha256',
    notBeforeDate: new Date(Date.now() - 300000),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 7, ip: address }] },
    ],
  })
  return { key: pair.private, cert: pair.cert }
}

export type SecureLink = {
  network: Network
  cert: string
  key: string
  valid: () => boolean
  approve: (ip: string, code: string) => Promise<boolean>
}

export function invite(address: string, cert: string, code: string) {
  const der = new X509Certificate(cert).raw.toString('base64url')
  return 'medusa://pair?host=' + address + '&code=' + code + '&cert=' + der
}
