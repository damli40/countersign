// The buyer's side: fixed code, not the model, decides whether an address may be paid.
//
//   node ens/check.mjs <address> [list]
//
// A "list" is any ENS name that has its own ENSv2 registry: the names registered in it are the
// members. The issuer decides what a list means: midacontext.eth holds its authorized dealers,
// repair.midacontext.eth its authorized repair partners. With no list given, the brand in
// brand.json is used.
//
// Listed means all of: a name <member>.<list> is REGISTERED and unexpired in that registry; ENS
// resolves it (Universal Resolver, from the root down) to exactly this address; the registry
// records this same address as the name's owner; and the name is older than the waiting period.
// Resolving the name is not enough: a revoked name can still resolve if its old record remains.
// Anything else is refused, including any lookup error: when in doubt, do not pay.
// Exit code 0 = listed, 1 = not listed. Prints one JSON object.
import { createPublicClient, http, keccak256, toHex, getAddress, isAddress } from 'viem'
import { NETWORKS, STATUS, loadBrand, regAbi, findRegistry, ZERO, DEFAULT_MIN_AGE_SECONDS } from './config.mjs'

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

  // Three fixed rules, all read from the chain. The clock is the chain's clock, not this machine's.
  //  1. The name is registered and unexpired in the list's registry.
  //  2. Owner binding: ENS resolves the name to this address AND the registry records this address as
  //     the name's owner. The owner is set when the name is issued and cannot be changed without a
  //     revoke and a new registration, so repointing the resolver record alone pays nobody.
  //  3. Waiting period: the name was registered at least minAgeSeconds ago.
  const now = (await pub.getBlock()).timestamp
  const minAge = BigInt(b.minAgeSeconds ?? DEFAULT_MIN_AGE_SECONDS)
  const logs = await pub.getContractEvents({ address: registry, abi: regAbi, eventName: 'LabelRegistered', fromBlock: BigInt(b.fromBlock) })
  const latest = new Map(logs.map(l => [l.args.label, l]))       // the most recent registration of each label
  let refusal = null
  for (const [member, log] of latest) {
    const name = `${member}.${list}`
    // A member that has its own registry is another list (for example repair.midacontext.eth), not a payee.
    if (await pub.readContract({ address: registry, abi: regAbi, functionName: 'getSubregistry', args: [member] }) !== ZERO) continue
    const s = await pub.readContract({ address: registry, abi: regAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(member)))] })
    const live = STATUS[s.status] === 'REGISTERED' && s.expiry > now
    const entry = { name, status: STATUS[s.status], expiry: Number(s.expiry), owner: live ? s.latestOwner : null, resolves_to: null }
    out.checked.push(entry)
    if (!live) continue
    const resolved = await pub.getEnsAddress({ name })
    entry.resolves_to = resolved
    const age = now - (await pub.getBlock({ blockNumber: log.blockNumber })).timestamp
    entry.age_seconds = Number(age)
    const resolvesHere = resolved && getAddress(resolved) === want
    const ownsIt = getAddress(s.latestOwner) === want
    if (resolvesHere && !ownsIt)
      refusal = `${name} resolves to this address, but the registry issued that name to ${s.latestOwner}. The record was changed after the name was issued`
    else if (ownsIt && !resolvesHere)
      refusal = `${name} was issued to this address, but its record now points to ${resolved}. The record was changed after the name was issued`
    else if (resolvesHere && ownsIt && age < minAge)
      refusal = `${name} was issued ${age} seconds ago. A name is payable ${minAge} seconds after it is issued`
    else if (resolvesHere && ownsIt) return { ...out, listed: true, name }
  }
  return { ...out, reason: refusal || `no live name under ${list} resolves to this address` }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  check(process.argv[2], process.argv[3])
    .then(r => { console.log(JSON.stringify(r)); process.exit(r.listed ? 0 : 1) })
    .catch(e => { console.log(JSON.stringify({ address: process.argv[2], listed: false, reason: 'check error: ' + String(e.shortMessage || e.message).slice(0, 200) })); process.exit(1) })
}
