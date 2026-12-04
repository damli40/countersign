// Shared helpers for the review's fork experiments. Fork only; refuses any non-local RPC.
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex, encodeFunctionData, decodeEventLog } from 'viem'
import { NETWORKS, ALL_ROLES, dnsEncode, regAbi, ZERO, loadBrand } from '../../ens/config.mjs'
export const RPC = process.env.RPC_URL || ''
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(RPC)) { console.error('fork only'); process.exit(2) }
export const NET = NETWORKS.sepolia, b = loadBrand()
export const pub = createPublicClient({ chain: NET.chain, transport: http(RPC) })
export const rpc = (method, params = []) => pub.request({ method, params })
export const ADMIN = b.owner, OPS = '0x62E4287cd2EC4033226eed16e024609c46422404'
export const LANTERN = '0xd1B02E2730943BaFD57DF907feBe315Ca93cDf5a', FIXWELL = '0x289e0eC50A23c41e46DB3f4C420DFD128Bca77eD'
export const id = l => BigInt(keccak256(toHex(l)))
export const resAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
  'function grantRootRoles(uint256 roleBitmap, address account) returns (bool)',
  'function revokeRootRoles(uint256 roleBitmap, address account) returns (bool)',
])
export const factoryAbi = parseAbi(['function deployProxy(address implementation, uint256 salt, bytes data) returns (address)'])
export const tokenAbi = parseAbi(['function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)',
  'function roles(uint256 anyId, address account) view returns (uint256)'])
export { regAbi, ZERO, ALL_ROLES, dnsEncode, keccak256, toHex }
export async function as(from, req, label) {
  await rpc('anvil_impersonateAccount', [from]); await rpc('anvil_setBalance', [from, '0x56BC75E2D63100000'])
  const wallet = createWalletClient({ account: from, chain: NET.chain, transport: http(RPC) })
  try {
    const { request, result } = await pub.simulateContract({ account: from, ...req })
    const hash = await wallet.writeContract(request)
    const r = await pub.waitForTransactionReceipt({ hash })
    console.log(`  [tx ok] ${label} (${r.status}, block ${r.blockNumber})`)
    return result
  } catch (e) {
    const m = String(e.shortMessage || e.message).split('\n')[0].slice(0, 160)
    console.log(`  [REVERT] ${label}: ${m}`); return 'REVERT'
  }
}
export async function warp(s) { await rpc('evm_increaseTime', [s]); await rpc('evm_mine') }
export async function deployResolver(owner, salt) {
  return as(owner, { address: NET.factory, abi: factoryAbi, functionName: 'deployProxy',
    args: [NET.resolverImpl, salt, encodeFunctionData({ abi: resAbi, functionName: 'initialize', args: [[{ account: owner, roleBitmap: ALL_ROLES }], []] })] }, `deploy PermissionedResolver for ${owner.slice(0,8)}`)
}
export async function deployRegistry(owner, salt) {
  return as(owner, { address: NET.factory, abi: factoryAbi, functionName: 'deployProxy',
    args: [NET.userRegistryImpl, salt, encodeFunctionData({ abi: regAbi, functionName: 'initialize', args: [[{ account: owner, roleBitmap: ALL_ROLES }]] })] }, `deploy UserRegistry for ${owner.slice(0,8)}`)
}
export const far = async () => (await pub.getBlock()).timestamp + 90n * 86400n
