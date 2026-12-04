// Shared plumbing for the governed issuer (Bloxchain BasicAccount in front of the dealer registry).
//
// Three actors, so no single key can issue a dealer name:
//   OWNER       = the issuer key (ISSUER_KEY): signs each issue, never submits it
//   BROADCASTER = the everyday agent key (OPS_KEY): submits the signed request and pays gas
//   RECOVERY    = the brand admin (BRAND_OWNER_KEY): can move ownership if the issuer key is lost
//
// Keys come from ../.env and are never printed. RPC comes from RPC_URL. Nothing is sent to a network
// unless RPC_URL points at a local fork (127.0.0.1 / localhost) or --live is passed.
import { readFileSync, appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, http, keccak256, toHex, toFunctionSelector, decodeErrorResult,
  parseAbi, encodeFunctionData } from 'viem'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import official from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' }
import { resolveOfficialNetwork, assertNetworkIsOfficial, getOfficialBasicMint, getOfficialAddress,
  basicFactorySendGasLimit, GuardController, MetaTransactionSigner, metaTxDeadlineFor, TxAction,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC_SEL, ALL_ERROR_ABI, extractRevertData, decodeRevert,
  readInnerOutcomes, txStatusName } from '@bloxchain/sdk'
import { loadBrand } from '../ens/config.mjs'

export const ENV_FILE = new URL('../.env', import.meta.url)
export const ACCOUNT_FILE = new URL('./account.json', import.meta.url)

// ---- keys -------------------------------------------------------------------------------------
function readEnv() {
  return Object.fromEntries(readFileSync(ENV_FILE, 'utf8').split('\n').filter(l => l.includes('='))
    .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]))
}

// Returns the env, creating the issuer key on first use. The key is written to .env and never printed.
export function loadEnv() {
  let env = readEnv()
  if (!env.ISSUER_KEY) {
    const key = generatePrivateKey()
    const addr = privateKeyToAccount(key).address
    const text = readFileSync(ENV_FILE, 'utf8')
    appendFileSync(ENV_FILE, (text.endsWith('\n') ? '' : '\n') + `ISSUER_KEY=${key}\nISSUER_ADDRESS=${addr}\n`)
    console.log(`created a new issuer key in .env (address ${addr}; the key itself is not shown)`)
    env = readEnv()
  }
  for (const k of ['BRAND_OWNER_KEY', 'OPS_KEY', 'OPS_ADDRESS', 'ISSUER_KEY']) if (!env[k]) throw new Error(k + ' missing in .env')
  return env
}

// ---- network + live guard ---------------------------------------------------------------------
export const LIVE = process.argv.includes('--live')
export const RPC = process.env.RPC_URL || (LIVE ? 'https://ethereum-sepolia-rpc.publicnode.com' : null)
export const IS_FORK = !!RPC && /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(RPC)
if (!RPC) throw new Error('set RPC_URL (a local fork such as http://127.0.0.1:8545), or pass --live for Sepolia')
if (!IS_FORK && !LIVE) throw new Error(`RPC_URL ${RPC} is not a local fork. Refusing to send transactions without --live`)

export const chain = sepolia
export const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 120_000 }) })

export function wallets(env) {
  const issuer = privateKeyToAccount(env.ISSUER_KEY)
  const ops = privateKeyToAccount(env.OPS_KEY)
  const admin = privateKeyToAccount(env.BRAND_OWNER_KEY)
  if (ops.address.toLowerCase() !== env.OPS_ADDRESS.toLowerCase()) throw new Error('OPS_ADDRESS does not match OPS_KEY')
  const w = a => createWalletClient({ account: a, chain, transport: http(RPC, { timeout: 120_000 }) })
  return { issuer, ops, admin, issuerW: w(issuer), opsW: w(ops), adminW: w(admin) }
}

