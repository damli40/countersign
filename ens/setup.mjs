// The brand's side: create its dealer registry on ENSv2 and issue or revoke dealer names.
//
//   node ens/setup.mjs brand <label> [days]              register <label>.eth with its own registry + resolver
//   node ens/setup.mjs issue <dealer> <address> [days]   <dealer>.<brand> -> address (live dealer)
//   node ens/setup.mjs revoke <dealer>                   unregister: the name stops resolving at once
//   node ens/setup.mjs status
//   node ens/setup.mjs list <label>                      a new claim list: <label>.<brand> with its own registry
//   node ens/setup.mjs grant-ops                         give the everyday key (OPS_KEY) issue + revoke rights only
//   node ens/setup.mjs harden                            move the brand's own record to an admin-only resolver
//   node ens/setup.mjs halt | resume                     stop switch: cut a list off from ENS, or restore it
//   node ens/setup.mjs renew [days]                      extend the brand's own .eth name (paid in USDC)
//   node ens/setup.mjs lock                              take the everyday key's rights off the brand's top registry
//   node ens/setup.mjs drop-ops [--list name]            stolen everyday key: remove its rights on a list and the resolver
//   node ens/setup.mjs default <list>                    the list that issue, revoke and the check use by default
//
// Flags: --list <name> issues or revokes in that list (default: defaultList in brand.json, else the brand itself);
//        --as ops signs with OPS_KEY, the limited everyday key, instead of the admin key.
//
// NETWORK=sepolia (default) or mainnet. The signing key is read from .env (BRAND_OWNER_KEY) and
// never printed. Dealer names are issued with no roles: the dealer cannot transfer the name or
// change where it points; only the brand can, and the brand can unregister it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex, erc20Abi,
  encodeFunctionData } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { NETWORKS, ALL_ROLES, STATUS, BRAND_FILE, dnsEncode, regAbi, findRegistry, ZERO,
  ROLE_REGISTRAR, ROLE_UNREGISTER, ROLE_SET_ADDR } from './config.mjs'

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8')
  .split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]))
const NET = NETWORKS[process.env.NETWORK || 'sepolia']
const flag = n => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv.splice(i, 2)[1] : null }
const AS = flag('as'), LIST = flag('list')
if (AS && AS !== 'ops') throw new Error('--as takes only: ops')
const account = privateKeyToAccount(AS === 'ops' ? env.OPS_KEY : env.BRAND_OWNER_KEY)
const pub = createPublicClient({ chain: NET.chain, transport: http(NET.rpc) })
const wallet = createWalletClient({ account, chain: NET.chain, transport: http(NET.rpc) })

const factoryAbi = parseAbi(['function deployProxy(address implementation, uint256 salt, bytes data) returns (address)'])
const resAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
  'function grantRootRoles(uint256 roleBitmap, address account) returns (bool)',
])
const registrarAbi = parseAbi([
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)',
  'function getRenewPrice(string label, uint64 duration, address paymentToken) view returns (uint256)',
  'function renew((string label, uint64 duration, bytes32 referrer) rd, address paymentToken)',
])

const DAY = 86400n
const ZERO32 = '0x' + '00'.repeat(32)
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function send(label, req) {
  const { request, result } = await pub.simulateContract({ account, ...req })
  const hash = await wallet.writeContract(request)
  const rcpt = await pub.waitForTransactionReceipt({ hash })
  if (rcpt.status !== 'success') throw new Error(label + ' reverted: ' + hash)
  console.log(`${label}: ${hash} (gas ${rcpt.gasUsed})`)
  return { result, rcpt }
}

function saltFor(kind, name) {
  return BigInt(keccak256(toHex(`dealer-gate:${kind}:${name}`)))
}

