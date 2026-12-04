// Review 2, E4: a fake dealer named "constructor". Plain lower-case, so the check considers it; but the sentinel looks
// it up in a plain JS object, where "constructor" is always present. No contract needed.
//   RPC_URL=http://127.0.0.1:8545 node security/review2-scratch/e4-constructor-label.mjs
import { as, warp, rpc, b, ADMIN, OPS, LANTERN, id, regAbi, resAbi, ZERO, dnsEncode, far } from '../review-scratch/lib.mjs'
import { checkCli, sentinelCli, show, pageCheck } from './lib2.mjs'
const DEALERS = 'dealers.midacontext.eth', X = '0x00000000000000000000000000000000DeaDBeef'
const sum = r => `exit ${r.code}: ` + r.out.split('\n').filter(l => /ALERT|could not|alert\(s\)|all as approved/.test(l)).join(' | ')
await warp(3700)
const s = await rpc('evm_snapshot')
await as(ADMIN, { address: b.registry, abi: regAbi, functionName: 'unregister', args: [id('lantern')] }, 'setup: admin removes stale lantern.midacontext.eth (clean baseline)')
show('sentinel, clean', sum(sentinelCli()))
await as(OPS, { address: b.lists[DEALERS], abi: regAbi, functionName: 'register', args: ['constructor', X, ZERO, b.resolver, 0n, await far()] }, 'everyday key issues constructor.dealers -> thief')
await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode('constructor.' + DEALERS), 60n, X] }, 'everyday key sets its address record')
show('sentinel right after issue', sum(sentinelCli()))
show('check.mjs thief now', checkCli(X, DEALERS))
await warp(3700)
show('sentinel one hour later', sum(sentinelCli()))
show('check.mjs thief one hour later', checkCli(X, DEALERS))
show('check.mjs lantern', checkCli(LANTERN, DEALERS))
const page = (await pageCheck()).check
const r = await page(DEALERS, X); show('page thief', { listed: r.listed, name: r.name })
await rpc('evm_revert', [s])
