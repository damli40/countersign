// Do the demo page's check and ens/check.mjs give the same answer? Runs both on a LOCAL FORK through a
// set of states, including the attacks that got through before the fixes.
//
//   RPC_URL=http://127.0.0.1:8545 node security/parity.mjs
//
// The page's code is taken from demo/src/ens-lite.js as built, with only its endpoint list pointed at the fork.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex } from 'viem'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { NETWORKS, dnsEncode, regAbi, ZERO, loadBrand } from '../ens/config.mjs'
import { check } from '../ens/check.mjs'

const RPC = process.env.RPC_URL || ''
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(RPC)) { console.error('Refusing: set RPC_URL to a local anvil fork.'); process.exit(2) }
const b = loadBrand(), NET = NETWORKS.sepolia
const LIST = b.defaultList || b.brand, REG = { [b.brand]: b.registry, ...(b.lists || {}) }[LIST]   // the dealers list
const settings = { pins: { [b.brand]: b.registry, ...(b.lists || {}) }, minAgeSeconds: b.minAgeSeconds ?? 3600, fromBlock: b.fromBlock, top: b.brand, defaultList: b.defaultList }
let lite = readFileSync(new URL('../demo/src/ens-lite.js', import.meta.url), 'utf8')
  .replace('/*BRAND_JSON*/{ pins: {}, minAgeSeconds: 3600, fromBlock: 0 }', JSON.stringify(settings))
  .replace(/rpcs: \[[^\]]*\]/, `rpcs: ['${RPC}']`)
  .replace('if (hit && Date.now() - hit.at < 10000) return hit', '')          // no cache: every answer is fresh
const dir = mkdtempSync(join(tmpdir(), 'parity-')); writeFileSync(join(dir, 'lite.mjs'), lite + '\nexport { check }\n')
const page = (await import(join(dir, 'lite.mjs'))).check

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]))
const pub = createPublicClient({ chain: NET.chain, transport: http(RPC) })
const rpc = (m, p = []) => pub.request({ method: m, params: p })
const admin = privateKeyToAccount(env.BRAND_OWNER_KEY), ops = privateKeyToAccount(env.OPS_KEY)
const resAbi = parseAbi(['function setAddress(bytes name, uint256 coinType, bytes addressBytes)'])
const T = privateKeyToAccount(generatePrivateKey()).address
const LANTERN = '0xd1B02E2730943BaFD57DF907feBe315Ca93cDf5a', FIXWELL = '0x289e0eC50A23c41e46DB3f4C420DFD128Bca77eD'
const COPPER = '0xeeeB92aa5750F68c518246a92d984155eC7108a4', OLDMILL = '0x6C743e7D85fd6a8aFd855f34037A2D4f0F04e9b8'
const REPAIR = `repair.${b.brand}`, id = l => BigInt(keccak256(toHex(l)))
const far = async () => (await pub.getBlock()).timestamp + 90n * 86400n
async function tx(account, req) {
  const w = createWalletClient({ account, chain: NET.chain, transport: http(RPC) })
  const { request } = await pub.simulateContract({ account, ...req })
  await pub.waitForTransactionReceipt({ hash: await w.writeContract(request) })
}
const hour = async () => { await rpc('evm_increaseTime', [settings.minAgeSeconds + 60]); await rpc('evm_mine') }
let same = 0, diff = 0
async function compare(state, pairs) {
  for (const [who, addr, list] of pairs) {
    const a = (await check(addr, list)).listed, p = (await page(list, addr)).listed
    a === p ? same++ : diff++
    console.log(`${a === p ? 'same' : 'DIFFERENT'} | ${state} | ${who} on ${list} | check.mjs: ${a} | page: ${p}`)
  }
}
for (const a of [admin.address, ops.address]) await rpc('anvil_setBalance', [a, '0x56BC75E2D63100000'])
// These tests cover the layout from before the governed issuer: one everyday key that can issue on its own.
// On live Sepolia that key's rights now belong to a two-actor account (governed/), so on the fork the admin
// first gives the old key its rights back. Fork only: this script refuses any non-local endpoint.
for (const [address, bits] of [[REG, 4097n], [b.resolver, 1n]]) {
  const h = await createWalletClient({ account: admin, chain: NET.chain, transport: http(RPC) }).writeContract({ address, abi: regAbi, functionName: 'grantRootRoles', args: [bits, ops.address], gas: 400000n })
  await pub.waitForTransactionReceipt({ hash: h })
}
await rpc('evm_increaseTime', [settings.minAgeSeconds + 60]); await rpc('evm_mine')   // every existing name is past the waiting period
let snap = await rpc('evm_snapshot')
const reset = async () => { await rpc('evm_revert', [snap]); snap = await rpc('evm_snapshot') }
const base = [['lantern', LANTERN, LIST], ['copperline', COPPER, LIST], ['oldmill', OLDMILL, LIST], ['fixwell', FIXWELL, REPAIR], ['fixwell', FIXWELL, LIST], ['lantern', LANTERN, REPAIR]]

