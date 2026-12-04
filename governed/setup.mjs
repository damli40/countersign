// The governed issuer: a Bloxchain BasicAccount holds the right to issue dealer names, instead of one key.
//
//   node governed/setup.mjs mint                     mint the Account via the official BasicFactory (sent by the issuer key)
//   node governed/setup.mjs configure                guard batch + role batch: what the Account may call, and who may ask
//   node governed/setup.mjs handover [--drop-old-key] admin gives the Account the registry roles; the flag also takes
//                                                    them off the old everyday key, so that key alone can no longer issue
//   node governed/setup.mjs status                   read back actors, whitelist, grants and registry roles
//
// RPC_URL must be a local fork, or pass --live to send to Sepolia. Keys are read from .env, never printed.
import { BasicFactory, GuardController, RuntimeRBAC, EngineBlox, assertOwnedAccount, metaTxDeadlineFor,
  MetaTransactionSigner, GuardConfigActionType, RoleConfigActionType, encodeRegisterFunction, encodeAddTargetToWhitelist,
  guardConfigBatchExecutionParams, roleConfigBatchExecutionParams, encodeAddFunctionToRole, createBitmapFromActions,
  getBitValue, GUARD_CONTROLLER_OPERATION_TYPES as GC_OP, RUNTIME_RBAC_FUNCTION_SELECTORS as RBAC_SEL,
  RUNTIME_RBAC_OPERATION_TYPES as RBAC_OP, waitForTransactionAndAssertInner } from '@bloxchain/sdk'
import { ROLE_REGISTRAR, ROLE_UNREGISTER, ROLE_SET_ADDR } from '../ens/config.mjs'
import { basicFactoryAbi } from '@bloxchain/sdk/abi'
import { loadEnv, wallets, pub, chain, LIVE, IS_FORK, RPC, MINT, FACTORY_GAS, GCD, RBD, SIG, SEL, OP_NAME, SCHEMA_ACTIONS,
  OWNER_ACTIONS, BROADCASTER_ACTIONS, targetsFor, brand, loadAccount, saveAccount, ensAbi, send, TxAction, GC_SEL } from './lib.mjs'

const env = loadEnv()
const W = wallets(env)
const TIMELOCK_SEC = 86_400n            // BasicAccount floor: 1 day
const BATCH_GAS = 20_000_000n

console.log(`network: ${IS_FORK ? 'LOCAL FORK ' + RPC : 'LIVE Sepolia ' + RPC}`)

async function cmdMint() {
  try { const a = loadAccount(); throw new Error(`governed/account.json already names ${a.account}; delete it only to mint a second one`) }
  catch (e) { if (!/missing/.test(e.message)) throw e }
  // The mint must be sent by the owner itself (factory rule: msg.sender == initialOwner), so the issuer pays.
  // The node checks balance >= gas limit x max fee up front, and the limit is 100M on Sepolia, so fund for that.
  const { maxFeePerGas } = await pub.estimateFeesPerGas()
  const need = FACTORY_GAS * maxFeePerGas * 20n   // wide margin: the fee can move between funding and sending
  const bal = await pub.getBalance({ address: W.issuer.address })
  if (bal < need) {
    // Explicit gas: under the Amsterdam rules a transfer that creates an account costs ~205k, and anvil's estimate says 21k.
    const hash = await W.adminW.sendTransaction({ to: W.issuer.address, value: need - bal, gas: 300_000n })
    await pub.waitForTransactionReceipt({ hash })
    console.log(`admin sent ${Number(need - bal) / 1e18} ETH for the mint's gas to the issuer key ${W.issuer.address}: ${hash}`)
  }
  const factory = new BasicFactory(pub, W.issuerW, MINT.factory, chain, FACTORY_GAS)
  if ((await factory.implementation()).toLowerCase() !== MINT.implementation.toLowerCase()) throw new Error('factory implementation mismatch')
  // Sent directly, not through the SDK's cloneBlox: the SDK simulates the call first, and public endpoints cap a
  // simulated call below the ~77M gas this mint uses on Sepolia, so the simulation fails although the real call fits.
  const hash = await W.issuerW.writeContract({ address: MINT.factory, abi: basicFactoryAbi, functionName: 'cloneBlox',
    args: [W.issuer.address, W.ops.address, W.admin.address, TIMELOCK_SEC], gas: FACTORY_GAS })
  const r = { hash, wait: () => pub.waitForTransactionReceipt({ hash }) }
  const rcpt = await r.wait()
  if (rcpt.status !== 'success') throw new Error('mint reverted: ' + r.hash)
  const account = factory.cloneAddressFromReceipt(rcpt)
  await assertOwnedAccount(pub, account, W.issuer.address)
  if (!(await factory.isClone(account))) throw new Error('not a clone of the official factory')
  const out = { network: 'sepolia', account, factory: MINT.factory, implementation: MINT.implementation, owner: W.issuer.address,
    broadcaster: W.ops.address, recovery: W.admin.address, timeLockPeriodSec: Number(TIMELOCK_SEC), mintTx: r.hash,
    mintGasUsed: Number(rcpt.gasUsed), mintBlock: Number(rcpt.blockNumber), fork: IS_FORK }
  saveAccount(out)
  console.log(`minted BasicAccount ${account}: ${r.hash} (gas ${rcpt.gasUsed})`)
}

