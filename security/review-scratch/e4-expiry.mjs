// E4: midacontext.eth itself was bought for 28 days. What happens when it lapses, and when a stranger buys it?
import { parseAbi, keccak256, toHex, erc20Abi, encodeAbiParameters } from 'viem'
import { pub, rpc, as, warp, b, NET, LANTERN, FIXWELL, id, regAbi, resAbi, ZERO, dnsEncode, deployResolver, deployRegistry, far } from './lib.mjs'
import { check } from '../../ens/check.mjs'
import { liteCheck } from './lite.mjs'
const X = '0x7777777777777777777777777777777777777775'   // a stranger, no roles anywhere
const T = '0x7777777777777777777777777777777777777776'   // the stranger's payout wallet
const show = (tag, r) => console.log(tag, JSON.stringify({ listed: r.listed, name: r.name, registry: r.registry, reason: r.reason }))
const registrarAbi = parseAbi([
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)',
])
const st = await pub.readContract({ address: NET.ethRegistry, abi: regAbi, functionName: 'getState', args: [id('midacontext')] })
const now = (await pub.getBlock()).timestamp
console.log('midacontext.eth expiry', new Date(Number(st.expiry) * 1000).toISOString(), '; fork time', new Date(Number(now) * 1000).toISOString())
await warp(Number(st.expiry - now) + 60)
console.log('-- one minute after midacontext.eth expires (nobody attacked):')
show('check(LANTERN, brand):', await check(LANTERN))
show('check(FIXWELL, repair):', await check(FIXWELL, 'repair.midacontext.eth'))
await warp(28 * 86400 + 60)
console.log('-- after the 28 day grace period: available?', await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'isAvailable', args: ['midacontext'] }))
// The stranger prepares: its own registry for the brand name, a "repair" list registry, and a resolver.
const brandReg = await deployRegistry(X, 0x6161n), repReg = await deployRegistry(X, 0x6162n), res = await deployResolver(X, 0x6163n)
// Buy midacontext.eth (USDC balance set directly in storage on the fork: slot 9 of the USDC contract).
const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [X, 9n]))
await rpc('anvil_setStorageAt', [NET.usdc, slot, '0x' + (10n ** 15n).toString(16).padStart(64, '0')])
const dur = 28n * 86400n
const [base, prem] = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'getRegisterPrice', args: ['midacontext', dur, NET.usdc] })
console.log('  price', Number(base + prem) / 1e6, 'USDC')
const secret = keccak256(toHex('x'))
const c = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'makeCommitment', args: ['midacontext', X, secret, brandReg, res, dur, '0x' + '00'.repeat(32)] })
await as(X, { address: NET.ethRegistrar, abi: registrarAbi, functionName: 'commit', args: [c] }, 'stranger commits to midacontext.eth')
await as(X, { address: NET.usdc, abi: erc20Abi, functionName: 'approve', args: [NET.ethRegistrar, base + prem] }, 'approve USDC')
await warp(70)
await as(X, { address: NET.ethRegistrar, abi: registrarAbi, functionName: 'register', args: ['midacontext', X, secret, brandReg, res, dur, NET.usdc, '0x' + '00'.repeat(32)] }, 'stranger registers midacontext.eth with its own registry')
await as(X, { address: brandReg, abi: regAbi, functionName: 'register', args: ['lantern', T, ZERO, res, 0n, await far()] }, 'stranger issues lantern -> T in its registry')
await as(X, { address: brandReg, abi: regAbi, functionName: 'register', args: ['repair', X, repReg, res, 0n, await far()] }, 'stranger creates the repair list in its registry')
await as(X, { address: repReg, abi: regAbi, functionName: 'register', args: ['fixwell', T, ZERO, res, 0n, await far()] }, 'stranger issues fixwell.repair -> T')
await as(X, { address: res, abi: resAbi, functionName: 'setAddress', args: [dnsEncode('lantern.midacontext.eth'), 60n, T] }, 'lantern.midacontext.eth -> T')
await as(X, { address: res, abi: resAbi, functionName: 'setAddress', args: [dnsEncode('fixwell.repair.midacontext.eth'), 60n, T] }, 'fixwell.repair.midacontext.eth -> T')
await warp(3700)
console.log('-- one hour after the stranger bought the name:')
show('check.mjs  (T, brand):', await check(T))
show('check.mjs  (T, repair.midacontext.eth):', await check(T, 'repair.midacontext.eth'))
show('ens-lite   (T, brand) [the demo page]:', await liteCheck('midacontext.eth', T))
show('check.mjs  (real LANTERN, brand):', await check(LANTERN))
