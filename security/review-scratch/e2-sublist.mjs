// E2: the everyday key replaces the registry behind repair.midacontext.eth with one a thief prepared earlier.
//     The waiting period is measured on the thief's registry, so the thief is payable in the same block.
// E3: the everyday key undoes the admin's stop switch on a sub-list.
// E3b: while repair is halted, is "repair" itself read as a payable member of midacontext.eth?
import { pub, rpc, as, warp, b, OPS, ADMIN, FIXWELL, LANTERN, id, regAbi, resAbi, ZERO, dnsEncode, deployResolver, deployRegistry, far } from './lib.mjs'
import { check } from '../../ens/check.mjs'
const T = '0x7777777777777777777777777777777777777773'   // thief's payout wallet, never issued anything by the brand
const X = '0x7777777777777777777777777777777777777774'   // thief's deployer wallet, no roles anywhere
const REPAIR = 'repair.midacontext.eth', repairReg = b.lists[REPAIR]
const show = (tag, r) => console.log(tag, JSON.stringify({ listed: r.listed, name: r.name, registry: r.registry, reason: r.reason, age: r.checked?.map(c => c.name + ':' + c.age_seconds).join(',') }))
const snap = await rpc('evm_snapshot')

console.log('== E2: sub-list registry swap')
// Step 1, done in advance by the thief with no keys at all. Nothing touches the brand's contracts.
const reg = await deployRegistry(X, 0x5151n), res = await deployResolver(X, 0x5152n)
await as(X, { address: reg, abi: regAbi, functionName: 'register', args: ['quickfix', T, ZERO, res, 0n, await far()] }, "thief registers quickfix -> T in the thief's own registry")
await as(X, { address: res, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(`quickfix.${REPAIR}`), 60n, T] }, "thief sets quickfix.repair.midacontext.eth -> T on the thief's resolver")
await warp(3700)   // the thief waits an hour; the brand sees nothing
show('before swap, check(T, repair):', await check(T, REPAIR))
// Step 2, the only step that needs the everyday key: swap the registry behind "repair" in one go.
await as(OPS, { address: b.registry, abi: regAbi, functionName: 'unregister', args: [id('repair')] }, 'everyday key unregisters the repair list name')
await as(OPS, { address: b.registry, abi: regAbi, functionName: 'register', args: ['repair', ADMIN, reg, b.adminResolver, 0n, await far()] }, "everyday key re-registers repair pointing at the thief's registry")
show('same block, check(T, repair):', await check(T, REPAIR))
show('same block, check(FIXWELL, repair):', await check(FIXWELL, REPAIR))
show('same block, check(T, brand):', await check(T))
await rpc('evm_revert', [snap]); const snap2 = await rpc('evm_snapshot')

console.log('== E3: everyday key undoes the stop switch on repair')
show('before halt, check(FIXWELL, repair):', await check(FIXWELL, REPAIR))
await as(ADMIN, { address: b.registry, abi: regAbi, functionName: 'setSubregistry', args: [id('repair'), ZERO] }, 'admin HALTS repair (setup.mjs halt --list repair.midacontext.eth)')
show('halted, check(FIXWELL, repair):', await check(FIXWELL, REPAIR))
show('halted, check(ADMIN, brand) [E3b: is the halted list label a payable member?]:', await check(ADMIN))
show('halted, check(LANTERN, brand) [other list unaffected?]:', await check(LANTERN))
await as(OPS, { address: b.registry, abi: regAbi, functionName: 'setSubregistry', args: [id('repair'), repairReg] }, 'everyday key calls setSubregistry directly (the halt path)')
await as(OPS, { address: b.registry, abi: regAbi, functionName: 'unregister', args: [id('repair')] }, 'everyday key unregisters the halted repair name')
await as(OPS, { address: b.registry, abi: regAbi, functionName: 'register', args: ['repair', ADMIN, repairReg, b.adminResolver, 0n, await far()] }, 'everyday key re-registers repair with the original registry')
show('after everyday key, check(FIXWELL, repair):', await check(FIXWELL, REPAIR))
await rpc('evm_revert', [snap2])
