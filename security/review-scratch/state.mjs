import { createPublicClient, http, keccak256, toHex } from 'viem'
import { NETWORKS, regAbi, loadBrand, STATUS } from '../../ens/config.mjs'
const NET = NETWORKS.sepolia, b = loadBrand()
const pub = createPublicClient({ chain: NET.chain, transport: http(NET.rpc) })
const id = l => BigInt(keccak256(toHex(l)))
const now = (await pub.getBlock()).timestamp
console.log('block time', now, new Date(Number(now)*1000).toISOString())
const s = await pub.readContract({ address: NET.ethRegistry, abi: regAbi, functionName: 'getState', args: [id('midacontext')] })
console.log('midacontext.eth in eth registry', STATUS[s.status], 'expiry', new Date(Number(s.expiry)*1000).toISOString(), 'owner', s.latestOwner)
for (const [name, reg] of [[b.brand, b.registry], ...Object.entries(b.lists)]) {
  const logs = await pub.getContractEvents({ address: reg, abi: regAbi, eventName: 'LabelRegistered', fromBlock: BigInt(b.fromBlock) })
  console.log('--', name, reg, 'logs', logs.length)
  for (const l of logs) {
    const st = await pub.readContract({ address: reg, abi: regAbi, functionName: 'getState', args: [id(l.args.label)] })
    const sub = await pub.readContract({ address: reg, abi: regAbi, functionName: 'getSubregistry', args: [l.args.label] })
    const res = await pub.readContract({ address: reg, abi: regAbi, functionName: 'getResolver', args: [l.args.label] })
    console.log(l.blockNumber, JSON.stringify(l.args.label), 'owner', l.args.owner, 'now', STATUS[st.status], st.latestOwner, 'exp', new Date(Number(st.expiry)*1000).toISOString(), 'sub', sub, 'res', res)
  }
}
console.log('brand resolver (eth reg)', await pub.readContract({ address: NET.ethRegistry, abi: regAbi, functionName: 'getResolver', args: ['midacontext'] }))
for (const n of ['midacontext.eth','repair.midacontext.eth','timing.midacontext.eth','oldmill.midacontext.eth'])
  console.log(n, '->', await pub.getEnsAddress({ name: n }).catch(e => 'ERR ' + e.shortMessage))
