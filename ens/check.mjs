// The buyer's side: fixed code, not the model, decides whether an address may be paid.
//
//   node ens/check.mjs <address> [list]
//
// A "list" is an ENS name with its own ENSv2 registry: the names registered in it are the members.
// The issuer decides what a list means: dealers.midacontext.eth holds its authorized dealers,
// repair.midacontext.eth its authorized repair partners. With no list given, defaultList in
// brand.json is used. Only lists recorded in brand.json are accepted, and the registry ENS returns
// for a list must be the one recorded there. brand.json is the buyer's own pinned trust anchor.
//
// Listed means all of:
//   1. a name <member>.<list> is REGISTERED and unexpired in the pinned registry (chain clock);
//   2. ENS resolves it (Universal Resolver, from the root down) to exactly this address, and the
//      registry records this same address as the name's owner, as it did when the name was issued;
//   3. the name carries no roles, so its holder cannot repoint or move it;
//   4. the name is older than the waiting period.
// Every read in one check is taken at the same block, so the answer describes one state of the chain.
// Resolving the name is not enough: a revoked name can still resolve if its old record remains.
// Anything else is refused, including any lookup error: when in doubt, do not pay.
// Exit code 0 = listed, 1 = not listed. Prints one JSON object.
import { createPublicClient, keccak256, toHex, getAddress, isAddress } from 'viem'
import { NETWORKS, STATUS, loadBrand, regAbi, rolesAbi, findRegistry, ZERO, DEFAULT_MIN_AGE_SECONDS,
  LABEL_OK, readTransport, registrationLogs, pinsOf } from './config.mjs'

export const client = b => createPublicClient({ chain: NETWORKS[b.network].chain, transport: readTransport(NETWORKS[b.network]),
  ccipRead: false })   // ccipRead off: the check never fetches a URL named by a resolver

// Read one pinned list at one block: its registry (walked from the ENS root and held against the pin) and
// every name issued in it, with what the rules need. Used by the check and by the sentinel.
export async function readList(pub, b, list, head) {
  const NET = NETWORKS[b.network], pins = pinsOf(b), blockNumber = head.number
  if (!Object.hasOwn(pins, list)) return { list, problem: `${list} is not a list this buyer has pinned`, entries: [] }
  // A lapsed or re-registered name, or a list label swapped to another registry, fails here.
  const registry = await findRegistry(pub, NET, list, blockNumber)
  if (registry === ZERO) return { list, problem: `${list} has no registry in ENS (halted, expired or removed)`, entries: [] }
  if (getAddress(registry) !== getAddress(pins[list]))
    return { list, registry, problem: `registry mismatch for ${list}: ENS says ${registry}, pinned ${pins[list]}`, entries: [] }
  const minAge = BigInt(b.minAgeSeconds ?? DEFAULT_MIN_AGE_SECONDS)
  const logs = await registrationLogs(pub, registry, b.fromBlock, blockNumber)
  const latest = new Map(logs.map(l => [l.args.label, l]))       // the most recent registration of each label
  const entries = []
  for (const [member, log] of latest) {
    const name = `${member}.${list}`
    if (Object.hasOwn(pins, name)) {                              // another pinned list, not a payee (even while halted)
      const ls = await pub.readContract({ address: registry, abi: regAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(member)))], blockNumber })
      entries.push({ name, member, kind: 'list', expiry: Number(ls.expiry) }); continue
    }
    if (!LABEL_OK.test(member)) { entries.push({ name, member, status: 'ignored: label is not plain lower-case', odd: true }); continue }
    const id = BigInt(keccak256(toHex(member)))
    const s = await pub.readContract({ address: registry, abi: regAbi, functionName: 'getState', args: [id], blockNumber })
    const live = STATUS[s.status] === 'REGISTERED' && s.expiry > head.timestamp
    const e = { name, member, status: STATUS[s.status], live, expiry: Number(s.expiry), owner: live ? s.latestOwner : null,
      resolves_to: null, tx: log.transactionHash }
    entries.push(e)
    if (!live) continue
    if (await pub.readContract({ address: registry, abi: regAbi, functionName: 'getSubregistry', args: [member], blockNumber }) !== ZERO) {
      e.kind = 'unpinned list'; continue }                        // a name with its own registry is a list, never a payee
    // One name's resolver must not be able to break the check for the whole list: a resolver that reverts,
    // answers off chain or returns junk makes that one name unpayable, nothing more.
    try { e.resolves_to = await pub.getEnsAddress({ name, blockNumber, strict: false }) }
    catch (err) { e.resolves_to = null; e.resolve_error = String(err.shortMessage || err.message).split('\n')[0].slice(0, 120) }
    e.age_seconds = Number(head.timestamp - (await pub.getBlock({ blockNumber: log.blockNumber })).timestamp)
    // The name must be exactly as it was issued: same owner and same token as in its registration event.
    e.as_issued = getAddress(log.args.owner) === getAddress(s.latestOwner) && log.args.tokenId === s.tokenId
    e.holder_roles = (await pub.readContract({ address: registry, abi: rolesAbi, functionName: 'roles', args: [id, s.latestOwner], blockNumber })).toString()
    const bound = !!e.resolves_to && getAddress(e.resolves_to) === getAddress(s.latestOwner)
    e.problem = e.resolve_error ? `it does not resolve on chain (${e.resolve_error})`
      : !bound ? `its record points to ${e.resolves_to}, but the registry issued it to ${s.latestOwner}. The record was changed after the name was issued`
      : !e.as_issued ? 'it is not as it was issued: its owner or token changed since its registration event'
      : e.holder_roles !== '0' ? 'it carries roles for its holder, so the holder could repoint or move it. Dealer names are issued with none'
      : BigInt(e.age_seconds) < minAge ? `it was issued ${e.age_seconds} seconds ago. A name is payable ${minAge} seconds after it is issued`
      : null
    e.payable = e.problem === null
  }
  return { list, registry, entries }
}

