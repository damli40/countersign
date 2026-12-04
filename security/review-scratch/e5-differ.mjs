// E5: places where the demo page's check (ens-lite.js) and ens/check.mjs answer differently.
import { pub, rpc, as, warp, b, OPS, ADMIN, LANTERN, id, regAbi, resAbi, ZERO, dnsEncode, far } from './lib.mjs'
import { check } from '../../ens/check.mjs'
import { liteCheck, liteCache } from './lite.mjs'
const A = '0x7777777777777777777777777777777777777781', B = '0x7777777777777777777777777777777777777782'
const s = r => JSON.stringify({ listed: r.listed, name: r.name, reason: r.reason })
const snap = await rpc('evm_snapshot')
console.log('== E5a: one address, two names, the first one disturbed')
await as(ADMIN, { address: b.registry, abi: regAbi, functionName: 'register', args: ['annex', A, ZERO, b.resolver, 0n, await far()] }, 'brand issues annex -> A')
await as(ADMIN, { address: b.registry, abi: regAbi, functionName: 'register', args: ['annex2', A, ZERO, b.resolver, 0n, await far()] }, 'brand issues annex2 -> A')
await as(ADMIN, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`annex2.${b.brand}`), 60n, A] }, 'annex2 record -> A')
await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`annex.${b.brand}`), 60n, B] }, 'annex record -> B (a typo, or a thief with the everyday key)')
await warp(3700)
console.log('check.mjs (A):', s(await check(A)))
console.log('ens-lite  (A):', s(await liteCheck(b.brand, A)))
await rpc('evm_revert', [snap]); liteCache.clear()
console.log('== E5c: the 30 second cache after a revoke')
console.log('ens-lite  (LANTERN) before revoke:', s(await liteCheck(b.brand, LANTERN)))
await as(ADMIN, { address: b.registry, abi: regAbi, functionName: 'unregister', args: [id('lantern')] }, 'brand revokes lantern')
console.log('check.mjs (LANTERN) after revoke:', s(await check(LANTERN)))
console.log('ens-lite  (LANTERN) after revoke, same page session:', s(await liteCheck(b.brand, LANTERN)))
await rpc('evm_revert', [snap])