// ---- Bloxchain official addresses (from the installed @bloxchain/contracts) ---------------------
export const NETWORK = (() => { const n = resolveOfficialNetwork(official, chain.id); assertNetworkIsOfficial(n); return n })()
export const MINT = getOfficialBasicMint(NETWORK)            // { factory, implementation, ... }
export const FACTORY_GAS = basicFactorySendGasLimit(NETWORK)  // 100M on Sepolia (raised-gas network overlay)
export const GCD = getOfficialAddress(NETWORK, 'GuardControllerDefinitions')
export const RBD = getOfficialAddress(NETWORK, 'RuntimeRBACDefinitions')

// ---- what the Account may call ----------------------------------------------------------------
export const SIG = {
  register: 'register(string,address,address,address,uint256,uint64)',
  unregister: 'unregister(uint256)',
  setAddress: 'setAddress(bytes,uint256,bytes)',
}
export const SEL = Object.fromEntries(Object.entries(SIG).map(([k, s]) => [k, toFunctionSelector(s)]))
export const OP_NAME = { register: 'COUNTERSIGN_REGISTER', unregister: 'COUNTERSIGN_UNREGISTER', setAddress: 'COUNTERSIGN_SET_ADDRESS' }
export const OP_TYPE = Object.fromEntries(Object.entries(OP_NAME).map(([k, n]) => [k, keccak256(toHex(n))]))
export const HANDLER = GC_SEL.REQUEST_AND_APPROVE_EXECUTION_SELECTOR

// Supported actions per selector (the schema) and what each role is granted.
// Every selector: owner signs + broadcaster executes (the two-actor path).
// unregister only: the owner may also open and cancel a time-locked request (the HELD demo). Nobody is
// granted EXECUTE_TIME_DELAY_APPROVE, so a time-locked request can be cancelled but never executed alone.
export const SCHEMA_ACTIONS = {
  register: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
  setAddress: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
  unregister: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
    TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_APPROVE, TxAction.EXECUTE_TIME_DELAY_CANCEL],
}
export const OWNER_ACTIONS = {
  register: [TxAction.SIGN_META_REQUEST_AND_APPROVE],
  setAddress: [TxAction.SIGN_META_REQUEST_AND_APPROVE],
  unregister: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_CANCEL],
}
export const BROADCASTER_ACTIONS = {
  register: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
  setAddress: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
  unregister: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
}

// The only (selector, target) pairs the Account may call.
export function targetsFor(b) {
  const dealers = b.lists['dealers.midacontext.eth']
  if (!dealers) throw new Error('brand.json has no dealers.midacontext.eth list')
  return { register: dealers, unregister: dealers, setAddress: b.resolver }
}

export const brand = () => loadBrand()
export function loadAccount() {
  if (!existsSync(ACCOUNT_FILE)) throw new Error('governed/account.json missing: run "node governed/setup.mjs mint" first')
  const a = JSON.parse(readFileSync(ACCOUNT_FILE, 'utf8'))
  // An Account minted on a local fork does not exist on Sepolia (and the reverse), so never mix them up.
  if (!!a.fork !== IS_FORK) throw new Error(`governed/account.json was minted ${a.fork ? 'on a local fork' : 'on live Sepolia'}, but this run is ${IS_FORK ? 'on a fork' : 'live'}. Move that file aside (keep it as a record) before minting here`)
  return a
}
export const saveAccount = o => writeFileSync(ACCOUNT_FILE, JSON.stringify(o, null, 2) + '\n')

// ---- ENS-side ABIs and errors ----------------------------------------------------------------------
export const ensAbi = parseAbi([
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function unregister(uint256 anyId)',
  'function grantRootRoles(uint256 roleBitmap, address account) returns (bool)',
  'function revokeRootRoles(uint256 roleBitmap, address account) returns (bool)',
  'function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)',
  'function setSubregistry(uint256 anyId, address registry)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
  'error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)',
  'error EACCannotGrantRoles(uint256 resource, uint256 roleBitmap, address account)',
  'error EACCannotRevokeRoles(uint256 resource, uint256 roleBitmap, address account)',
])
const ERROR_ABI = [...ALL_ERROR_ABI, ...ensAbi.filter(x => x.type === 'error')]

