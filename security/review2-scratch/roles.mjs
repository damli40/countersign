// Review 2: read live role state on Sepolia (read only). Enumerates every EACRolesChanged event on the brand's
// contracts since fromBlock, then reads the current roles of every (resource, account) pair seen.
//   node security/review2-scratch/roles.mjs            (live Sepolia, read only)
//   RPC_URL=http://127.0.0.1:8545 node security/review2-scratch/roles.mjs   (fork)
import { createPublicClient, http, parseAbi, keccak256, toHex, parseAbiItem } from 'viem'
import { sepolia } from 'viem/chains'
import { readFileSync } from 'node:fs'
const b = JSON.parse(readFileSync(new URL('../../ens/brand.json', import.meta.url)))
const RPC = process.env.RPC_URL || 'https://sepolia.gateway.tenderly.co'
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) })
const OPS = '0x62E4287cd2EC4033226eed16e024609c46422404', ADMIN = b.owner
const ETHREG = '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4'
const abi = parseAbi(['function roles(uint256,address) view returns (uint256)',
  'function getState(uint256) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))',
  'function getResolver(string) view returns (address)', 'function getSubregistry(string) view returns (address)',
  'function isApprovedForAll(address,address) view returns (bool)'])
const ev = parseAbiItem('event EACRolesChanged(uint256 indexed resource, address indexed account, uint256 oldRoleBitmap, uint256 newRoleBitmap)')
const reg = parseAbiItem('event LabelRegistered(uint256 indexed tokenId, bytes32 indexed labelHash, string label, address owner, uint64 expiry, address indexed sender)')
const tip = await pub.getBlockNumber()
async function logs(address, event, args, from = BigInt(b.fromBlock)) {
  const out = []
  for (let f = from; f <= tip; f += 30000n) {
    const t = f + 29999n > tip ? tip : f + 29999n
    out.push(...await pub.getLogs({ address, event, args, fromBlock: f, toBlock: t }))
  }
  return out
}
const id = l => BigInt(keccak256(toHex(l)))
const hexr = r => '0x' + r.toString(16)
const contracts = { 'top registry': b.registry, ...Object.fromEntries(Object.entries(b.lists).map(([k, v]) => [k + ' registry', v])),
  'dealer resolver': b.resolver, 'admin resolver': b.adminResolver }
console.log(`block ${tip} via ${RPC.replace(/\/\/.*@/, '//')}`)
for (const [name, addr] of Object.entries(contracts)) {
  const L = await logs(addr, ev)
  // label of each resource, from LabelRegistered on registries
  const R = name.includes('registry') ? await logs(addr, reg) : []
  const labelOf = new Map()
  for (const r of R) labelOf.set((r.args.tokenId >> 32n), r.args.label)
  const pairs = new Map()
  for (const l of L) pairs.set(`${l.args.resource}|${l.args.account}`, l)
  console.log(`\n== ${name} ${addr}: ${L.length} role events, ${pairs.size} (resource, account) pairs`)
  for (const [k] of pairs) {
    const [res, acct] = k.split('|')
    let now
    try { now = await pub.readContract({ address: addr, abi, functionName: 'roles', args: [BigInt(res), acct] }) } catch (e) { now = 'ERR ' + e.shortMessage }
    const lbl = BigInt(res) === 0n ? 'ROOT' : (labelOf.get(BigInt(res) >> 32n) || 'resource ' + hexr(BigInt(res)).slice(0, 14) + '...')
    const who = acct.toLowerCase() === OPS.toLowerCase() ? 'EVERYDAY' : acct.toLowerCase() === ADMIN.toLowerCase() ? 'admin' : acct
    console.log(`  ${lbl.padEnd(12)} ${who.padEnd(10)} now=${typeof now === 'bigint' ? hexr(now) : now}`)
  }
  for (const a of [OPS, ADMIN]) {
    const r0 = await pub.readContract({ address: addr, abi, functionName: 'roles', args: [0n, a] })
    console.log(`  roles(0, ${a === OPS ? 'EVERYDAY' : 'admin'}) = ${hexr(r0)}`)
  }
}
// labels on the top registry and per-label roles for OPS
console.log('\n== per-label on top registry and lists')
for (const [name, addr] of [['top', b.registry], ...Object.entries(b.lists)]) {
  const R = await logs(addr, reg)
  for (const label of new Set(R.map(r => r.args.label))) {
    const s = await pub.readContract({ address: addr, abi, functionName: 'getState', args: [id(label)] })
    const ro = await pub.readContract({ address: addr, abi, functionName: 'roles', args: [id(label), OPS] })
    const ra = await pub.readContract({ address: addr, abi, functionName: 'roles', args: [id(label), ADMIN] })
    const rh = await pub.readContract({ address: addr, abi, functionName: 'roles', args: [id(label), s.latestOwner] })
    const res = await pub.readContract({ address: addr, abi, functionName: 'getResolver', args: [label] })
    const sub = await pub.readContract({ address: addr, abi, functionName: 'getSubregistry', args: [label] })
    const opsApproved = await pub.readContract({ address: addr, abi, functionName: 'isApprovedForAll', args: [s.latestOwner, OPS] })
    console.log(`  ${name}: ${label} status=${s.status} expiry=${new Date(Number(s.expiry) * 1000).toISOString()} owner=${s.latestOwner} resolver=${res} sub=${sub} roles(EVERYDAY)=${hexr(ro)} roles(admin)=${hexr(ra)} roles(holder)=${hexr(rh)} opsApprovedForAll=${opsApproved}`)
  }
}
// the .eth registry: midacontext token
const mc = b.brand.split('.')[0]
const s = await pub.readContract({ address: ETHREG, abi, functionName: 'getState', args: [id(mc)] })
console.log(`\n== .eth registry ${mc}: owner=${s.latestOwner} expiry=${new Date(Number(s.expiry) * 1000).toISOString()} resolver=${await pub.readContract({ address: ETHREG, abi, functionName: 'getResolver', args: [mc] })} sub=${await pub.readContract({ address: ETHREG, abi, functionName: 'getSubregistry', args: [mc] })}`)
for (const a of [OPS, ADMIN]) {
  console.log(`  roles(${mc}, ${a === OPS ? 'EVERYDAY' : 'admin'}) = ${hexr(await pub.readContract({ address: ETHREG, abi, functionName: 'roles', args: [id(mc), a] }))}  root=${hexr(await pub.readContract({ address: ETHREG, abi, functionName: 'roles', args: [0n, a] }))}  approvedForAll(admin->x)=${await pub.readContract({ address: ETHREG, abi, functionName: 'isApprovedForAll', args: [ADMIN, a] })}`)
}
// approvals the admin gave to OPS on brand contracts
for (const [name, addr] of [['top', b.registry], ...Object.entries(b.lists)])
  console.log(`  isApprovedForAll(admin, EVERYDAY) on ${name}: ${await pub.readContract({ address: addr, abi, functionName: 'isApprovedForAll', args: [ADMIN, OPS] })}`)
