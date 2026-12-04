// Review 2 helpers. Fork only.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createWalletClient, http, encodeDeployData } from 'viem'
import { pub, rpc, NET, b } from '../review-scratch/lib.mjs'
export * from '../review-scratch/lib.mjs'

const ROOT = new URL('../../', import.meta.url).pathname
// The demo page's check, built exactly like security/parity.mjs builds it (pins from brand.json, endpoints -> fork).
export async function pageCheck({ cache = false } = {}) {
  const settings = { pins: { [b.brand]: b.registry, ...(b.lists || {}) }, minAgeSeconds: b.minAgeSeconds ?? 3600, fromBlock: b.fromBlock }
  let lite = readFileSync(join(ROOT, 'demo/src/ens-lite.js'), 'utf8')
    .replace('/*BRAND_JSON*/{ pins: {}, minAgeSeconds: 3600, fromBlock: 0 }', JSON.stringify(settings))
    .replace(/rpcs: \[[^\]]*\]/, `rpcs: ['${process.env.RPC_URL}']`)
  if (!cache) lite = lite.replace('if (hit && Date.now() - hit.at < 10000) return hit', '')
  const dir = mkdtempSync(join(tmpdir(), 'r2lite-')); writeFileSync(join(dir, 'lite.mjs'), lite + '\nexport { check, dealerList }\n')
  return import(join(dir, 'lite.mjs'))
}
// Run the real CLIs (fresh process, like a buyer or the workflow would).
export function cli(args) {
  try { return { code: 0, out: execFileSync('node', args, { cwd: ROOT, env: process.env, encoding: 'utf8', timeout: 240000 }) } }
  catch (e) { return { code: e.status, out: (e.stdout || '') + (e.stderr || '') } }
}
export const checkCli = (addr, list) => { const r = cli(['ens/check.mjs', addr, ...(list ? [list] : [])]); let j; try { j = JSON.parse(r.out) } catch { j = { raw: r.out } }
  return { code: r.code, listed: j.listed, name: j.name, reason: j.reason } }
export const sentinelCli = () => cli(['security/sentinel.mjs'])
// Deploy a compiled test contract from review2-scratch/sol (fork only), from an arbitrary stranger address.
export async function deploy(name, args = [], from = '0x000000000000000000000000000000000000bEEF') {
  const art = JSON.parse(readFileSync(join(ROOT, `security/review2-scratch/sol/out/Poison.sol/${name}.json`), 'utf8'))
  await rpc('anvil_impersonateAccount', [from]); await rpc('anvil_setBalance', [from, '0x56BC75E2D63100000'])
  const w = createWalletClient({ account: from, chain: NET.chain, transport: http(process.env.RPC_URL) })
  const hash = await w.deployContract({ abi: art.abi, bytecode: art.bytecode.object, args })
  const r = await pub.waitForTransactionReceipt({ hash })
  console.log(`  [deployed] ${name} at ${r.contractAddress} by stranger ${from}`)
  return r.contractAddress
}
export const show = (label, x) => console.log(`  ${label}: ${typeof x === 'string' ? x : JSON.stringify(x)}`)