async function cmdBrand(label, days = 28) {
  if (existsSync(BRAND_FILE)) throw new Error('brand.json already exists; delete it only if you mean to start over')
  const brand = `${label}.eth`
  if (!(await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'isAvailable', args: [label] })))
    throw new Error(brand + ' is not available')
  const start = await pub.getBlockNumber()
  const grants = [{ account: account.address, roleBitmap: ALL_ROLES }]

  const { result: resolver } = await send('deploy resolver', { address: NET.factory, abi: factoryAbi, functionName: 'deployProxy',
    args: [NET.resolverImpl, saltFor('resolver', brand), encodeFunctionData({ abi: resAbi, functionName: 'initialize', args: [grants, []] })] })
  const { result: registry } = await send('deploy dealer registry', { address: NET.factory, abi: factoryAbi, functionName: 'deployProxy',
    args: [NET.userRegistryImpl, saltFor('registry', brand), encodeFunctionData({ abi: regAbi, functionName: 'initialize', args: [grants] })] })

  const duration = BigInt(days) * DAY
  const [base, premium] = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'getRegisterPrice', args: [label, duration, NET.usdc] })
  console.log(`price for ${brand}, ${days} days: ${Number(base + premium) / 1e6} USDC`)
  const secret = keccak256(toHex(crypto.randomUUID()))
  const commitment = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'makeCommitment',
    args: [label, account.address, secret, registry, resolver, duration, ZERO32] })
  const { rcpt: c } = await send('commit', { address: NET.ethRegistrar, abi: registrarAbi, functionName: 'commit', args: [commitment] })
  await send('approve USDC', { address: NET.usdc, abi: erc20Abi, functionName: 'approve', args: [NET.ethRegistrar, base + premium] })
  // The register call is checked against the latest block's time, not the wall clock, so wait
  // until the chain itself is past the 60 s minimum commitment age (a local fork needs a nudge).
  const committedAt = (await pub.getBlock({ blockNumber: c.blockNumber })).timestamp
  console.log('waiting for the commit-reveal minimum age (60 s on chain)...')
  for (;;) {
    await sleep(5_000)
    if (/127\.0\.0\.1|localhost/.test(NET.rpc)) await pub.request({ method: 'evm_mine', params: [] })
    if ((await pub.getBlock()).timestamp >= committedAt + 70n) break
  }
  await send(`register ${brand}`, { address: NET.ethRegistrar, abi: registrarAbi, functionName: 'register',
    args: [label, account.address, secret, registry, resolver, duration, NET.usdc, ZERO32] })
  await send(`addr ${brand} -> brand owner`, { address: resolver, abi: resAbi, functionName: 'setAddress',
    args: [dnsEncode(brand), 60n, account.address] })

  const out = { network: process.env.NETWORK || 'sepolia', brand, registry, resolver, owner: account.address, fromBlock: Number(start) }
  writeFileSync(BRAND_FILE, JSON.stringify(out, null, 2) + '\n')
  console.log(JSON.stringify(out, null, 2))
}

// Which list are we working in? The brand itself by default, or --list repair.midacontext.eth.
async function target(b) {
  const name = (LIST || b.defaultList || b.brand).toLowerCase()
  const registry = name === b.brand ? b.registry : await findRegistry(pub, NET, name)
  if (registry === ZERO) throw new Error(name + ' has no registry: create it with "list" first')
  return { name, registry }
}

async function cmdIssue(member, address, days = 90) {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8')), t = await target(b)
  const expiry = BigInt(Math.floor(Date.now() / 1000)) + BigInt(days) * DAY
  // roleBitmap 0: the member gets no roles, so it cannot transfer the name or repoint it.
  await send(`issue ${member}.${t.name}`, { address: t.registry, abi: regAbi, functionName: 'register',
    args: [member, address, ZERO, b.resolver, 0n, expiry] })
  await send(`addr ${member}.${t.name} -> ${address}`, { address: b.resolver, abi: resAbi, functionName: 'setAddress',
    args: [dnsEncode(`${member}.${t.name}`), 60n, address] })
}

async function cmdRevoke(member) {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8')), t = await target(b)
  await send(`revoke ${member}.${t.name}`, { address: t.registry, abi: regAbi, functionName: 'unregister',
    args: [BigInt(keccak256(toHex(member)))] })
  // Also clear the old address record, so nothing stale is left behind for the name.
  await send(`clear the record of ${member}.${t.name}`, { address: b.resolver, abi: resAbi, functionName: 'setAddress',
    args: [dnsEncode(`${member}.${t.name}`), 60n, '0x'] })
}

