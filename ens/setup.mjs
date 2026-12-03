// The brand's side: create its dealer registry on ENSv2 and issue or revoke dealer names.
//
//   node ens/setup.mjs brand <label> [days]              register <label>.eth with its own registry + resolver
//   node ens/setup.mjs issue <dealer> <address> [days]   <dealer>.<brand> -> address (live dealer)
//   node ens/setup.mjs revoke <dealer>                   unregister: the name stops resolving at once
//   node ens/setup.mjs status
//
// NETWORK=sepolia (default) or mainnet. The signing key is read from .env (BRAND_OWNER_KEY) and
// never printed. Dealer names are issued with no roles: the dealer cannot transfer the name or
// change where it points; only the brand can, and the brand can unregister it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex, erc20Abi,
  encodeFunctionData } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { NETWORKS, ALL_ROLES, STATUS, BRAND_FILE, dnsEncode } from './config.mjs'

const env = Object.fromEntries(readFileSync(new URL('../.env', import.meta.url), 'utf8')
  .split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]))
const NET = NETWORKS[process.env.NETWORK || 'sepolia']
const account = privateKeyToAccount(env.BRAND_OWNER_KEY)
const pub = createPublicClient({ chain: NET.chain, transport: http(NET.rpc) })
const wallet = createWalletClient({ account, chain: NET.chain, transport: http(NET.rpc) })

const factoryAbi = parseAbi(['function deployProxy(address implementation, uint256 salt, bytes data) returns (address)'])
const regAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants)',
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function unregister(uint256 anyId)',
  'function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))',
  'event LabelRegistered(uint256 indexed tokenId, bytes32 indexed labelHash, string label, address owner, uint64 expiry, address indexed sender)',
])
const resAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
])
const registrarAbi = parseAbi([
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)',
])

const DAY = 86400n
const ZERO32 = '0x' + '00'.repeat(32)
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function send(label, req) {
  const { request, result } = await pub.simulateContract({ account, ...req })
  const hash = await wallet.writeContract(request)
  const rcpt = await pub.waitForTransactionReceipt({ hash })
  if (rcpt.status !== 'success') throw new Error(label + ' reverted: ' + hash)
  console.log(`${label}: ${hash} (gas ${rcpt.gasUsed})`)
  return { result, rcpt }
}

function saltFor(kind, name) {
  return BigInt(keccak256(toHex(`dealer-gate:${kind}:${name}`)))
}

