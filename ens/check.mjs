// The buyer's side: fixed code, not the model, decides whether an address may be paid.
//
//   node ens/check.mjs <address> [list]
//
// A "list" is an ENS name with its own ENSv2 registry: the names registered in it are the members.
// The issuer decides what a list means: midacontext.eth holds its authorized dealers,
// repair.midacontext.eth its authorized repair partners. With no list given, the brand in
// brand.json is used. Only lists recorded in brand.json are accepted, and the registry ENS returns
// for a list must be the one recorded there. brand.json is the buyer's own pinned trust anchor.
//
// Listed means all of:
//   1. a name <member>.<list> is REGISTERED and unexpired in the pinned registry (chain clock);
//   2. ENS resolves it (Universal Resolver, from the root down) to exactly this address, and the
//      registry records this same address as the name's owner, as it did when the name was issued;
//   3. the name carries no roles, so its holder cannot repoint or move it;
//   4. the name is older than the waiting period.
// Resolving the name is not enough: a revoked name can still resolve if its old record remains.
// Anything else is refused, including any lookup error: when in doubt, do not pay.
// Exit code 0 = listed, 1 = not listed. Prints one JSON object.
import { createPublicClient, keccak256, toHex, getAddress, isAddress } from 'viem'
import { NETWORKS, STATUS, loadBrand, regAbi, rolesAbi, findRegistry, ZERO, DEFAULT_MIN_AGE_SECONDS,
  LABEL_OK, readTransport, registrationLogs } from './config.mjs'

export async function check(target, listName) {
  const b = loadBrand()
  const list = (listName || b.brand).toLowerCase()
  const NET = NETWORKS[b.network]
  // ccipRead off: the check never fetches a URL named by a resolver. Dealer names resolve on chain.
  const pub = createPublicClient({ chain: NET.chain, transport: readTransport(NET), ccipRead: false })
  const out = { address: target, list, network: b.network, listed: false, name: null, checked: [] }
  if (!isAddress(target)) return { ...out, reason: 'not an address' }
  const want = getAddress(target)

  // The buyer trusts only the lists it has pinned, and only at the registry it pinned for each.
  const pins = { [b.brand]: b.registry, ...(b.lists || {}) }
  if (!pins[list]) return { ...out, reason: `${list} is not a list this buyer has pinned` }
  // Find the list's registry by walking ENS from the root, then hold it against the pin. A lapsed or
  // re-registered name, or a list label swapped to another registry, fails here.
  const registry = await findRegistry(pub, NET, list)
  if (registry === ZERO) return { ...out, reason: `${list} has no registry in ENS (halted, expired or removed)` }
  if (getAddress(registry) !== getAddress(pins[list]))
    return { ...out, reason: `registry mismatch for ${list}: ENS says ${registry}, pinned ${pins[list]}` }
  out.registry = registry

  const now = (await pub.getBlock()).timestamp
  const minAge = BigInt(b.minAgeSeconds ?? DEFAULT_MIN_AGE_SECONDS)
  const logs = await registrationLogs(pub, registry, b.fromBlock)
  const latest = new Map(logs.map(l => [l.args.label, l]))       // the most recent registration of each label
  let refusal = null
  for (const [member, log] of latest) {
    const name = `${member}.${list}`
    if (pins[name]) continue                                      // another pinned list, not a payee (even while halted)
    if (!LABEL_OK.test(member)) { out.checked.push({ name, status: 'ignored: label is not plain lower-case' }); continue }
    if (await pub.readContract({ address: registry, abi: regAbi, functionName: 'getSubregistry', args: [member] }) !== ZERO) continue
    const id = BigInt(keccak256(toHex(member)))
    const s = await pub.readContract({ address: registry, abi: regAbi, functionName: 'getState', args: [id] })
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
    if (!resolvesHere && !ownsIt) continue
    // The name must be exactly as it was issued: same owner and same token as in its registration event.
    const asIssued = getAddress(log.args.owner) === getAddress(s.latestOwner) && log.args.tokenId === s.tokenId
    const holderRoles = await pub.readContract({ address: registry, abi: rolesAbi, functionName: 'roles', args: [id, s.latestOwner] })
    if (resolvesHere && !ownsIt)
      refusal = `${name} resolves to this address, but the registry issued that name to ${s.latestOwner}. The record was changed after the name was issued`
    else if (ownsIt && !resolvesHere)
      refusal = `${name} was issued to this address, but its record now points to ${resolved}. The record was changed after the name was issued`
    else if (!asIssued)
      refusal = `${name} is not as it was issued: its owner or token changed since its registration event`
    else if (holderRoles !== 0n)
      refusal = `${name} carries roles for its holder, so the holder could repoint or move it. Dealer names are issued with none`
    else if (age < minAge)
      refusal = `${name} was issued ${age} seconds ago. A name is payable ${minAge} seconds after it is issued`
    else return { ...out, listed: true, name }
  }
  return { ...out, reason: refusal || `no live name under ${list} resolves to this address` }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  check(process.argv[2], process.argv[3])
    .then(r => { console.log(JSON.stringify(r)); process.exit(r.listed ? 0 : 1) })
    .catch(e => { console.log(JSON.stringify({ address: process.argv[2], listed: false, reason: 'check error: ' + String(e.shortMessage || e.message).slice(0, 200) })); process.exit(1) })
}
