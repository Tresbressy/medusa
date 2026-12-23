import { it, expect } from 'vitest'
import { request } from 'node:https'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { candidates, identity, invite, subnet } from '../src/phone-network'
import { Remote } from '../src/remote'
import { defaults, type State } from '../src/types'

const network = { id: 'fixture', address: '127.0.0.1', prefix: 24, profile: 'Public', name: 'Test' }
const state = () => ({ root: '', settings: defaults([]), profiles: [], probes: {}, runs: [], events: [], schedules: [], saved: [] } as unknown as State)

it('binds approval to the profile, adapter and subnet, rejecting unknown profiles', () => {
  const nic = { address: '192.168.1.33', family: 'IPv4', cidr: '192.168.1.33/24', internal: false, mac: '00:00:00:00:00:01' } as const
  const nets = { wlan: [{ ...nic, netmask: '255.255.255.0' }] }
  const profile = { InterfaceAlias: 'wlan', InstanceID: 'home', NetworkCategory: 0, Name: 'Test' }
  const [home] = candidates([profile], nets)
  expect(home.profile).toBe('Public')
  expect(subnet(home)('192.168.1.37')).toBe(true)
  expect(subnet(home)('192.168.2.37')).toBe(false)
  expect(candidates([{...profile,NetworkCategory:1}], nets)[0].id).not.toBe(home.id)
  expect(candidates([{...profile,InstanceID:'office'}], nets)[0].id).not.toBe(home.id)
  expect(candidates([{...profile,NetworkCategory:99}], nets)).toHaveLength(0)
})

it('checks identity, approval, revocation, replay and the network grant on TLS', async () => {
  const tls = await identity(network.address)
  const other = await identity(network.address)
  let allowed = false, valid = true, actions = 0
  const remote = new Remote(state, async () => { actions++ }, 'obsolete')
  await remote.start(0, { ...tls, network, approve: async () => allowed, valid: () => valid })
  const port = (remote.server!.address() as {port:number}).port
  const send = (path: string, data?: unknown, token = '', ca = tls.cert) => new Promise<{status:number;body:any}>((resolve,reject) => {
    const req = request({host:network.address,port,path,ca,agent:false,method:data?'POST':'GET',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,'X-Medusa-Request':'0'.repeat(32)}},res=>{
      let body = ''
      res.on('data',d=>body+=d)
      res.on('end',()=>resolve({status:res.statusCode!,body:JSON.parse(body)}))
    })
    req.on('error',reject)
    req.end(JSON.stringify(data))
  })
  try {
    await expect(send('/api/state',undefined,'',other.cert)).rejects.toThrow()
    expect((await send('/api/state',undefined,'obsolete')).status).toBe(401)
    const {code}=remote.issuePair()
    expect((await send('/api/pair',{code,verify:'123456'})).status).toBe(403)
    allowed=true
    const {body:{token}}=await send('/api/pair',{code,verify:'123456'})
    expect(token).toBeTruthy()
    expect((await send('/api/pair',{code,verify:'123456'})).status).toBe(410)
    expect((await send('/api/events?token='+token)).status).toBe(401)
    expect((await send('/api/action',{op:'refresh'},token)).status).toBe(200)
    expect((await send('/api/action',{op:'refresh'},token)).status).toBe(409)
    expect(actions).toBe(1)
    remote.revoke(remote.devices[0].id)
    expect((await send('/api/state',undefined,token)).status).toBe(401)
    valid=false
    await expect(send('/api/state')).rejects.toThrow()
  } finally {remote.stop()}
})

it.runIf(process.env.MEDUSA_INTEROP)('pairs the Rust client to the real Node TLS server',async()=>{
  const tls = await identity(network.address)
  const remote = new Remote(state,async()=>{},'unused')
  await remote.start(0,{...tls,network,valid:()=>true,approve:async()=>true})
  try {
    const port=(remote.server!.address() as {port:number}).port
    const invitation=invite('192.168.1.20:'+port,tls.cert,remote.issuePair().code)
    const {stdout}=await promisify(execFile)('cargo',['test','--locked','--manifest-path','mobile/Cargo.toml','--lib','secure_pairing_interop','--','--ignored'],
       {env:{...process.env,MEDUSA_TEST_INVITE:invitation}})
    expect(stdout).toContain('1 passed')
  } finally {remote.stop()}
},180000)
