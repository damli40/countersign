// Load demo/src/ens-lite.js unchanged except: its RPC list is replaced by the fork URL. Exports its check().
import { readFileSync, writeFileSync } from 'node:fs'
const src = readFileSync(new URL('../../demo/src/ens-lite.js', import.meta.url), 'utf8')
const rpcLine = /rpcs: \[[^\]]*\]/
if (!rpcLine.test(src)) throw new Error('rpcs line not found')
const out = src.replace(rpcLine, `rpcs: [${JSON.stringify(process.env.RPC_URL)}]`) + '\nexport { check, cache }\n'
const f = new URL('./_ens-lite-fork.mjs', import.meta.url)
writeFileSync(f, out)
export const { check: liteCheck, cache: liteCache } = await import(f.href)