// Owner signs a config batch, broadcaster submits it. Inner status must be COMPLETED, not just a mined receipt.
async function signedBatch(account, { handlerSelector, executionSelector, operationType, executionParams }) {
  const gc = new GuardController(pub, undefined, account, chain)
  const params = await gc.createMetaTxParams(account, handlerSelector, TxAction.SIGN_META_REQUEST_AND_APPROVE,
    await metaTxDeadlineFor(pub, 3600n), 0n, W.issuer.address)
  const s = new MetaTransactionSigner(pub, undefined, account, chain)
  const unsigned = await s.createUnsignedMetaTransactionForNew({ requester: W.issuer.address, target: account, value: 0n,
    gasLimit: BATCH_GAS, operationType, executionSelector, executionParams }, params)
  return s.signMetaTransaction(unsigned, W.issuer.address, env.ISSUER_KEY)
}

async function cmdConfigure() {
  const { account } = loadAccount(), b = brand(), targets = targetsFor(b)
  const gc = new GuardController(pub, W.opsW, account, chain)     // views are permissioned: read as the broadcaster
  const rbac = new RuntimeRBAC(pub, W.opsW, account, chain)
  const supported = (await gc.getSupportedFunctions()).map(s => s.toLowerCase())

  // Lock 2: register the three schemas and whitelist exactly one target for each.
  const guard = []
  for (const k of Object.keys(SIG)) {
    if (!supported.includes(SEL[k].toLowerCase()))
      guard.push({ actionType: GuardConfigActionType.REGISTER_FUNCTION, data: encodeRegisterFunction(pub, GCD, SIG[k], OP_NAME[k], SCHEMA_ACTIONS[k]) })
    let wl = []
    try { wl = (await gc.getFunctionWhitelistTargets(SEL[k])).map(a => a.toLowerCase()) } catch {}
    if (!wl.includes(targets[k].toLowerCase()))
      guard.push({ actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(pub, GCD, SEL[k], targets[k]) })
  }
  if (guard.length) {
    const signed = await signedBatch(account, { handlerSelector: GC_SEL.GUARD_CONFIG_BATCH_META_SELECTOR,
      executionSelector: GC_SEL.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR, operationType: GC_OP.CONTROLLER_CONFIG_BATCH,
      executionParams: guardConfigBatchExecutionParams(pub, GCD, guard) })
    const r = await gc.guardConfigBatchRequestAndApprove(signed, { from: W.ops.address, gas: BATCH_GAS })
    await waitForTransactionAndAssertInner(pub, r.hash)
    const rc = await pub.getTransactionReceipt({ hash: r.hash })
    console.log(`guard batch (${guard.length} actions, owner-signed, broadcaster-submitted): ${r.hash} (gas ${rc.gasUsed})`)
  } else console.log('guard batch: already in place, nothing sent')

  // Lock 3: owner may sign, broadcaster may execute, on each selector. Self-registered selectors must name themselves
  // as handler (HandlerForSelectorMismatch otherwise).
  const roles = []
  for (const [roleHash, grantSet, name] of [[EngineBlox.OWNER_ROLE, OWNER_ACTIONS, 'OWNER'], [EngineBlox.BROADCASTER_ROLE, BROADCASTER_ACTIONS, 'BROADCASTER']]) {
    const have = (await rbac.getActiveRolePermissions(roleHash)).map(p => p.functionSelector.toLowerCase())
    for (const k of Object.keys(SIG)) {
      if (have.includes(SEL[k].toLowerCase())) continue
      roles.push({ actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(pub, RBD, roleHash, {
        functionSelector: SEL[k], grantedActionsBitmap: getBitValue(createBitmapFromActions(grantSet[k])), handlerForSelectors: [SEL[k]] }) })
      console.log(`  grant ${name} on ${k}: actions ${grantSet[k].join(',')}`)
    }
  }
  if (roles.length) {
    const signed = await signedBatch(account, { handlerSelector: RBAC_SEL.ROLE_CONFIG_BATCH_META_SELECTOR,
      executionSelector: RBAC_SEL.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, operationType: RBAC_OP.ROLE_CONFIG_BATCH,
      executionParams: roleConfigBatchExecutionParams(pub, RBD, roles) })
    const r = await rbac.roleConfigBatchRequestAndApprove(signed, { from: W.ops.address, gas: BATCH_GAS })
    await waitForTransactionAndAssertInner(pub, r.hash)
    const rc = await pub.getTransactionReceipt({ hash: r.hash })
    console.log(`role batch (${roles.length} grants, owner-signed, broadcaster-submitted): ${r.hash} (gas ${rc.gasUsed})`)
  } else console.log('role batch: already in place, nothing sent')
}

