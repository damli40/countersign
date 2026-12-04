// Review 2, E2: everything the everyday key might try, on the fork. Each attempt is simulated then sent.
//   RPC_URL=http://127.0.0.1:8545 node security/review2-scratch/e2-everyday-key.mjs
import { parseAbi } from 'viem'
import { as, warp, rpc, b, OPS, LANTERN, id, regAbi, resAbi, ZERO, dnsEncode, far, NET, deployRegistry } from '../review-scratch/lib.mjs'
import { checkCli, sentinelCli, show } from './lib2.mjs'
const DEALERS = 'dealers.midacontext.eth', REPAIR = 'repair.midacontext.eth', TIMING = 'timing.midacontext.eth'
const X = '0x00000000000000000000000000000000DeaDBeef'
const D = b.lists[DEALERS]
const extra = parseAbi(['function renew(uint256 anyId, uint64 newExpiry)', 'function grantRoles(uint256 anyId, uint256 roleBitmap, address account) returns (bool)',
  'function setAlias(bytes fromName, bytes toName)', 'function clearRecords(bytes name)', 'function setParent(address parent, string label)',
  'function upgradeToAndCall(address impl, bytes data)', 'function setApprovalForAll(address operator, bool approved)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)'])
await warp(3700)
const snap = await rpc('evm_snapshot')
const sum = r => `exit ${r.code}: ` + r.out.split('\n').filter(l => /ALERT|could not|alert\(s\)|all as approved/.test(l)).join(' | ')

console.log('top registry (H1 / M1): everyday key on the list names')
for (const [fn, args] of [['unregister', [id('dealers')]], ['setSubregistry', [id('dealers'), ZERO]], ['setSubregistry', [id('dealers'), X]],
  ['setResolver', [id('dealers'), X]], ['register', ['dealers2', OPS, D, ZERO, 0n, await far()]], ['grantRootRoles', [1n, OPS]]])
  await as(OPS, { address: b.registry, abi: regAbi, functionName: fn, args }, `top.${fn}(${args.map(String).join(',').slice(0, 60)})`)
await as(OPS, { address: b.registry, abi: extra, functionName: 'renew', args: [id('dealers'), 2000000000n] }, 'top.renew(dealers)')
await as(OPS, { address: b.registry, abi: extra, functionName: 'setParent', args: [X, 'x'] }, 'top.setParent')
await as(OPS, { address: NET.ethRegistry, abi: regAbi, functionName: 'setSubregistry', args: [id('midacontext'), ZERO] }, '.eth setSubregistry(midacontext, 0)')

console.log('\ninside the dealers list registry')
for (const [fn, args] of [['setSubregistry', [id('lantern'), X]], ['setResolver', [id('lantern'), X]], ['grantRootRoles', [1n << 24n, OPS]],
  ['grantRootRoles', [1n << 16n, OPS]], ['grantRootRoles', [1n << 4n, OPS]]])
  await as(OPS, { address: D, abi: regAbi, functionName: fn, args }, `dealers.${fn}(${args.map(String).join(',').slice(0, 50)})`)
await as(OPS, { address: D, abi: extra, functionName: 'renew', args: [id('lantern'), 2000000000n] }, 'dealers.renew(lantern)')
await as(OPS, { address: D, abi: extra, functionName: 'grantRoles', args: [id('lantern'), 1n << 24n, OPS] }, 'dealers.grantRoles(lantern, SET_RESOLVER, ops)')
await as(OPS, { address: D, abi: extra, functionName: 'upgradeToAndCall', args: [X, '0x'] }, 'dealers.upgradeToAndCall')
await as(OPS, { address: b.lists[TIMING], abi: regAbi, functionName: 'register', args: ['t1', X, ZERO, b.resolver, 0n, await far()] }, 'timing.register (no role expected)')

console.log('\nresolvers')
await as(OPS, { address: b.adminResolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode(DEALERS), 60n, X] }, 'adminResolver.setAddress(dealers.midacontext.eth)')
await as(OPS, { address: b.resolver, abi: extra, functionName: 'setAlias', args: [dnsEncode('lantern.' + DEALERS), dnsEncode('outlet.' + DEALERS)] }, 'dealerResolver.setAlias')
await as(OPS, { address: b.resolver, abi: extra, functionName: 'clearRecords', args: [dnsEncode('lantern.' + DEALERS)] }, 'dealerResolver.clearRecords')
await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'grantRootRoles', args: [1n << 28n, OPS] }, 'dealerResolver.grantRootRoles(SET_ALIAS)')

console.log('\nM2: a name issued WITH roles, holder strips its own roles, is it then payable?')
await as(OPS, { address: D, abi: regAbi, functionName: 'register', args: ['sleeper', X, ZERO, b.resolver, (1n << 24n) | ((1n << 24n) << 128n), await far()] }, 'ops register sleeper -> X with SET_RESOLVER + admin')
await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode('sleeper.' + DEALERS), 60n, X] }, 'ops setAddress sleeper -> X')
await warp(3700)
show('check X before strip', checkCli(X, DEALERS))
await as(X, { address: D, abi: regAbi, functionName: 'unregister', args: [id('lantern')] }, 'X unregister lantern (no role, expect revert)')
await as(X, { address: D, abi: parseAbi(['function revokeRoles(uint256 anyId, uint256 roleBitmap, address account) returns (bool)']), functionName: 'revokeRoles', args: [id('sleeper'), (1n << 24n) | ((1n << 24n) << 128n), X] }, 'X revokes its own roles on sleeper')
show('check X after strip', checkCli(X, DEALERS))
await rpc('evm_revert', [snap])

console.log('\nre-register a label: everyday key revokes lantern and issues it again to the same wallet')
const s2 = await rpc('evm_snapshot')
await as(OPS, { address: D, abi: regAbi, functionName: 'unregister', args: [id('lantern')] }, 'ops unregister lantern')
await as(OPS, { address: D, abi: regAbi, functionName: 'register', args: ['lantern', LANTERN, ZERO, b.resolver, 0n, await far()] }, 'ops register lantern -> lantern again')
show('check lantern', checkCli(LANTERN, DEALERS))
show('sentinel', sum(sentinelCli()))
await rpc('evm_revert', [s2])

console.log('\na member name with its own registry (a list inside a list) issued to the thief')
const s3 = await rpc('evm_snapshot')
const R2 = await deployRegistry(OPS, 777n)
await as(OPS, { address: D, abi: regAbi, functionName: 'register', args: ['nest', X, R2, b.resolver, 0n, await far()] }, 'ops register nest -> X with own registry')
await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode('nest.' + DEALERS), 60n, X] }, 'ops setAddress nest -> X')
await warp(3700)
show('check X on dealers', checkCli(X, DEALERS))
show('check X on nest.dealers (unpinned)', checkCli(X, 'nest.' + DEALERS))
show('sentinel', sum(sentinelCli()))
await rpc('evm_revert', [s3])

console.log('\ndealer resolver: which names use it, and the everyday key repoints lantern')
const s4 = await rpc('evm_snapshot')
await as(OPS, { address: b.resolver, abi: resAbi, functionName: 'setAddress', args: [dnsEncode('lantern.' + DEALERS), 60n, X] }, 'ops setAddress lantern.dealers -> X')
show('check X', checkCli(X, DEALERS)); show('check lantern', checkCli(LANTERN, DEALERS))
show('sentinel', sum(sentinelCli()))
await rpc('evm_revert', [s4])