// Two resolvers, two keys. Dealer records stay on the resolver the everyday key can write to. The brand's
// own name and each list's own name move to a second resolver that only the admin key controls. Then the
// everyday key cannot repoint the brand's record, and a revoked name falls through to a resolver that
// has no record for it. Safe to run twice.
async function cmdHarden() {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  const [label] = b.brand.split('.')
  if (!b.adminResolver) {
    const { result } = await send('deploy admin-only resolver', { address: NET.factory, abi: factoryAbi, functionName: 'deployProxy',
      args: [NET.resolverImpl, saltFor('admin-resolver', b.brand), encodeFunctionData({ abi: resAbi, functionName: 'initialize',
        args: [[{ account: account.address, roleBitmap: ALL_ROLES }], []] })] })
    b.adminResolver = result
    writeFileSync(BRAND_FILE, JSON.stringify(b, null, 2) + '\n')
  }
  await send(`addr ${b.brand} on the admin-only resolver`, { address: b.adminResolver, abi: resAbi, functionName: 'setAddress',
    args: [dnsEncode(b.brand), 60n, account.address] })
  await send(`${b.brand} now uses the admin-only resolver`, { address: NET.ethRegistry, abi: regAbi, functionName: 'setResolver',
    args: [BigInt(keccak256(toHex(label))), b.adminResolver] })
  for (const name of Object.keys(b.lists || {})) {
    await send(`${name} now uses the admin-only resolver`, { address: b.registry, abi: regAbi, functionName: 'setResolver',
      args: [BigInt(keccak256(toHex(name.split('.')[0]))), b.adminResolver] })
  }
  await send(`clear the brand's old record on the dealer resolver`, { address: b.resolver, abi: resAbi, functionName: 'setAddress',
    args: [dnsEncode(b.brand), 60n, '0x'] })
}

// The stop switch. Halting removes the link from ENS to the list's registry, so the check finds no
// registry and refuses every payment for that list. Nothing is deleted: resume puts the link back.
// For the brand's own list only the admin key can do this. For a sub-list, the everyday key cannot call
// this function, but it can unregister and re-register the sub-list's label, which halts or restores it.
async function cmdHalt(on) {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  const name = (LIST || b.brand).toLowerCase(), label = name.split('.')[0]
  const parent = LIST ? b.registry : NET.ethRegistry
  const registry = LIST ? (b.lists || {})[name] : b.registry
  if (!registry) throw new Error(name + ' is not recorded in brand.json')
  await send(`${on ? 'HALT' : 'resume'} ${name}`, { address: parent, abi: regAbi, functionName: 'setSubregistry',
    args: [BigInt(keccak256(toHex(label))), on ? ZERO : registry] })
}

// A new claim list under the brand, for example repair.midacontext.eth = "authorized repair partner".
// It is a name in the brand's registry that carries its own registry for its members.
async function cmdList(label, days = 365) {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  const name = `${label}.${b.brand}`
  const { result: registry } = await send(`deploy registry for ${name}`, { address: NET.factory, abi: factoryAbi, functionName: 'deployProxy',
    args: [NET.userRegistryImpl, saltFor('registry', name), encodeFunctionData({ abi: regAbi, functionName: 'initialize',
      args: [[{ account: account.address, roleBitmap: ALL_ROLES }]] })] })
  await send(`register list ${name}`, { address: b.registry, abi: regAbi, functionName: 'register',
    args: [label, account.address, registry, b.adminResolver || b.resolver, 0n, BigInt(Math.floor(Date.now() / 1000)) + BigInt(days) * DAY] })
  b.lists = { ...(b.lists || {}), [name]: registry }
  writeFileSync(BRAND_FILE, JSON.stringify(b, null, 2) + '\n')
  console.log(JSON.stringify({ list: name, registry }))
}

// Split the power. The admin key (ideally a multisig) keeps every role. The everyday key gets: register and
// unregister names in one list's registry, and set address records on the dealer resolver.
// What that key can still do, shown by an independent review (evidence/2026-12-04-review.md): revoke any
// name in that registry, including the label of a sub-list held there; register a name that carries roles
// or its own registry; and so cut off, or restore, a sub-list. The check does not trust any of that: it
// pins each list's registry and refuses names that carry roles. It cannot grant itself root roles.
async function cmdGrantOps() {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8')), t = await target(b)
  const ops = env.OPS_ADDRESS
  if (!ops) throw new Error('OPS_ADDRESS missing in .env')
  await send(`grant issue+revoke on ${t.name} to ${ops}`, { address: t.registry, abi: regAbi, functionName: 'grantRootRoles',
    args: [ROLE_REGISTRAR | ROLE_UNREGISTER, ops] })
  if (!(await pub.readContract({ address: b.resolver, abi: regAbi, functionName: 'hasRootRoles', args: [ROLE_SET_ADDR, ops] })))
    await send(`grant set-address on the resolver to ${ops}`, { address: b.resolver, abi: resAbi, functionName: 'grantRootRoles',
      args: [ROLE_SET_ADDR, ops] })
  if (await pub.getBalance({ address: ops }) < 5n * 10n ** 15n) {
    const hash = await wallet.sendTransaction({ to: ops, value: 2n * 10n ** 16n })
    await pub.waitForTransactionReceipt({ hash })
    console.log('sent 0.02 ETH for gas to the everyday key: ' + hash)
  }
}

