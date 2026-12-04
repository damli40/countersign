import { pub, rpc, as, warp, b, OPS, LANTERN, id, regAbi, resAbi, ZERO, dnsEncode, far, keccak256, toHex } from './lib.mjs'
import { check } from '../../ens/check.mjs'
import { liteCheck } from './lite.mjs'
const dns = n => '0x' + n.split('.').map(l => { const x = Buffer.from(l); return x.length.toString(16).padStart(2,'0') + x.toString('hex') }).join('') + '00'
const T = '0x7777777777777777777777777777777777777792'
const s = r => JSON.stringify({ listed: r.listed, name: r.name, reason: r.reason })
const h = keccak256(toHex('lantern')).slice(2)
console.log('== E6b: odd labels issued by the everyday key, each with its record set to T')
for (const label of ['x.lantern', 'LANTERN', `[${h}]`]) {
  await as(OPS, { address: b.registry, abi: regAbi, functionName: 'register', args: [label, T, ZERO, b.resolver, 0n, await far()] }, `register ${JSON.stringify(label.slice(0, 24))} -> T`)
  await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dns(`${label}.${b.brand}`), 60n, T] }, `record for ${label.slice(0, 24)}.${b.brand} -> T`)
}
const r0 = await check(T); console.log('immediately, check.mjs (T):', s(r0))
await warp(3700)
const r = await check(T)
console.log('after 1h, check.mjs (T):', s(r))
console.log('entries:', JSON.stringify(r.checked?.map(c => [c.name.slice(0, 34), c.status, c.resolves_to])))
console.log('after 1h, ens-lite (T):', s(await liteCheck(b.brand, T)))
console.log('viem resolves [h].midacontext.eth ->', await pub.getEnsAddress({ name: `[${h}].${b.brand}` }))
