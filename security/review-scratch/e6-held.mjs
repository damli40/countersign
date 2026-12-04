// E6: things that should hold. Re-registering a dealer's label to a new owner; odd labels.
import { pub, rpc, as, warp, b, OPS, LANTERN, id, regAbi, resAbi, ZERO, dnsEncode, far, keccak256, toHex } from './lib.mjs'
import { check } from '../../ens/check.mjs'
import { liteCheck } from './lite.mjs'
const T = '0x7777777777777777777777777777777777777791'
const s = r => JSON.stringify({ listed: r.listed, name: r.name, reason: r.reason })
const snap = await rpc('evm_snapshot')
console.log('== E6a: everyday key re-issues the aged label "lantern" to the thief')
await as(OPS, { address: b.registry, abi: regAbi, functionName: 'unregister', args: [id('lantern')] }, 'unregister lantern')
await as(OPS, { address: b.registry, abi: regAbi, functionName: 'register', args: ['lantern', T, ZERO, b.resolver, 0n, await far()] }, 'register lantern -> T')
await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`lantern.${b.brand}`), 60n, T] }, 'lantern record -> T')
console.log('check.mjs (T):', s(await check(T)))
console.log('ens-lite  (T):', s(await liteCheck(b.brand, T)))
await rpc('evm_revert', [snap])
console.log('== E6b: labels with a dot, an empty label, upper case, and a bracketed labelhash (everyday key)')
const h = keccak256(toHex('lantern')).slice(2)
for (const label of ['x.lantern', '', 'LANTERN', `[${h}]`]) {
  const r = await as(OPS, { address: b.registry, abi: regAbi, functionName: 'register', args: [label, T, ZERO, b.resolver, 0n, await far()] }, `register ${JSON.stringify(label.slice(0, 20))} -> T`)
}
await warp(3700)
console.log('check.mjs (T):', s(await check(T)))
console.log('ens-lite  (T):', s(await liteCheck(b.brand, T)))
console.log('check.mjs (LANTERN):', s(await check(LANTERN)))
const r = await check(T); console.log('entries:', JSON.stringify(r.checked?.map(c => [c.name.slice(0, 30), c.status, c.resolves_to])))
await rpc('evm_revert', [snap])