// The brand's own .eth name has an expiry. If it lapses, every check refuses everyone, and after the grace
// period a stranger could register it (the registry pin in the check would then refuse their registry).
// The brand's top registry holds the names of the lists (dealers, repair, ...). The everyday key should have
// no rights there, or it could unregister a list's name and register it again, which halts the list,
// undoes the admin's halt, or points the list at another registry. Dealers live one level down, in their
// own list, and the everyday key keeps its rights only inside each list.
async function cmdLock() {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  if (!env.OPS_ADDRESS) throw new Error('OPS_ADDRESS missing in .env')
  await send(`remove the everyday key's rights on the top registry of ${b.brand}`, { address: b.registry, abi: regAbi,
    functionName: 'revokeRootRoles', args: [ROLE_REGISTRAR | ROLE_UNREGISTER, env.OPS_ADDRESS] })
}

// If the everyday key is stolen: take its rights off a list (and off the dealer resolver). Halt the list first.
async function cmdDropOps() {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8')), t = await target(b)
  if (!env.OPS_ADDRESS) throw new Error('OPS_ADDRESS missing in .env')
  await send(`remove the everyday key's rights on ${t.name}`, { address: t.registry, abi: regAbi, functionName: 'revokeRootRoles',
    args: [ROLE_REGISTRAR | ROLE_UNREGISTER, env.OPS_ADDRESS] })
  await send(`remove the everyday key's right to set address records`, { address: b.resolver, abi: regAbi, functionName: 'revokeRootRoles',
    args: [ROLE_SET_ADDR, env.OPS_ADDRESS] })
}

async function cmdDefault(name) {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  if (!(b.lists || {})[name]) throw new Error(name + ' is not a list in brand.json')
  b.defaultList = name
  writeFileSync(BRAND_FILE, JSON.stringify(b, null, 2) + '\n')
  console.log('default list: ' + name)
}

async function cmdRenew(days = 30) {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8')), [label] = b.brand.split('.')
  const duration = BigInt(days) * DAY
  const price = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'getRenewPrice', args: [label, duration, NET.usdc] })
  console.log(`renewing ${b.brand} for ${days} days costs ${Number(price) / 1e6} USDC`)
  await send('approve USDC', { address: NET.usdc, abi: erc20Abi, functionName: 'approve', args: [NET.ethRegistrar, price] })
  await send(`renew ${b.brand}`, { address: NET.ethRegistrar, abi: registrarAbi, functionName: 'renew', args: [{ label, duration, referrer: ZERO32 }, NET.usdc] })
}

async function cmdStatus() {
  console.log('signer', account.address, 'balance', Number(await pub.getBalance({ address: account.address })) / 1e18, 'ETH')
  console.log('USDC', Number(await pub.readContract({ address: NET.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] })) / 1e6)
  if (!existsSync(BRAND_FILE)) return console.log('no brand yet')
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  const own = await pub.readContract({ address: NET.ethRegistry, abi: regAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(b.brand.split('.')[0])))] })
  console.log(`${b.brand} itself expires ${new Date(Number(own.expiry) * 1000).toISOString()} (${Math.floor((Number(own.expiry) - Date.now() / 1000) / 86400)} days left)`)
  const logs = await pub.getContractEvents({ address: b.registry, abi: regAbi, eventName: 'LabelRegistered', fromBlock: BigInt(b.fromBlock) })
  for (const label of new Set(logs.map(l => l.args.label))) {
    const s = await pub.readContract({ address: b.registry, abi: regAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(label)))] })
    console.log(`${label}.${b.brand}: ${STATUS[s.status]}, expires ${new Date(Number(s.expiry) * 1000).toISOString()}`)
  }
}

const [cmd, ...a] = process.argv.slice(2)
const run = { brand: () => cmdBrand(a[0], a[1] && Number(a[1])), issue: () => cmdIssue(a[0], a[1], a[2] && Number(a[2])),
  revoke: () => cmdRevoke(a[0]), status: cmdStatus, list: () => cmdList(a[0]), 'grant-ops': cmdGrantOps,
  harden: cmdHarden, halt: () => cmdHalt(true), resume: () => cmdHalt(false), renew: () => cmdRenew(a[0] && Number(a[0])), lock: cmdLock, 'drop-ops': cmdDropOps, default: () => cmdDefault(a[0]) }[cmd]
if (!run) { console.error('usage: brand <label> | list <label> | issue <member> <address> | revoke <member> | grant-ops | harden | halt | resume | renew [days] | status   [--list name] [--as ops]'); process.exit(2) }
run().catch(e => { console.error(String(e.shortMessage || e.message).split('\n').slice(0, 6).join('\n')); process.exit(3) })
