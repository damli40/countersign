// Protocol addresses come from the ENS deployments table (docs.ens.domains/learn/deployments,
// read 3 Dec 2026) and were checked on-chain the same day. Brand settings live in brand.json,
// written by setup.mjs, so the check has no hard-coded brand, registry or dealer.
import { readFileSync, existsSync } from 'node:fs'
import { sepolia, mainnet } from 'viem/chains'
import { http, fallback, custom, ExecutionRevertedError } from 'viem'

export const NETWORKS = {
  sepolia: {
    chain: sepolia,
    rpc: process.env.RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com',
    // Endpoints for reading. The first two keep full event history (tested 4 Dec 2026). publicnode drops
    // history older than about 20,000 blocks, so it is last and would fail the log query on its own.
    readRpcs: ['https://sepolia.gateway.tenderly.co', 'https://eth-sepolia.api.onfinality.io/public', 'https://ethereum-sepolia-rpc.publicnode.com'],
    rootRegistry: '0xb458d6a3a77919449d03e7a6903c26827c1ec43f',
    ethRegistry: '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4',
    ethRegistrar: '0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3',
    factory: '0xda70306c98e97ece36f997a21368e53298572991',
    userRegistryImpl: '0x9bd8a88719068d09ecee662f36c0e3856708366a',
    resolverImpl: '0x115eb53f0c60696633855f90b138178fb40b2b2c',
    usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  },
  mainnet: {
    chain: mainnet,
    rpc: process.env.RPC_URL || 'https://ethereum-rpc.publicnode.com',
    rootRegistry: '0x2553c09be6447beffdb86fa622ad41fb8f77a91e',
    ethRegistry: '0xf60aba43e1f7f3dab1186ff03b561401c9df85e2',
    ethRegistrar: '0xd6d8369e55c94ae8afa714e6cf7ab5be54d5cc81',
    factory: '0x77510ba162dfea3d8989e3f0928a691b345730d2',
    userRegistryImpl: '0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72',
    resolverImpl: '0x565b0f456a04ac9b48758190e90030623cff57c5',
    usdc: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  },
}

const BRAND_FILE = new URL('./brand.json', import.meta.url)

export function loadBrand() {
  if (!existsSync(BRAND_FILE)) throw new Error('ens/brand.json missing: run setup.mjs first')
  return JSON.parse(readFileSync(BRAND_FILE, 'utf8'))
}

export { BRAND_FILE }

// Every role and its admin variant in the low 32 nybbles (EAC: one role per nybble, admin = << 128).
export const ALL_ROLES = (() => {
  let m = 0n
  for (let i = 0n; i < 32n; i++) m |= (1n << (4n * i)) | (1n << (4n * i + 128n))
  return m
})()

export const STATUS = ['AVAILABLE', 'RESERVED', 'REGISTERED']

export function dnsEncode(name) {
  const parts = name.split('.').filter(Boolean)
  const bytes = []
  for (const p of parts) {
    const b = Buffer.from(p, 'utf8')
    if (b.length > 63) throw new Error('label too long: ' + p)
    bytes.push(b.length, ...b)
  }
  bytes.push(0)
  return '0x' + Buffer.from(bytes).toString('hex')
}

// Shared by the check and the setup script.
import { parseAbi } from 'viem'

export const ZERO = '0x0000000000000000000000000000000000000000'

export const regAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants)',
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function unregister(uint256 anyId)',
  'function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))',
  'function getSubregistry(string label) view returns (address)',
  'function grantRootRoles(uint256 roleBitmap, address account) returns (bool)',
  'function revokeRootRoles(uint256 roleBitmap, address account) returns (bool)',
  'function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)',
  'function setResolver(uint256 anyId, address resolver)',
  'function setSubregistry(uint256 anyId, address registry)',
  'function getResolver(string label) view returns (address)',
  'event LabelRegistered(uint256 indexed tokenId, bytes32 indexed labelHash, string label, address owner, uint64 expiry, address indexed sender)',
])

