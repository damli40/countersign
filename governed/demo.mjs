// Demo: one allowed issue through the governed Account, and the calls it refuses on chain.
//
//   RPC_URL=http://127.0.0.1:8545 node governed/demo.mjs      (local fork; moves the fork clock past the 1 h wait)
//   node governed/demo.mjs --live                             (Sepolia; no clock moves)
//
// Writes evidence/2026-12-04-governed.json (fork) or evidence/2026-12-04-governed-live.json (--live).
// Run after: setup.mjs mint, configure, handover --drop-old-key.
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { keccak256, toHex, encodeFunctionData, getAddress } from 'viem'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { GuardController, txIdFromReceipt, txStatusName } from '@bloxchain/sdk'
import { dnsEncode, ZERO, ROLE_REGISTRAR, ROLE_UNREGISTER, ROLE_SET_ADDR, regAbi } from '../ens/config.mjs'
import { loadEnv, wallets, pub, chain, LIVE, IS_FORK, RPC, SEL, OP_TYPE, targetsFor, brand, loadAccount, ensAbi,
  buildExecution, signAs, submitExecution, sendAnyway, errorName } from './lib.mjs'

const env = loadEnv(), W = wallets(env), A = loadAccount(), b = brand(), T = targetsFor(b)
const account = A.account
const rows = []
const out = { network: IS_FORK ? 'sepolia local fork (anvil)' : 'sepolia', rpc: IS_FORK ? RPC : 'live', account,
  actors: { owner_issuer: W.issuer.address, broadcaster_everyday_key: W.ops.address, recovery_brand_admin: W.admin.address },
  started: new Date().toISOString(), forkBlockAtStart: Number(await pub.getBlockNumber()), steps: rows }

const has = (addr, bitmap, who) => pub.readContract({ address: addr, abi: ensAbi, functionName: 'hasRootRoles', args: [bitmap, who] })
out.preconditions = {
  accountCanRegister: await has(T.register, ROLE_REGISTRAR | ROLE_UNREGISTER, account),
  accountCanSetAddress: await has(b.resolver, ROLE_SET_ADDR, account),
  oldKeyCanRegister: await has(T.register, ROLE_REGISTRAR, W.ops.address),
  oldKeyCanSetAddress: await has(b.resolver, ROLE_SET_ADDR, W.ops.address),
}
if (!out.preconditions.accountCanRegister || !out.preconditions.accountCanSetAddress) throw new Error('run "setup.mjs handover" first')

function record(id, what, expected, r, extra = {}) {
  const outcome = r.status === 'success' && (!r.inner?.length || r.inner.every(i => i.status === 'COMPLETED')) ? 'ALLOWED' : 'REJECTED'
  const row = { id, what, expected, outcome, ok: outcome === expected, tx: r.hash, status: r.status, gasUsed: r.gasUsed,
    error: r.error?.name || null, errorArgs: r.error?.args || undefined, inner: r.inner?.length ? r.inner : undefined, ...extra }
  rows.push(row)
  console.log(`${row.ok ? 'ok  ' : 'FAIL'} ${id.padEnd(10)} ${outcome.padEnd(8)} ${row.error || ''} ${r.hash}`)
  return row
}

// Owner-signed, broadcaster-submitted call through the Account.
async function governed(key, target, data, { signer = W.issuer, signerKey = env.ISSUER_KEY, from = W.opsW, tamper, expectReject } = {}) {
  const unsigned = await buildExecution(account, signer.address, target, key, data)
  const signed = await signAs(account, unsigned, signer, signerKey)
  if (tamper) tamper(signed)
  return submitExecution(account, signed, from, { expectReject })
}

const head = await pub.getBlock()
const label = 'gov-' + keccak256(toHex(String(Date.now()))).slice(2, 8)
const name = `${label}.dealers.midacontext.eth`
const seller = privateKeyToAccount(generatePrivateKey()).address
const expiry = head.timestamp + 90n * 86400n
const registerData = (target = T.register, lbl = label) => encodeFunctionData({ abi: ensAbi, functionName: 'register',
  args: [lbl, seller, ZERO, b.resolver, 0n, expiry] })
