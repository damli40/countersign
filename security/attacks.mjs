// Run the attacks in THREAT-MODEL.md against a LOCAL FORK of Sepolia (real ENSv2 contracts, copied state).
//
//   anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com --port 8545 --chain-id 11155111
//   RPC_URL=http://127.0.0.1:8545 node security/attacks.mjs
//
// It refuses to run against anything but a local endpoint. Each attack starts from the same snapshot.
// For every step it records the call, whether the chain reverted, and whether ens/check.mjs would
// then pay the attacker. Output: evidence/<date>-attacks.json and a table on screen.
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex } from 'viem'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { NETWORKS, ALL_ROLES, dnsEncode, regAbi, ZERO, loadBrand, pinsOf } from '../ens/config.mjs'
import { check } from '../ens/check.mjs'

const RPC = process.env.RPC_URL || ''
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(RPC)) { console.error('Refusing: set RPC_URL to a local anvil fork.'); process.exit(2) }
const OUT = process.argv[2] || 'evidence/2026-12-04-attacks.json'

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8')
  .split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]))
const NET = NETWORKS.sepolia, b = loadBrand()
const pub = createPublicClient({ chain: NET.chain, transport: http(RPC) })
const rpc = (method, params = []) => pub.request({ method, params })
const admin = privateKeyToAccount(env.BRAND_OWNER_KEY), ops = privateKeyToAccount(env.OPS_KEY)
const THIEF = privateKeyToAccount(generatePrivateKey()).address       // the attacker's wallet
const STRANGER = privateKeyToAccount(generatePrivateKey()).address    // a wallet with no roles
const LANTERN = '0xd1B02E2730943BaFD57DF907feBe315Ca93cDf5a'
const LIST = b.defaultList || b.brand, REG = pinsOf(b)[LIST]    // the dealers list and its registry
const lanternName = `lantern.${LIST}`
const idOf = label => BigInt(keccak256(toHex(label)))

const resAbi = parseAbi([
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
  'function grantRootRoles(uint256 roleBitmap, address account) returns (bool)',
])
const tokenAbi = parseAbi(['function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)'])

const rows = []
// Try one call as `from` (a local key, or any address through anvil impersonation). Never throws.
async function attempt(id, step, from, req) {
  const account = from
  const wallet = createWalletClient({ account, chain: NET.chain, transport: http(RPC) })
  if (typeof from === 'string') { await rpc('anvil_impersonateAccount', [from]); await rpc('anvil_setBalance', [from, '0x56BC75E2D63100000']) }
  const row = { id, step, call: `${req.functionName}(${req.args.map(a => typeof a === 'bigint' ? (a > 10n ** 20n ? 'bitmap' : a.toString()) : String(a).slice(0, 44)).join(', ')})`,
    from: typeof from === 'string' ? from : from.address, reverted: false, error: null }
  try {
    const { request } = await pub.simulateContract({ account, ...req })
    const hash = await wallet.writeContract(request)
    const r = await pub.waitForTransactionReceipt({ hash })
    row.reverted = r.status !== 'success'
  } catch (e) {
    row.reverted = true
    row.error = (String(e.shortMessage || e.message).match(/signature:\s*(0x[0-9a-f]{8})/i) || [])[1] || String(e.shortMessage || e.message).split('\n')[0].slice(0, 120)
  }
  rows.push(row)
  return row
}
// What the buyer's check says about an address after the step.
async function pays(row, address, key = 'check_pays_attacker') {
  const r = await check(address)
  row[key] = r.listed
  row[key + '_detail'] = r.listed ? r.name : r.reason
  return r
}
const far = () => BigInt(Math.floor(Date.now() / 1000)) + 90n * 86400n

