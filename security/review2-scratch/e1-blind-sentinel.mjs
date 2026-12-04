// Review 2, E1: can the everyday key make the sentinel stop reporting, then get a new address paid?
//   RPC_URL=http://127.0.0.1:8545 node security/review2-scratch/e1-blind-sentinel.mjs
import { as, warp, rpc, b, ADMIN, OPS, LANTERN, FIXWELL, id, regAbi, resAbi, ZERO, dnsEncode, far } from '../review-scratch/lib.mjs'
import { deploy, checkCli, sentinelCli, show, pageCheck } from './lib2.mjs'
const DEALERS = 'dealers.midacontext.eth', REPAIR = 'repair.midacontext.eth'
const X = '0x00000000000000000000000000000000DeaDBeef'   // the thief's wallet
const sentinelSummary = r => `exit ${r.code}: ` + r.out.split('\n').filter(l => /ALERT|could not|alert\(s\)|all as approved/.test(l)).join(' | ')

await warp(3700)
console.log('setup: admin removes the stale lantern.midacontext.eth from the top registry, so the baseline is clean')
await as(ADMIN, { address: b.registry, abi: regAbi, functionName: 'unregister', args: [id('lantern')] }, 'admin unregister lantern (top)')
show('sentinel, clean', sentinelSummary(sentinelCli()))
const snap = await rpc('evm_snapshot')

console.log('\ncontrol: everyday key issues outlet.dealers to the thief, nothing else')
await as(OPS, { address: b.lists[DEALERS], abi: regAbi, functionName: 'register', args: ['outlet', X, ZERO, b.resolver, 0n, await far()] }, 'ops register outlet -> X')
await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode('outlet.' + DEALERS), 60n, X] }, 'ops setAddress outlet -> X')
show('sentinel', sentinelSummary(sentinelCli()))
await rpc('evm_revert', [snap])

const page = (await pageCheck()).check
for (const kind of ['OffchainPoison', 'Reverter', 'EOA']) {
  const s2 = await rpc('evm_snapshot')
  console.log(`\nattack (${kind}): everyday key issues a name in repair whose resolver is ${kind}, then outlet.dealers to the thief`)
  const poison = kind === 'EOA' ? '0x000000000000000000000000000000000000dEaD' : await deploy(kind)
  await as(OPS, { address: b.lists[REPAIR], abi: regAbi, functionName: 'register', args: ['zz', OPS, ZERO, poison, 0n, await far()] }, `ops register zz.repair with resolver ${kind}`)
  await as(OPS, { address: b.lists[DEALERS], abi: regAbi, functionName: 'register', args: ['outlet', X, ZERO, b.resolver, 0n, await far()] }, 'ops register outlet -> X')
  await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode('outlet.' + DEALERS), 60n, X] }, 'ops setAddress outlet -> X')
  show('sentinel right after issue', sentinelSummary(sentinelCli()))
  await warp(3700)
  show('sentinel one hour later', sentinelSummary(sentinelCli()))
  show('check.mjs thief on dealers', checkCli(X, DEALERS))
  show('check.mjs lantern on dealers', checkCli(LANTERN, DEALERS))
  show('check.mjs fixwell on repair', checkCli(FIXWELL, REPAIR))
  for (const [who, a, l] of [['thief', X, DEALERS], ['lantern', LANTERN, DEALERS], ['fixwell', FIXWELL, REPAIR]]) {
    let r; try { r = await page(l, a) } catch (e) { r = { listed: false, reason: 'THREW: ' + String(e.message).slice(0, 120) } }
    show(`page ${who} on ${l}`, { listed: r.listed, reason: r.reason })
  }
  await rpc('evm_revert', [s2])
}