out.dealer = { name, seller }

// ---- ALLOWED ----------------------------------------------------------------------------------
console.log(`\nALLOWED: issue ${name} -> ${seller}`)
record('allow-1', `register ${label} on the dealers registry (issuer signs, everyday key submits)`, 'ALLOWED',
  await governed('register', T.register, registerData()))
record('allow-2', `setAddress for ${name} on the dealer resolver (issuer signs, everyday key submits)`, 'ALLOWED',
  await governed('setAddress', b.resolver, encodeFunctionData({ abi: ensAbi, functionName: 'setAddress', args: [dnsEncode(name), 60n, seller] })))

function check() {
  const e = { ...process.env }; if (IS_FORK) e.RPC_URL = RPC
  try { return JSON.parse(execFileSync('node', ['ens/check.mjs', seller], { cwd: new URL('..', import.meta.url).pathname, env: e }).toString()) }
  catch (x) { return JSON.parse(x.stdout.toString()) }
}
const c1 = check()
out.checkRightAfterIssue = { listed: c1.listed, name: c1.name, reason: c1.reason }
console.log(`check right after issue: listed=${c1.listed} ${c1.reason || c1.name}`)
if (IS_FORK) {
  await pub.request({ method: 'evm_increaseTime', params: [3700] }); await pub.request({ method: 'evm_mine', params: [] })
  const c2 = check()
  out.checkAfter3700s = { note: 'fork clock moved forward 3700 s', listed: c2.listed, name: c2.name, reason: c2.reason }
  console.log(`check after moving the fork clock 3700 s: listed=${c2.listed} ${c2.name || c2.reason}`)
}

// ---- REJECTED 1: wrong target ---------------------------------------------------------------------
console.log('\nREJECTED 1: right function, wrong contract')
record('reject-1', `register on the brand's TOP registry ${b.registry} (not whitelisted)`, 'REJECTED',
  await governed('register', b.registry, encodeFunctionData({ abi: ensAbi, functionName: 'register',
    args: ['fake-list', seller, ZERO, b.resolver, 0n, expiry] }), { expectReject: true }))

// ---- REJECTED 2: wrong function ---------------------------------------------------------------------
console.log('\nREJECTED 2: a function the Account was never given')
record('reject-2a', 'grantRootRoles(register+unregister, everyday key) on the dealers registry', 'REJECTED',
  await governed('grantRootRoles', T.register, encodeFunctionData({ abi: ensAbi, functionName: 'grantRootRoles',
    args: [ROLE_REGISTRAR | ROLE_UNREGISTER, W.ops.address] }), { expectReject: true }))
record('reject-2b', `setSubregistry(${label}, attacker registry) on the dealers registry`, 'REJECTED',
  await governed('setSubregistry', T.register, encodeFunctionData({ abi: ensAbi, functionName: 'setSubregistry',
    args: [BigInt(keccak256(toHex(label))), W.ops.address] }), { expectReject: true }))

// ---- REJECTED 3: one actor alone ---------------------------------------------------------------------
console.log('\nREJECTED 3: one actor alone')
const fake = 'fake-' + label.slice(4)
record('reject-3a', 'everyday key signs the issue itself and submits it (no issuer signature)', 'REJECTED',
  await governed('register', T.register, registerData(T.register, fake), { signer: W.ops, signerKey: env.OPS_KEY, expectReject: true }))
record('reject-3b', 'everyday key changes the name inside an issuer-signed request before submitting', 'REJECTED',
  await governed('register', T.register, registerData(T.register, 'signed-' + label.slice(4)), { expectReject: true,
    tamper: s => { s.txRecord.params.executionParams = '0x' + registerData(T.register, fake).slice(10) } }))
record('reject-3c', 'issuer key submits its own signed request (no broadcaster)', 'REJECTED',
  await governed('register', T.register, registerData(T.register, fake), { from: W.issuerW, expectReject: true }))