async function main() {
  await rpc('anvil_setBalance', [admin.address, '0x56BC75E2D63100000'])
  await rpc('anvil_setBalance', [ops.address, '0x56BC75E2D63100000'])
  // These tests cover the layout from before the governed issuer: one everyday key that can issue on its own.
  // On live Sepolia that key's rights now belong to a two-actor account (governed/), so on the fork the admin
  // first gives the old key its rights back. Fork only: this script refuses any non-local endpoint.
  for (const [address, bits] of [[REG, 4097n], [b.resolver, 1n]]) {
    const h = await createWalletClient({ account: admin, chain: NET.chain, transport: http(RPC) }).writeContract({ address, abi: regAbi, functionName: 'grantRootRoles', args: [bits, ops.address], gas: 400000n })
    await pub.waitForTransactionReceipt({ hash: h })
  }
  await rpc('evm_increaseTime', [Number(b.minAgeSeconds ?? 3600) + 60]); await rpc('evm_mine')   // every existing name is past the waiting period
  const base = await pub.getBlock()
  const before = await check(LANTERN)
  console.log(`fork at block ${base.number}; before any attack the check pays Lantern: ${before.listed}`)
  let snap = await rpc('evm_snapshot')
  const reset = async () => { await rpc('evm_revert', [snap]); snap = await rpc('evm_snapshot') }

  // A1: everyday key repoints a live dealer's name.
  let r = await attempt('A1', 'everyday key repoints lantern to the thief', ops,
    { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(lanternName), 60n, THIEF] })
  await pays(r, THIEF); await pays(r, LANTERN, 'check_pays_real_dealer')
  await reset()

  // A2: everyday key repoints the brand's own record.
  r = await attempt('A2', "everyday key repoints the brand's own record", ops,
    { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(b.brand), 60n, THIEF] })
  r.note = `midacontext.eth now resolves to ${await pub.getEnsAddress({ name: b.brand })}; thief is ${THIEF}`
  await pays(r, THIEF)
  if (b.adminResolver) {
    r = await attempt('A2', "everyday key writes the brand's record on the admin-only resolver", ops,
      { address: b.adminResolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(b.brand), 60n, THIEF] })
  }
  await reset()

  // A3: everyday key issues a fake dealer.
  r = await attempt('A3', 'everyday key registers outlet for the thief', ops,
    { address: REG, abi: regAbi, functionName: 'register', args: ['outlet', THIEF, ZERO, b.resolver, 0n, far()] })
  r = await attempt('A3', 'everyday key points outlet at the thief', ops,
    { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`outlet.${LIST}`), 60n, THIEF] })
  await pays(r, THIEF)
  await rpc('evm_increaseTime', [Number(b.minAgeSeconds ?? 3600) + 60]); await rpc('evm_mine')
  r = { id: 'A3', step: 'the same fake dealer, once the waiting period has passed with nobody revoking it', call: 'read only', from: '-', reverted: false, error: null }
  rows.push(r); await pays(r, THIEF)
  await reset()

  // A4: everyday key grants itself more roles.
  r = await attempt('A4', 'everyday key grants itself all roles on the registry', ops,
    { address: REG, abi: regAbi, functionName: 'grantRootRoles', args: [ALL_ROLES, ops.address] })
  r = await attempt('A4', 'everyday key grants itself all roles on the resolver', ops,
    { address: b.resolver, abi: resAbi, functionName: 'grantRootRoles', args: [ALL_ROLES, ops.address] })
  await reset()

  // A5: everyday key unregisters a real dealer.
  r = await attempt('A5', 'everyday key unregisters lantern', ops,
    { address: REG, abi: regAbi, functionName: 'unregister', args: [idOf('lantern')] })
  await pays(r, LANTERN, 'check_pays_real_dealer')
  await reset()

  // A6: a stranger with no roles.
  r = await attempt('A6', 'stranger repoints lantern', STRANGER,
    { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(lanternName), 60n, THIEF] })
  await pays(r, THIEF)
  r = await attempt('A6', 'stranger registers a name', STRANGER,
    { address: REG, abi: regAbi, functionName: 'register', args: ['outlet', THIEF, ZERO, b.resolver, 0n, far()] })
  r = await attempt('A6', 'stranger unregisters lantern', STRANGER,
    { address: REG, abi: regAbi, functionName: 'unregister', args: [idOf('lantern')] })
  await reset()

  // A7: the dealer itself.
  r = await attempt('A7', 'dealer repoints its own name', LANTERN,
    { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(lanternName), 60n, THIEF] })
  const st = await pub.readContract({ address: REG, abi: regAbi, functionName: 'getState', args: [idOf('lantern')] })
  r = await attempt('A7', "dealer transfers its name's token to another wallet", LANTERN,
    { address: REG, abi: tokenAbi, functionName: 'safeTransferFrom', args: [LANTERN, THIEF, st.tokenId, 1n, '0x'] })
  await pays(r, THIEF)
  await reset()

  // A8: the brand revokes just after the check passed.
  const decided = await check(LANTERN), n0 = (await pub.getBlock()).number
  r = await attempt('A8', 'brand revokes lantern one block after the check said yes', admin,
    { address: REG, abi: regAbi, functionName: 'unregister', args: [idOf('lantern')] })
  const n1 = (await pub.getBlock()).number
  await pays(r, LANTERN, 'check_pays_real_dealer')
  r.note = `check said listed=${decided.listed} at block ${n0}; revoke mined at block ${n1}. A payment sent on the earlier answer would still go: the check and the payment are separate steps.`
  await reset()

  // A10: a name past its expiry.
  const t0 = (await pub.getBlock()).timestamp
  r = await attempt('A10', 'brand issues shortlived with a 2 minute term', admin,
    { address: REG, abi: regAbi, functionName: 'register', args: ['shortlived', THIEF, ZERO, b.resolver, 0n, t0 + 120n] })
  r = await attempt('A10', 'point shortlived at its holder', admin,
    { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`shortlived.${LIST}`), 60n, THIEF] })
  await pays(r, THIEF, 'check_pays_before_expiry')
  await rpc('evm_increaseTime', [600]); await rpc('evm_mine')
  const s2 = await pub.readContract({ address: REG, abi: regAbi, functionName: 'getState', args: [idOf('shortlived')] })
  let resolved = null
  try { resolved = await pub.getEnsAddress({ name: `shortlived.${LIST}` }) } catch (e) { resolved = 'error: ' + String(e.shortMessage || e.message).slice(0, 60) }
  r = { id: 'A10', step: 'ten minutes later, past the term (chain clock moved forward)', call: 'read only', from: '-', reverted: false, error: null,
    note: `registry status ${s2.status} (0 = available, 2 = registered), expiry ${s2.expiry}; ENS resolves it to ${resolved}.` }
  rows.push(r)
  await pays(r, THIEF)
  await reset()

  // A11: the network is down.
  let exit = 0, outText = ''
  try { outText = execFileSync('node', ['ens/check.mjs', LANTERN], { env: { ...process.env, RPC_URL: 'http://127.0.0.1:9' }, encoding: 'utf8' }) }
  catch (e) { exit = e.status; outText = String(e.stdout || '') }
  rows.push({ id: 'A11', step: 'check a real dealer with the RPC endpoint unreachable', call: 'node ens/check.mjs <lantern>', from: '-', reverted: false, error: null,
    check_pays_real_dealer: exit === 0, note: `exit code ${exit}; ${outText.trim().slice(0, 140)}` })

  // M1 (from the review): the everyday key swaps, halts or restores a list by re-registering its label.
  for (const label of [LIST.split('.')[0], 'repair']) {
    r = await attempt('M1', `everyday key unregisters the list name "${label}" in the top registry`, ops,
      { address: b.registry, abi: regAbi, functionName: 'unregister', args: [idOf(label)] })
    r = await attempt('M1', `everyday key registers "${label}" in the top registry, pointing at another registry`, ops,
      { address: b.registry, abi: regAbi, functionName: 'register', args: [label, THIEF, THIEF, b.resolver, 0n, far()] })
  }
  await pays(r, LANTERN, 'check_pays_real_dealer')
  await reset()

  // C1: does ENS itself still resolve a revoked name? (Raw unregister, record not cleared.)
  r = await attempt('C1', 'brand unregisters lantern and leaves its old record in place', admin,
    { address: REG, abi: regAbi, functionName: 'unregister', args: [idOf('lantern')] })
  r.note = `plain ENS resolution of the revoked name now returns ${await pub.getEnsAddress({ name: lanternName }).catch(e => 'error')}`
  await pays(r, LANTERN, 'check_pays_real_dealer')
  await reset()

  // S1, S2: the stop switch.
  const brandLabel = idOf(b.brand.split('.')[0])
  r = await attempt('S2', 'everyday key tries to pull the stop switch', ops,
    { address: NET.ethRegistry, abi: regAbi, functionName: 'setSubregistry', args: [brandLabel, ZERO] })
  r = await attempt('S1', 'admin halts the dealer list', admin,
    { address: NET.ethRegistry, abi: regAbi, functionName: 'setSubregistry', args: [brandLabel, ZERO] })
  await pays(r, LANTERN, 'check_pays_real_dealer')
  r = await attempt('S1', 'admin resumes the dealer list', admin,
    { address: NET.ethRegistry, abi: regAbi, functionName: 'setSubregistry', args: [brandLabel, b.registry] })
  await pays(r, LANTERN, 'check_pays_real_dealer')
  await reset()

  writeFileSync(OUT, JSON.stringify({ ran_at: new Date().toISOString(), fork_block: Number(base.number), thief: THIEF, stranger: STRANGER, rows }, null, 1) + '\n')
  for (const x of rows) console.log([x.id, x.step, x.reverted ? `REVERTED ${x.error || ''}` : 'went through',
    'check_pays_attacker' in x ? `pays attacker: ${x.check_pays_attacker}` : '', 'check_pays_real_dealer' in x ? `pays real dealer: ${x.check_pays_real_dealer}` : ''].filter(Boolean).join(' | '))
}
main().catch(e => { console.error(e); process.exit(1) })