await compare('untouched', base)

await tx(ops, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`lantern.${LIST}`), 60n, T] })
await compare('everyday key repointed lantern', [['thief', T, LIST], ['lantern', LANTERN, LIST]]); await reset()

await tx(ops, { address: REG, abi: regAbi, functionName: 'register', args: ['outlet', T, ZERO, b.resolver, 0n, await far()] })
await tx(ops, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`outlet.${LIST}`), 60n, T] })
await compare('fake dealer, just issued', [['thief', T, LIST]])
await hour(); await compare('fake dealer, an hour old', [['thief', T, LIST], ['lantern', LANTERN, LIST]]); await reset()

for (const label of ['x.lantern', 'LANTERN']) {
  await tx(ops, { address: REG, abi: regAbi, functionName: 'register', args: [label, T, ZERO, b.resolver, 0n, await far()] })
  await tx(ops, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`${label}.${LIST}`), 60n, T] })
}
await hour(); await compare('look-alike labels, an hour old', [['thief', T, LIST], ['lantern', LANTERN, LIST]]); await reset()

await tx(ops, { address: REG, abi: regAbi, functionName: 'register', args: ['sleeper', T, ZERO, b.resolver, (1n << 24n) | ((1n << 28n) << 128n), await far()] })
await tx(ops, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`sleeper.${LIST}`), 60n, T] })
await hour(); await compare('name issued with roles, an hour old', [['thief', T, LIST]]); await reset()

await tx(admin, { address: b.registry, abi: regAbi, functionName: 'unregister', args: [id('repair')] })
await tx(admin, { address: b.registry, abi: regAbi, functionName: 'register', args: ['repair', admin.address, REG, b.adminResolver, 0n, await far()] })
await compare('repair list swapped to another registry', [['fixwell', FIXWELL, REPAIR], ['lantern', LANTERN, REPAIR]]); await reset()

await tx(admin, { address: b.registry, abi: regAbi, functionName: 'setSubregistry', args: [id('repair'), ZERO] })
await compare('repair list halted', [['fixwell', FIXWELL, REPAIR], ['admin', admin.address, LIST], ['lantern', LANTERN, LIST]]); await reset()

await tx(admin, { address: NET.ethRegistry, abi: regAbi, functionName: 'setSubregistry', args: [id(b.brand.split('.')[0]), ZERO] })
await compare('dealer list halted', [['lantern', LANTERN, LIST], ['fixwell', FIXWELL, REPAIR]]); await reset()

await tx(admin, { address: REG, abi: regAbi, functionName: 'unregister', args: [id('lantern')] })
await compare('lantern revoked', [['lantern', LANTERN, LIST]]); await reset()

console.log(`\n${same} same, ${diff} different`)
process.exit(diff ? 1 : 0)