// Registry roles (ENSv2 Enhanced Access Control): one nybble per role.
export const ROLE_REGISTRAR = 1n << 0n      // may register names in a registry
export const ROLE_UNREGISTER = 1n << 12n    // may unregister (revoke) names
export const ROLE_SET_ADDR = 1n << 0n       // on the resolver: may set address records

// Walk ENS from the root to the registry that holds a name's children: for "repair.midacontext.eth",
// root -> eth -> midacontext -> repair. Returns the zero address if any step is missing.
// blockNumber pins every step to one block, so the walk cannot mix two states of the chain.
export async function findRegistry(pub, NET, name, blockNumber) {
  let registry = NET.rootRegistry
  for (const label of name.split('.').reverse()) {
    registry = await pub.readContract({ address: registry, abi: regAbi, functionName: 'getSubregistry', args: [label], blockNumber })
    if (registry === ZERO) return ZERO
  }
  return registry
}

// How long a name must have existed before it is payable. A change of payout address is a revoke plus
// a new name, so this is also the waiting period on address changes. brand.json can set minAgeSeconds.
export const DEFAULT_MIN_AGE_SECONDS = 3600

// Reading transport: RPC_URL if set (a local fork, or your own endpoint), else the read endpoints in order.
// Public endpoints drop requests, and one that has not yet seen the pinned block answers "header not found".
// viem retries only some of those errors and the fallback gives up after one pass over the endpoints, so every
// read gets READ_ROUNDS passes over all endpoints, with a growing pause between them. A contract revert is an
// answer from the chain, not a dropped request, so it is never retried. A read that fails every round still
// throws: the check refuses and the sentinel alerts.
export const READ_ROUNDS = 4, READ_PAUSE_MS = 1500
export const isChainAnswer = err => !!err?.walk?.(e => e?.code === 3 || ExecutionRevertedError.nodeMessage.test(e?.message || '') ||
  ExecutionRevertedError.nodeMessage.test(e?.details || ''))
export const withRetryRounds = (inner, rounds = READ_ROUNDS, pause = READ_PAUSE_MS) => opts => {
  const t = inner(opts)
  return custom({ async request(args) {
    for (let round = 1; ; round++) {
      try { return await t.request(args) }
      catch (err) {
        if (round >= rounds || isChainAnswer(err)) throw err
        await new Promise(r => setTimeout(r, pause * round))
      }
    }
  } }, { key: 'rounds', name: 'Read with retry rounds', retryCount: 0 })(opts)
}
export const readTransport = NET => withRetryRounds(process.env.RPC_URL || !NET.readRpcs ? http(NET.rpc) : fallback(NET.readRpcs.map(u => http(u))))

// ENSIP-10: resolve(name, data) answers a resolver query (here addr) for a DNS-encoded name. The dealer resolver
// on Sepolia answers only this way (supportsInterface 0x9061b923 is true; a direct addr(bytes32) reverts).
export const EXTENDED_RESOLVER = '0x9061b923'
export const resolverAbi = parseAbi([
  'function resolve(bytes name, bytes data) view returns (bytes)',
  'function addr(bytes32 node) view returns (address)',
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
])

export const rolesAbi = parseAbi(['function roles(uint256 anyId, address account) view returns (uint256)'])

// A label the check will consider: lower-case letters, digits and hyphens only. This rules out look-alikes
// such as "LANTERN" or "x.lantern", which are different names that read the same to a person.
export const LABEL_OK = /^[a-z0-9-]+$/

// All LabelRegistered events of a registry up to block `tip`, read in chunks so no endpoint's range limit is hit.
export async function registrationLogs(pub, registry, fromBlock, tip) {
  if (tip === undefined) tip = await pub.getBlockNumber()
  const logs = []
  for (let from = BigInt(fromBlock); from <= tip; from += 30000n) {
    const to = from + 29999n > tip ? tip : from + 29999n
    logs.push(...await pub.getContractEvents({ address: registry, abi: regAbi, eventName: 'LabelRegistered', fromBlock: from, toBlock: to }))
  }
  return logs
}

// The lists a buyer has pinned, each with its registry: the brand's top registry and every list under it.
export const pinsOf = b => ({ [b.brand]: b.registry, ...(b.lists || {}) })