async function cmdHandover() {
  const { account } = loadAccount(), b = brand(), dealers = targetsFor(b).register
  const has = (addr, bitmap, who) => pub.readContract({ address: addr, abi: ensAbi, functionName: 'hasRootRoles', args: [bitmap, who] })
  if (!(await has(dealers, ROLE_REGISTRAR | ROLE_UNREGISTER, account)))
    await send(W.adminW, `admin grants register+unregister on the dealers registry to the Account`, { address: dealers, abi: ensAbi,
      functionName: 'grantRootRoles', args: [ROLE_REGISTRAR | ROLE_UNREGISTER, account] })
  else console.log('Account already holds register+unregister on the dealers registry')
  if (!(await has(b.resolver, ROLE_SET_ADDR, account)))
    await send(W.adminW, `admin grants set-address on the dealer resolver to the Account`, { address: b.resolver, abi: ensAbi,
      functionName: 'grantRootRoles', args: [ROLE_SET_ADDR, account] })
  else console.log('Account already holds set-address on the dealer resolver')
  if (process.argv.includes('--drop-old-key')) {
    if (await has(dealers, ROLE_REGISTRAR, W.ops.address) || await has(dealers, ROLE_UNREGISTER, W.ops.address))
      await send(W.adminW, `admin removes register+unregister on the dealers registry from the old everyday key`, { address: dealers,
        abi: ensAbi, functionName: 'revokeRootRoles', args: [ROLE_REGISTRAR | ROLE_UNREGISTER, W.ops.address] })
    if (await has(b.resolver, ROLE_SET_ADDR, W.ops.address))
      await send(W.adminW, `admin removes set-address on the dealer resolver from the old everyday key`, { address: b.resolver,
        abi: ensAbi, functionName: 'revokeRootRoles', args: [ROLE_SET_ADDR, W.ops.address] })
    console.log('old everyday key: no issue/revoke/set-address roles left')
  } else console.log('old everyday key keeps its roles (pass --drop-old-key to remove them)')
}

async function cmdStatus() {
  const a = loadAccount(), b = brand(), targets = targetsFor(b)
  const gc = new GuardController(pub, W.opsW, a.account, chain), rbac = new RuntimeRBAC(pub, W.opsW, a.account, chain)
  const out = { account: a.account, owner: await gc.owner(), broadcasters: await gc.getBroadcasters(), recovery: await gc.getRecovery(),
    timeLockPeriodSec: String(await gc.getTimeLockPeriodSec()), whitelist: {}, grants: {}, registryRoles: {} }
  for (const k of Object.keys(SIG)) { try { out.whitelist[k] = await gc.getFunctionWhitelistTargets(SEL[k]) } catch { out.whitelist[k] = 'not registered' } }
  for (const [n, h] of [['OWNER', EngineBlox.OWNER_ROLE], ['BROADCASTER', EngineBlox.BROADCASTER_ROLE]])
    out.grants[n] = (await rbac.getActiveRolePermissions(h)).filter(p => Object.values(SEL).map(s => s.toLowerCase()).includes(p.functionSelector.toLowerCase()))
      .map(p => ({ selector: p.functionSelector, bitmap: Number(p.grantedActionsBitmap) }))
  const has = (addr, bitmap, who) => pub.readContract({ address: addr, abi: ensAbi, functionName: 'hasRootRoles', args: [bitmap, who] })
  for (const [n, who] of [['account', a.account], ['oldEverydayKey', W.ops.address], ['issuerKey', W.issuer.address]])
    out.registryRoles[n] = { dealersRegister: await has(targets.register, ROLE_REGISTRAR, who), dealersUnregister: await has(targets.register, ROLE_UNREGISTER, who),
      resolverSetAddr: await has(b.resolver, ROLE_SET_ADDR, who) }
  console.log(JSON.stringify(out, null, 2))
}

const [cmd] = process.argv.slice(2).filter(x => !x.startsWith('--'))
const run = { mint: cmdMint, configure: cmdConfigure, handover: cmdHandover, status: cmdStatus }[cmd]
if (!run) { console.error('usage: mint | configure | handover [--drop-old-key] | status   [--live]'); process.exit(2) }
run().catch(e => { console.error(String(e.shortMessage || e.message).split('\n').slice(0, 8).join('\n')); process.exit(3) })