async function cmdBrand(label, days = 28) {
  if (existsSync(BRAND_FILE)) throw new Error('brand.json already exists; delete it only if you mean to start over')
  const brand = `${label}.eth`
  if (!(await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'isAvailable', args: [label] })))
    throw new Error(brand + ' is not available')
  const start = await pub.getBlockNumber()
  const grants = [{ account: account.address, roleBitmap: ALL_ROLES }]

  const { result: resolver } = await send('deploy resolver', { address: NET.factory, abi: factoryAbi, functionName: 'deployProxy',
    args: [NET.resolverImpl, saltFor('resolver', brand), encodeFunctionData({ abi: resAbi, functionName: 'initialize', args: [grants, []] })] })
  const { result: registry } = await send('deploy dealer registry', { address: NET.factory, abi: factoryAbi, functionName: 'deployProxy',
    args: [NET.userRegistryImpl, saltFor('registry', brand), encodeFunctionData({ abi: regAbi, functionName: 'initialize', args: [grants] })] })

  const duration = BigInt(days) * DAY
  const [base, premium] = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'getRegisterPrice', args: [label, duration, NET.usdc] })
  console.log(`price for ${brand}, ${days} days: ${Number(base + premium) / 1e6} USDC`)
  const secret = keccak256(toHex(crypto.randomUUID()))
  const commitment = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: 'makeCommitment',
    args: [label, account.address, secret, registry, resolver, duration, ZERO32] })
  const { rcpt: c } = await send('commit', { address: NET.ethRegistrar, abi: registrarAbi, functionName: 'commit', args: [commitment] })
  await send('approve USDC', { address: NET.usdc, abi: erc20Abi, functionName: 'approve', args: [NET.ethRegistrar, base + premium] })
  // The register call is checked against the latest block's time, not the wall clock, so wait
  // until the chain itself is past the 60 s minimum commitment age (a local fork needs a nudge).
  const committedAt = (await pub.getBlock({ blockNumber: c.blockNumber })).timestamp
  console.log('waiting for the commit-reveal minimum age (60 s on chain)...')
  for (;;) {
    await sleep(5_000)
    if (/127\.0\.0\.1|localhost/.test(NET.rpc)) await pub.request({ method: 'evm_mine', params: [] })
    if ((await pub.getBlock()).timestamp >= committedAt + 70n) break
  }
  await send(`register ${brand}`, { address: NET.ethRegistrar, abi: registrarAbi, functionName: 'register',
    args: [label, account.address, secret, registry, resolver, duration, NET.usdc, ZERO32] })
  await send(`addr ${brand} -> brand owner`, { address: resolver, abi: resAbi, functionName: 'setAddress',
    args: [dnsEncode(brand), 60n, account.address] })

  const out = { network: process.env.NETWORK || 'sepolia', brand, registry, resolver, owner: account.address, fromBlock: Number(start) }
  writeFileSync(BRAND_FILE, JSON.stringify(out, null, 2) + '\n')
  console.log(JSON.stringify(out, null, 2))
}

async function cmdIssue(dealer, address, days = 90) {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  const expiry = BigInt(Math.floor(Date.now() / 1000)) + BigInt(days) * DAY
  // roleBitmap 0: the dealer gets no roles, so it cannot transfer the name or repoint it.
  await send(`issue ${dealer}.${b.brand}`, { address: b.registry, abi: regAbi, functionName: 'register',
    args: [dealer, address, '0x0000000000000000000000000000000000000000', b.resolver, 0n, expiry] })
  await send(`addr ${dealer}.${b.brand} -> ${address}`, { address: b.resolver, abi: resAbi, functionName: 'setAddress',
    args: [dnsEncode(`${dealer}.${b.brand}`), 60n, address] })
}

async function cmdRevoke(dealer) {
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  await send(`revoke ${dealer}.${b.brand}`, { address: b.registry, abi: regAbi, functionName: 'unregister',
    args: [BigInt(keccak256(toHex(dealer)))] })
}

async function cmdStatus() {
  console.log('brand owner', account.address, 'balance', Number(await pub.getBalance({ address: account.address })) / 1e18, 'ETH')
  console.log('USDC', Number(await pub.readContract({ address: NET.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] })) / 1e6)
  if (!existsSync(BRAND_FILE)) return console.log('no brand yet')
  const b = JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
  const logs = await pub.getContractEvents({ address: b.registry, abi: regAbi, eventName: 'LabelRegistered', fromBlock: BigInt(b.fromBlock) })
  for (const label of new Set(logs.map(l => l.args.label))) {
    const s = await pub.readContract({ address: b.registry, abi: regAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(label)))] })
    console.log(`${label}.${b.brand}: ${STATUS[s.status]}, expires ${new Date(Number(s.expiry) * 1000).toISOString()}`)
  }
}

const [cmd, ...a] = process.argv.slice(2)
const run = { brand: () => cmdBrand(a[0], a[1] && Number(a[1])), issue: () => cmdIssue(a[0], a[1], a[2] && Number(a[2])),
  revoke: () => cmdRevoke(a[0]), status: cmdStatus }[cmd]
if (!run) { console.error('usage: brand <label> | issue <dealer> <address> | revoke <dealer> | status'); process.exit(2) }
run().catch(e => { console.error(String(e.shortMessage || e.message).split('\n').slice(0, 6).join('\n')); process.exit(3) })
