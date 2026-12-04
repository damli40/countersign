// Review 2, E3: (a) a resolver that answers with two words: check.mjs and the page read different addresses.
// (b) brand name lapses, a stranger re-registers it and undoes an admin halt of the dealers list.
// (c) the page's shared block variable: two checks at once mix two blocks.
//   RPC_URL=http://127.0.0.1:8545 node security/review2-scratch/e3-parity-and-lapse.mjs
import { as, warp, rpc, pub, b, ADMIN, OPS, LANTERN, FIXWELL, id, regAbi, resAbi, ZERO, dnsEncode, far, NET, deployRegistry } from '../review-scratch/lib.mjs'
import { checkCli, show, pageCheck, deploy } from './lib2.mjs'
const DEALERS = 'dealers.midacontext.eth', REPAIR = 'repair.midacontext.eth', D = b.lists[DEALERS]
const X = '0x00000000000000000000000000000000DeaDBeef', Y = '0x000000000000000000000000000000000000cafE'
await warp(3700)
const page = (await pageCheck()).check
const pg = async (a, l) => { try { const r = await page(l, a); return { listed: r.listed, reason: r.reason } } catch (e) { return { listed: false, threw: String(e.message).slice(0, 80) } } }

console.log('(a) two-word resolver, name issued to X, resolver answers (Y, X)')
let s = await rpc('evm_snapshot')
const tw = await deploy('TwoWords', [Y, X])
await as(OPS, { address: D, abi: regAbi, functionName: 'register', args: ['twin', X, ZERO, tw, 0n, await far()] }, 'ops register twin -> X, resolver TwoWords(Y, X)')
await warp(3700)
show('check.mjs X', checkCli(X, DEALERS)); show('page X', await pg(X, DEALERS))
await rpc('evm_revert', [s])

console.log('\n(b) admin halts dealers; brand name lapses; a stranger registers midacontext.eth and points it at a registry of their own')
s = await rpc('evm_snapshot')
await as(ADMIN, { address: b.registry, abi: regAbi, functionName: 'setSubregistry', args: [id('dealers'), ZERO] }, 'admin HALT dealers (top registry)')
show('check lantern after halt', checkCli(LANTERN, DEALERS))
// admin renews lantern so it outlives the brand (the admin key holds the renew role in the list registry)
await as(ADMIN, { address: D, abi: parseRenew(), functionName: 'renew', args: [id('lantern'), 1830000000n] }, 'admin renews lantern.dealers to 2027-12')
const st = await pub.readContract({ address: NET.ethRegistry, abi: regAbi, functionName: 'getState', args: [id('midacontext')] })
const now = (await pub.getBlock()).timestamp
await warp(Number(st.expiry - now) + 28 * 86400 + 3600)   // past expiry plus the registrar's 28-day grace period
show('registrar isAvailable(midacontext)', String(await pub.readContract({ address: NET.ethRegistrar, abi: parseAvail(), functionName: 'isAvailable', args: ['midacontext'] })))
const STRANGER = '0x0000000000000000000000000000000000005eed'
const R = await deployRegistry(STRANGER, 4242n)
await as(STRANGER, { address: R, abi: regAbi, functionName: 'register', args: ['dealers', STRANGER, D, ZERO, 0n, await far()] }, 'stranger: dealers -> the PINNED dealers registry, in their own registry')
// The stranger would pay the registrar; here the registrar's own call into the .eth registry is impersonated.
await as(NET.ethRegistrar, { address: NET.ethRegistry, abi: regAbi, functionName: 'register', args: ['midacontext', STRANGER, R, ZERO, 0n, await far()] }, '(registrar on the stranger\'s behalf) register midacontext.eth -> stranger, subregistry R')
show('check.mjs lantern on dealers', checkCli(LANTERN, DEALERS)); show('page lantern on dealers', await pg(LANTERN, DEALERS))
await rpc('evm_revert', [s])

console.log('\n(c) page: two checks at once (dealers, then repair started while the first is mid-way). Lantern revoked between.')
s = await rpc('evm_snapshot')
const orig = globalThis.fetch
let pauseNext = false, held, release
const heldP = new Promise(r => { held = r })
const gate = new Promise(r => { release = r })
globalThis.fetch = async (url, init) => {
  if (pauseNext) { pauseNext = false; held(); await gate }
  return orig(url, init)
}
const A = page(DEALERS, LANTERN, step => { if (step.startsWith('Checking lantern')) pauseNext = true })
await heldP                                                       // A has read the logs at block N and is about to read lantern's state
const N = await pub.getBlockNumber()
await as(ADMIN, { address: D, abi: regAbi, functionName: 'unregister', args: [id('lantern')] }, `admin revokes lantern at block ${N + 1n}`)
let bStarted; const bReady = new Promise(r => { bStarted = r })
const B = page(REPAIR, FIXWELL, step => { if (step.startsWith('Reading')) bStarted() })
await bReady; release()
const [ra, rb] = await Promise.all([A, B])
globalThis.fetch = orig
show('page A (dealers, started at block N where lantern was live)', { listed: ra.listed, reason: ra.reason })
show('page B (repair)', { listed: rb.listed })
await rpc('evm_revert', [s])
await rpc('evm_revert', [s]).catch(() => {})

function parseRenew() { return [{ type: 'function', name: 'renew', stateMutability: 'nonpayable', inputs: [{ name: 'anyId', type: 'uint256' }, { name: 'newExpiry', type: 'uint64' }], outputs: [] }] }
function parseAvail() { return [{ type: 'function', name: 'isAvailable', stateMutability: 'view', inputs: [{ name: 'label', type: 'string' }], outputs: [{ type: 'bool' }] }] }