async function once(target, listName) {
  const b = loadBrand()
  const list = (listName || b.defaultList || b.brand).toLowerCase()
  const out = { address: target, list, network: b.network, listed: false, name: null, checked: [] }
  if (!isAddress(target)) return { ...out, reason: 'not an address' }
  const want = getAddress(target), pub = client(b)
  // The brand's top registry holds list names, never payees.
  if (list === b.brand && b.defaultList) return { ...out, reason: `${list} holds the brand's lists, not payees. Check a list, for example ${b.defaultList}` }
  const head = await pub.getBlock()                               // every read below is taken at this block
  out.block = Number(head.number)
  const l = await readList(pub, b, list, head)
  if (l.problem) return { ...out, registry: l.registry, reason: l.problem }
  out.registry = l.registry
  out.checked = l.entries.filter(e => !e.kind).map(({ member, tx, ...e }) => e)
  let refusal = null
  for (const e of l.entries.filter(e => e.live && !e.kind)) {
    const resolvesHere = !!e.resolves_to && getAddress(e.resolves_to) === want, ownsIt = getAddress(e.owner) === want
    if (!resolvesHere && !ownsIt) continue
    if (e.payable && resolvesHere && ownsIt) return { ...out, listed: true, name: e.name }
    refusal = `${e.name}: ${e.problem}`
  }
  return { ...out, reason: refusal || `no live name under ${list} resolves to this address` }
}

// One retry: with reads pinned to a block, an endpoint that has not seen that block yet fails the read.
export async function check(target, listName) {
  try { return await once(target, listName) } catch { await new Promise(r => setTimeout(r, 1500)); return once(target, listName) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  check(process.argv[2], process.argv[3])
    .then(r => { console.log(JSON.stringify(r)); process.exit(r.listed ? 0 : 1) })
    .catch(e => { console.log(JSON.stringify({ address: process.argv[2], listed: false, reason: 'check error: ' + String(e.shortMessage || e.message).slice(0, 200) })); process.exit(1) })
}
