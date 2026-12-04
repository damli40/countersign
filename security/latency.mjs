// How fast does a change on ENS reach the buyer's check? Measured on live Sepolia with block timestamps.
//
//   node security/latency.mjs [trials]        default 10
//
// T1 (revoke): issue a name, confirm the check pays it, send the revoke, then run the check in a loop
//    until it refuses. T2 (address change): repoint a name, then loop until the check sees the new address.
// Runs in its own list (timing.<brand>) so the dealer list is untouched. Signing key from .env, never printed.
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex, getAddress } from 'viem'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { NETWORKS, dnsEncode, regAbi, ZERO, loadBrand, findRegistry } from '../ens/config.mjs'
import { check } from '../ens/check.mjs'

const N = Number(process.argv[2] || 10)
const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8')
  .split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]))
const b = loadBrand(), NET = NETWORKS[b.network], LIST = `timing.${b.brand}`
const account = privateKeyToAccount(env.BRAND_OWNER_KEY)
const pub = createPublicClient({ chain: NET.chain, transport: http(NET.rpc) })
const wallet = createWalletClient({ account, chain: NET.chain, transport: http(NET.rpc) })
const resAbi = parseAbi(['function setAddress(bytes name, uint256 coinType, bytes addressBytes)'])
const fresh = () => privateKeyToAccount(generatePrivateKey()).address
const far = () => BigInt(Math.floor(Date.now() / 1000)) + 30n * 86400n

async function mined(req) {            // send and wait: used for set-up steps that are not being timed
  const { request } = await pub.simulateContract({ account, ...req })
  return pub.waitForTransactionReceipt({ hash: await wallet.writeContract(request) })
}
// Send one transaction and loop the check until it shows `want`. Times are wall-clock milliseconds.
async function timed(req, address, want) {
  const { request } = await pub.simulateContract({ account, ...req })
  const sentAt = Date.now()
  const hash = await wallet.writeContract(request)
  const receiptP = pub.waitForTransactionReceipt({ hash, pollingInterval: 500 })
  let seenAt = null, checks = 0
  while (Date.now() - sentAt < 180000) {
    const r = await check(address, LIST); checks++
    if (r.listed === want) { seenAt = Date.now(); break }
  }
  const receipt = await receiptP
  const block = await pub.getBlock({ blockNumber: receipt.blockNumber })
  const tip = await pub.getBlockNumber()
  return { tx: hash, block: Number(receipt.blockNumber), block_time: Number(block.timestamp),
    sent_to_seen_s: seenAt ? (seenAt - sentAt) / 1000 : null,
    block_time_to_seen_s: seenAt ? seenAt / 1000 - Number(block.timestamp) : null,
    blocks_after_inclusion_when_seen: Number(tip) - Number(receipt.blockNumber), checks }
}
const stats = xs => { const s = xs.filter(x => x !== null).sort((a, b) => a - b); return { n: s.length, median: s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null, min: s[0], worst: s[s.length - 1] } }

let registry = await findRegistry(pub, NET, LIST)
if (registry === ZERO) {
  execFileSync('node', ['ens/setup.mjs', 'list', 'timing'], { stdio: 'inherit' })
  registry = await findRegistry(pub, NET, LIST)
}
console.log(`list ${LIST}, registry ${registry}, ${N} trials each`)
const out = { list: LIST, registry, started: new Date().toISOString(), revoke: [], address_change: [] }

for (let i = 0; i < N; i++) {
  const label = `r${Date.now().toString(36)}`, addr = fresh()
  await mined({ address: registry, abi: regAbi, functionName: 'register', args: [label, addr, ZERO, b.resolver, 0n, far()] })
  await mined({ address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`${label}.${LIST}`), 60n, addr] })
  if (!(await check(addr, LIST)).listed) { console.log('trial skipped: name never became payable'); continue }
  const t = await timed({ address: registry, abi: regAbi, functionName: 'unregister', args: [BigInt(keccak256(toHex(label)))] }, addr, false)
  out.revoke.push(t); console.log('revoke', i + 1, JSON.stringify(t))
}

const label = `a${Date.now().toString(36)}`
await mined({ address: registry, abi: regAbi, functionName: 'register', args: [label, account.address, ZERO, b.resolver, 0n, far()] })
for (let i = 0; i < N; i++) {
  const addr = fresh()
  const t = await timed({ address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`${label}.${LIST}`), 60n, addr] }, addr, true)
  out.address_change.push(t); console.log('address change', i + 1, JSON.stringify(t))
}
out.summary = {
  revoke_sent_to_refused_s: stats(out.revoke.map(t => t.sent_to_seen_s)),
  revoke_block_time_to_refused_s: stats(out.revoke.map(t => t.block_time_to_seen_s)),
  revoke_blocks_after_inclusion: stats(out.revoke.map(t => t.blocks_after_inclusion_when_seen)),
  address_change_sent_to_seen_s: stats(out.address_change.map(t => t.sent_to_seen_s)),
  address_change_block_time_to_seen_s: stats(out.address_change.map(t => t.block_time_to_seen_s)),
  address_change_blocks_after_inclusion: stats(out.address_change.map(t => t.blocks_after_inclusion_when_seen)),
}
writeFileSync('evidence/2026-12-04-latency.json', JSON.stringify(out, null, 1) + '\n')
console.log(JSON.stringify(out.summary, null, 1))