// Name the custom error in a failed call, using the Bloxchain error ABI plus the ENS access-control errors.
export function errorName(err) {
  const data = extractRevertData(err)
  if (data && data !== '0x') {
    try { const d = decodeErrorResult({ abi: ERROR_ABI, data }); return { name: d.errorName, args: (d.args || []).map(String), data } } catch {}
    const d = decodeRevert(data)
    if (d) return { name: d.name || d.errorName || 'unknown', args: (d.args || []).map(String), data }
    return { name: 'undecoded', selector: data.slice(0, 10), data }
  }
  return { name: 'no revert data', message: String(err.shortMessage || err.message).split('\n')[0].slice(0, 200) }
}

// ---- meta-transactions -------------------------------------------------------------------------
// Build an unsigned "request and approve" meta-transaction for a call the Account makes to `target`.
// `signer` is who is supposed to sign (the requester).
export async function buildExecution(account, signer, target, key, data, gasLimit = 2_000_000n) {
  const gc = new GuardController(pub, undefined, account, chain)
  const params = await gc.createMetaTxParams(account, HANDLER, TxAction.SIGN_META_REQUEST_AND_APPROVE,
    await metaTxDeadlineFor(pub, 3600n), 0n, signer)
  const signerTool = new MetaTransactionSigner(pub, undefined, account, chain)
  return signerTool.createUnsignedMetaTransactionForNew({
    requester: signer, target, value: 0n, gasLimit, operationType: OP_TYPE[key] || keccak256(toHex('UNREGISTERED_CALL')),
    executionSelector: data.slice(0, 10), executionParams: '0x' + data.slice(10),
  }, params)
}

export async function signAs(account, unsigned, signerAccount, privateKey) {
  const s = new MetaTransactionSigner(pub, undefined, account, chain)
  return s.signMetaTransaction(unsigned, signerAccount.address, privateKey)
}

// Submit requestAndApproveExecution from `fromWallet`. First simulate (to name the error if it would
// revert), then send it anyway with a fixed gas limit so the rejection is recorded on chain with a hash.
export async function submitExecution(account, signed, fromWallet, { expectReject = false } = {}) {
  const gc = new GuardController(pub, fromWallet, account, chain)
  let simError = null
  try {
    await pub.simulateContract({ account: fromWallet.account, address: account, abi: gc.abi, functionName: 'requestAndApproveExecution', args: [signed] })
  } catch (e) { simError = errorName(e) }
  if (simError && !expectReject) throw new Error('simulation reverted: ' + JSON.stringify(simError))
  const r = await gc.requestAndApproveExecution(signed, { from: fromWallet.account.address, gas: 4_000_000n, simulationMode: 'skip' })
  const rcpt = await pub.waitForTransactionReceipt({ hash: r.hash })
  const inner = rcpt.status === 'success' ? readInnerOutcomes(rcpt).map(o => ({ txId: String(o.txId), status: txStatusName(o.status) })) : []
  return { hash: r.hash, status: rcpt.status, gasUsed: String(rcpt.gasUsed), block: Number(rcpt.blockNumber), error: simError, inner }
}

// Send a plain contract call even if it will revert, recording the revert on chain.
export async function sendAnyway(walletClient, req, gas = 500_000n) {
  let simError = null
  try { await pub.simulateContract({ account: walletClient.account, ...req }) } catch (e) { simError = errorName(e) }
  const hash = await walletClient.writeContract({ ...req, gas })
  const rcpt = await pub.waitForTransactionReceipt({ hash })
  return { hash, status: rcpt.status, gasUsed: String(rcpt.gasUsed), block: Number(rcpt.blockNumber), error: simError }
}

// Plain send that must succeed.
export async function send(walletClient, label, req) {
  const { request } = await pub.simulateContract({ account: walletClient.account, ...req })
  const hash = await walletClient.writeContract(request)
  const rcpt = await pub.waitForTransactionReceipt({ hash })
  if (rcpt.status !== 'success') throw new Error(label + ' reverted: ' + hash)
  console.log(`${label}: ${hash} (gas ${rcpt.gasUsed})`)
  return { hash, gasUsed: rcpt.gasUsed }
}

export { encodeFunctionData, TxAction, GC_SEL }
