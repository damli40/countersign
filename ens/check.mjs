// The buyer's side: fixed code, not the model, decides whether an address may be paid.
//
//   node ens/check.mjs <pay-to address>
//
// Listed means: some name <label>.<brand> was registered in the brand's own ENSv2 dealer
// registry, it is REGISTERED now with an expiry in the future, and ENS resolves it (through the
// Universal Resolver, from the root down) to exactly this address. Anything else is refused,
// including any lookup error: when in doubt, do not pay.
// Exit code 0 = listed, 1 = not listed. Prints one JSON object.
import { createPublicClient, http, parseAbi, keccak256, toHex, getAddress, isAddress } from 'viem'
import { NETWORKS, STATUS, loadBrand } from './config.mjs'

const regAbi = parseAbi([
  'function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))',
  'function getSubregistry(string label) view returns (address)',
  'event LabelRegistered(uint256 indexed tokenId, bytes32 indexed labelHash, string label, address owner, uint64 expiry, address indexed sender)',
])

export async function check(target) {
  const b = loadBrand()
  const NET = NETWORKS[b.network]
  const pub = createPublicClient({ chain: NET.chain, transport: http(NET.rpc) })
  const out = { address: target, brand: b.brand, network: b.network, listed: false, name: null, checked: [] }
  if (!isAddress(target)) return { ...out, reason: 'not an address' }
  const want = getAddress(target)

  // Find the brand's registry from the root, so a stale brand.json cannot point us elsewhere.
  const [label, tld] = b.brand.split('.')
  const tldReg = await pub.readContract({ address: NET.rootRegistry, abi: regAbi, functionName: 'getSubregistry', args: [tld] })
  const registry = await pub.readContract({ address: tldReg, abi: regAbi, functionName: 'getSubregistry', args: [label] })
  if (getAddress(registry) !== getAddress(b.registry)) return { ...out, reason: `registry mismatch: ENS says ${registry}` }
  out.registry = registry

  const now = BigInt(Math.floor(Date.now() / 1000))
  const logs = await pub.getContractEvents({ address: registry, abi: regAbi, eventName: 'LabelRegistered', fromBlock: BigInt(b.fromBlock) })
  for (const dealer of new Set(logs.map(l => l.args.label))) {
    const name = `${dealer}.${b.brand}`
    const s = await pub.readContract({ address: registry, abi: regAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(dealer)))] })
    const live = STATUS[s.status] === 'REGISTERED' && s.expiry > now
    const resolved = live ? await pub.getEnsAddress({ name }) : null
    out.checked.push({ name, status: STATUS[s.status], expiry: Number(s.expiry), resolves_to: resolved })
    if (live && resolved && getAddress(resolved) === want) return { ...out, listed: true, name }
  }
  return { ...out, reason: `no live dealer name under ${b.brand} resolves to this address` }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  check(process.argv[2])
    .then(r => { console.log(JSON.stringify(r)); process.exit(r.listed ? 0 : 1) })
    .catch(e => { console.log(JSON.stringify({ address: process.argv[2], listed: false, reason: 'check error: ' + String(e.shortMessage || e.message).slice(0, 200) })); process.exit(1) })
}
