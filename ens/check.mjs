// The buyer's side: fixed code, not the model, decides whether an address may be paid.
//
//   node ens/check.mjs <address> [list]
//
// A "list" is any ENS name that has its own ENSv2 registry: the names registered in it are the
// members. The issuer decides what a list means: midacontext.eth holds its authorized dealers,
// repair.midacontext.eth its authorized repair partners. With no list given, the brand in
// brand.json is used.
//
// Listed means: some name <member>.<list> was registered in that registry, it is REGISTERED now
// with an expiry in the future, and ENS resolves it (through the Universal Resolver, from the
// root down) to exactly this address. Anything else is refused, including any lookup error:
// when in doubt, do not pay.
// Exit code 0 = listed, 1 = not listed. Prints one JSON object.
import { createPublicClient, http, keccak256, toHex, getAddress, isAddress } from 'viem'
import { NETWORKS, STATUS, loadBrand, regAbi, findRegistry, ZERO } from './config.mjs'

export async function check(target, listName) {
  const b = loadBrand()
  const list = (listName || b.brand).toLowerCase()
  const NET = NETWORKS[b.network]
  const pub = createPublicClient({ chain: NET.chain, transport: http(NET.rpc) })
  const out = { address: target, list, network: b.network, listed: false, name: null, checked: [] }
  if (!isAddress(target)) return { ...out, reason: 'not an address' }
  const want = getAddress(target)

  // Find the list's registry by walking ENS from the root, so nothing local can point us elsewhere.
  const registry = await findRegistry(pub, NET, list)
  if (registry === ZERO) return { ...out, reason: `${list} has no registry in ENS` }
  if (list === b.brand && getAddress(registry) !== getAddress(b.registry))
    return { ...out, reason: `registry mismatch: ENS says ${registry}` }
  out.registry = registry

  const now = BigInt(Math.floor(Date.now() / 1000))
  const logs = await pub.getContractEvents({ address: registry, abi: regAbi, eventName: 'LabelRegistered', fromBlock: BigInt(b.fromBlock) })
  for (const member of new Set(logs.map(l => l.args.label))) {
    const name = `${member}.${list}`
    // A member that has its own registry is another list (for example repair.midacontext.eth), not a payee.
    if (await pub.readContract({ address: registry, abi: regAbi, functionName: 'getSubregistry', args: [member] }) !== ZERO) continue
    const s = await pub.readContract({ address: registry, abi: regAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(member)))] })
    const live = STATUS[s.status] === 'REGISTERED' && s.expiry > now
    const resolved = live ? await pub.getEnsAddress({ name }) : null
    out.checked.push({ name, status: STATUS[s.status], expiry: Number(s.expiry), resolves_to: resolved })
    if (live && resolved && getAddress(resolved) === want) return { ...out, listed: true, name }
  }
  return { ...out, reason: `no live name under ${list} resolves to this address` }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  check(process.argv[2], process.argv[3])
    .then(r => { console.log(JSON.stringify(r)); process.exit(r.listed ? 0 : 1) })
    .catch(e => { console.log(JSON.stringify({ address: process.argv[2], listed: false, reason: 'check error: ' + String(e.shortMessage || e.message).slice(0, 200) })); process.exit(1) })
}