record('reject-3d', 'old everyday key calls register on the dealers registry directly (roles removed)', 'REJECTED',
  await sendAnyway(W.opsW, { address: T.register, abi: ensAbi, functionName: 'register', args: [fake, W.ops.address, ZERO, b.resolver, 0n, expiry] }),
  { note: out.preconditions.oldKeyCanRegister ? 'WARNING: old key still had roles when the demo started' : 'old key roles were removed by setup.mjs handover --drop-old-key' })
record('reject-3e', 'issuer key calls register on the dealers registry directly (it holds no registry roles)', 'REJECTED',
  await sendAnyway(W.issuerW, { address: T.register, abi: ensAbi, functionName: 'register', args: [fake, W.issuer.address, ZERO, b.resolver, 0n, expiry] }))

// ---- HELD: time-locked request sits pending, then is cancelled ------------------------------------------
console.log('\nHELD: issuer opens a time-locked revoke of the new dealer, then cancels it')
const gcI = new GuardController(pub, W.issuerW, account, chain), gcR = new GuardController(pub, W.opsW, account, chain)
const unregParams = '0x' + encodeFunctionData({ abi: ensAbi, functionName: 'unregister', args: [BigInt(keccak256(toHex(label)))] }).slice(10)
const req = await gcI.executeWithTimeLock(T.register, 0n, SEL.unregister, unregParams, 2_000_000n, OP_TYPE.unregister, { from: W.issuer.address })
const reqRcpt = await req.wait()
const txId = txIdFromReceipt(reqRcpt)
const rec = await gcR.getTransaction(txId)
const state = await pub.readContract({ address: T.register, abi: regAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(label)))] })
const held = { id: 'held-1', what: `time-locked unregister of ${label} requested by the issuer`, expected: 'PENDING', tx: req.hash,
  gasUsed: String(reqRcpt.gasUsed), txId: String(txId), recordStatus: txStatusName(rec.status), releaseTime: String(rec.releaseTime),
  nameStillRegistered: Number(state.status) === 2 }
held.ok = held.recordStatus === 'PENDING' && held.nameStillRegistered
rows.push(held)
console.log(`${held.ok ? 'ok  ' : 'FAIL'} held-1     ${held.recordStatus} (release ${new Date(Number(rec.releaseTime) * 1000).toISOString()}), name still registered: ${held.nameStillRegistered} ${req.hash}`)
record('held-2', 'issuer tries to approve its own time-locked request at once', 'REJECTED',
  await sendAnyway(W.issuerW, { address: account, abi: gcI.abi, functionName: 'approveTimeLockExecution', args: [txId] }, 2_500_000n))
const can = await gcI.cancelTimeLockExecution(txId, { from: W.issuer.address })
const canRcpt = await can.wait()
const after = await gcR.getTransaction(txId)
const cancelled = { id: 'held-3', what: 'issuer cancels the time-locked request', expected: 'CANCELLED', tx: can.hash,
  gasUsed: String(canRcpt.gasUsed), recordStatus: txStatusName(after.status) }
cancelled.ok = cancelled.recordStatus === 'CANCELLED'
rows.push(cancelled)
console.log(`${cancelled.ok ? 'ok  ' : 'FAIL'} held-3     ${cancelled.recordStatus} ${can.hash}`)

out.finished = new Date().toISOString()
out.allOk = rows.every(r => r.ok) && (!IS_FORK || out.checkAfter3700s?.listed === true)
const file = new URL(`../evidence/2026-12-04-governed${LIVE && !IS_FORK ? '-live' : ''}.json`, import.meta.url)
writeFileSync(file, JSON.stringify(out, null, 2) + '\n')

console.log('\n' + 'step'.padEnd(10) + ' ' + 'result'.padEnd(10) + ' ' + 'on-chain error'.padEnd(30) + ' what')
for (const r of rows) console.log(r.id.padEnd(10) + ' ' + (r.outcome || r.recordStatus).padEnd(10) + ' ' + String(r.error || '-').padEnd(30) + ' ' + r.what)
console.log(`\nall as expected: ${out.allOk}. Written to ${file.pathname}`)
process.exit(out.allOk ? 0 : 1)
