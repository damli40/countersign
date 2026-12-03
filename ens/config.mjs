// Protocol addresses come from the ENS deployments table (docs.ens.domains/learn/deployments,
// read 3 Dec 2026) and were checked on-chain the same day. Brand settings live in brand.json,
// written by setup.mjs, so the check has no hard-coded brand, registry or dealer.
import { readFileSync, existsSync } from 'node:fs'
import { sepolia, mainnet } from 'viem/chains'

export const NETWORKS = {
  sepolia: {
    chain: sepolia,
    rpc: process.env.RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com',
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
