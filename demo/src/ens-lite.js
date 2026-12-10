// A small, dependency-free ENSv2 reader for the demo page (about 3 KB), so the page loads fast on
// a slow connection. It does the same check as ens/check.mjs, straight from the visitor's browser:
// nothing here is a stored answer. Function selectors are derived from their signatures at runtime.
const M = (1n << 64n) - 1n
const rol = (x, n) => n ? ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M : x

function keccak(bytes) {
  const rate = 136, s = new Array(25).fill(0n)
  const p = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate)
  p.set(bytes); p[bytes.length] ^= 0x01; p[p.length - 1] ^= 0x80
  for (let o = 0; o < p.length; o += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let w = 0n
      for (let b = 7; b >= 0; b--) w = (w << 8n) | BigInt(p[o + i * 8 + b])
      s[i] ^= w
    }
    let R = 1
    for (let round = 0; round < 24; round++) {
      const C = [0, 1, 2, 3, 4].map(x => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20])
      for (let x = 0; x < 5; x++) {
        const D = C[(x + 4) % 5] ^ rol(C[(x + 1) % 5], 1)
        for (let y = 0; y < 25; y += 5) s[x + y] ^= D
      }
      let x = 1, y = 0, cur = s[1]
      for (let t = 0; t < 24; t++) {
        [x, y] = [y, (2 * x + 3 * y) % 5]
        const i = x + 5 * y, tmp = s[i]
        s[i] = rol(cur, ((t + 1) * (t + 2) / 2) % 64); cur = tmp
      }
      for (let y5 = 0; y5 < 25; y5 += 5) {
        const r = s.slice(y5, y5 + 5)
        for (let i = 0; i < 5; i++) s[y5 + i] = r[i] ^ (~r[(i + 1) % 5] & M & r[(i + 2) % 5])
      }
      for (let j = 0; j < 7; j++) {
        R = ((R << 1) ^ ((R >> 7) * 0x71)) & 0xff
        if (R & 2) s[0] ^= 1n << ((1n << BigInt(j)) - 1n)
      }
    }
  }
  const out = new Uint8Array(32)
  for (let i = 0; i < 4; i++) for (let b = 0; b < 8; b++) out[i * 8 + b] = Number((s[i] >> BigInt(8 * b)) & 0xffn)
  return out
}

const enc = new TextEncoder()
const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
const unhex = h => Uint8Array.from((h.replace(/^0x/, '').match(/../g) || []).map(x => parseInt(x, 16)))
const k = str => hex(keccak(enc.encode(str)))
const sel = sig => k(sig).slice(0, 8)
const word = n => BigInt(n).toString(16).padStart(64, '0')
const pad = h => h + '0'.repeat((64 - (h.length % 64)) % 64)
const bytesArg = h => word(h.length / 2) + pad(h)

function namehash(name) {
  let node = new Uint8Array(32)
  for (const label of name.split('.').reverse()) {
    const both = new Uint8Array(64); both.set(node); both.set(keccak(enc.encode(label)), 32)
    node = keccak(both)
  }
  return hex(node)
}
function dnsName(name) {
  let out = ''
  for (const l of name.split('.')) { const b = enc.encode(l); out += b.length.toString(16).padStart(2, '0') + hex(b) }
  return out + '00'
}

// The buyer's pinned settings, copied from ens/brand.json when the page is built (demo/build.py):
// which lists this page trusts and at which registry, the waiting period, and where event history starts.
const BRAND = /*BRAND_JSON*/{ pins: {}, minAgeSeconds: 3600, fromBlock: 0 }
const NET = {
  // The first two endpoints keep full event history (tested 4 Dec 2026). publicnode drops history older
  // than about 20,000 blocks, so it is last.
  rpcs: ['https://sepolia.gateway.tenderly.co', 'https://eth-sepolia.api.onfinality.io/public', 'https://ethereum-sepolia-rpc.publicnode.com'],
  root: '0xb458d6a3a77919449d03e7a6903c26827c1ec43f',            // ENSv2 RootRegistry, Sepolia
  explorer: 'https://sepolia.etherscan.io',
}
const LABEL_OK = /^[a-z0-9-]+$/                                   // plain lower-case labels only: no look-alikes

async function rpc(method, params) {
  let last
  for (let round = 0; round < 2; round++) {
    for (const url of NET.rpcs) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
        const j = await r.json()
        if (j.error) throw new Error(j.error.message)
        return j.result
      } catch (e) { last = e }
    }
    await new Promise(r => setTimeout(r, 800))   // every endpoint failed: wait once, then try them all again
  }
  throw last
}
let AT = 'latest'   // the block every read of one check is taken at, set at the start of each check
const call = (to, data) => rpc('eth_call', [{ to, data: '0x' + data }, AT])
const asAddr = w => '0x' + w.slice(-40)

async function subregistry(registry, label) {
  const r = await call(registry, sel('getSubregistry(string)') + word(32) + bytesArg(hex(enc.encode(label))))
  return asAddr(r)
}

async function registeredLabels(registry) {
  const tip = parseInt(AT, 16)
  const topic = '0x' + k('LabelRegistered(uint256,bytes32,string,address,uint64,address)')
  const seen = new Map()                                          // label -> its most recent registration
  for (let from = BRAND.fromBlock; from <= tip; from += 30000) {
    const logs = await rpc('eth_getLogs', [{ address: registry, topics: [topic],
      fromBlock: '0x' + from.toString(16), toBlock: '0x' + Math.min(from + 29999, tip).toString(16) }])
    for (const l of logs) {
      const d = l.data.slice(2), off = parseInt(d.slice(0, 64), 16) * 2
      const len = parseInt(d.slice(off, off + 64), 16) * 2
      seen.set(new TextDecoder().decode(unhex(d.slice(off + 64, off + 64 + len))), { labelHash: l.topics[2], tokenId: l.topics[1].slice(2),
        tx: l.transactionHash, issuedTo: asAddr(d.slice(64, 128)), block: l.blockNumber })
    }
  }
  return seen
}

// Resolve a name through the resolver its own (pinned) registry names for it, as ens/check.mjs does, not through
// the ENS Universal Resolver. No resolver, a revert, an off-chain answer or anything but one address: throws.
async function resolveAddr(registry, member, name) {
  const resolver = asAddr(await call(registry, sel('getResolver(string)') + word(32) + bytesArg(hex(enc.encode(member)))))
  if (!BigInt(resolver)) throw new Error('no resolver')
  const inner = sel('addr(bytes32)') + namehash(name)
  let extended = false
  try { extended = BigInt(await call(resolver, sel('supportsInterface(bytes4)') + '9061b923' + '0'.repeat(56))) === 1n } catch {}
  if (!extended) {                                                // an older resolver that answers addr(node) directly
    const w = (await call(resolver, inner)).slice(2)
    if (!/^0{24}[0-9a-f]{40}$/i.test(w)) throw new Error('not one address')
    return BigInt('0x' + w) ? asAddr(w) : null
  }
  const data = sel('resolve(bytes,bytes)') + word(64) + word(64 + 32 + pad(dnsName(name)).length / 2)
    + bytesArg(dnsName(name)) + bytesArg(inner)
  const r = (await call(resolver, data)).slice(2)
  const off = parseInt(r.slice(0, 64), 16) * 2, len = parseInt(r.slice(off, off + 64), 16) * 2
  const res = r.slice(off + 64, off + 64 + len)
  if (len !== 64 || !/^0{24}[0-9a-f]{40}$/i.test(res)) throw new Error('not one address')   // exactly one address word
  return BigInt('0x' + res) ? asAddr(res) : null
}

// Read a list from ENS: its registry (walked from the root), every name issued in it, and for each live
// name what the check needs. Kept for 10 seconds so pressing several buttons costs no extra lookups.
const cache = new Map()
async function dealerList(list, onStep) {
  const hit = cache.get(list)
  if (hit && Date.now() - hit.at < 10000) return hit
  onStep(`Finding ${list} in the ENS root`)
  const head = await rpc('eth_getBlockByNumber', ['latest', false])
  AT = head.number                             // pin: one check, one block
  let registry = NET.root                      // walk down from the root: eth, then the issuer, then the list
  for (const label of list.split('.').reverse()) {
    registry = await subregistry(registry, label)
    if (!BigInt(registry)) return { registry: null, dealers: [] }
  }
  const pin = Object.hasOwn(BRAND.pins, list) ? BRAND.pins[list] : null
  if (pin && pin.toLowerCase() !== registry.toLowerCase()) return { registry, mismatch: pin, dealers: [] }
  onStep('Reading the names issued on this list')
  const labels = await registeredLabels(registry)
  const blockTime = async tag => BigInt((await rpc('eth_getBlockByNumber', [tag, false])).timestamp)
  const now = BigInt(head.timestamp), dealers = []            // the chain's clock, not this device's
  for (const [member, info] of labels) {
    const name = `${member}.${list}`
    if (Object.hasOwn(BRAND.pins, name)) continue                              // another pinned list, not a payee (even while halted)
    if (!LABEL_OK.test(member)) { dealers.push({ name, live: false, status: 'ignored, not a plain lower-case label', tx: info.tx, issuedTo: info.issuedTo }); continue }
    onStep(`Checking ${name}`)
    if (BigInt(await subregistry(registry, member))) continue   // a member with its own registry is another list
    const st = (await call(registry, sel('getState(uint256)') + info.labelHash.slice(2))).slice(2)
    const status = parseInt(st.slice(0, 64), 16), expiry = BigInt('0x' + st.slice(64, 128))
    const live = status === 2 && expiry > now
    const d = { name, live, status: ['revoked', 'reserved', 'live'][status], expiry: Number(expiry), addr: null, tx: info.tx, issuedTo: info.issuedTo }
    dealers.push(d)
    if (!live) continue
    d.owner = asAddr(st.slice(128, 192))                         // who the registry says holds the name
    try { d.addr = await resolveAddr(registry, member, name) } catch { d.addr = null; d.noResolve = true }   // one bad resolver cannot break the list
    d.age = Number(now - await blockTime(info.block))
    d.asIssued = d.owner.toLowerCase() === info.issuedTo.toLowerCase() && st.slice(192, 256) === info.tokenId
    d.roles = BigInt(await call(registry, sel('roles(uint256,address)') + info.labelHash.slice(2) + word(d.owner)))
  }
  const out = { registry, dealers, at: Date.now() }
  cache.set(list, out)
  return out
}

// The check: the same rules, in the same order, as ens/check.mjs. Any failure means "not listed".
// One deliberate difference: check.mjs refuses a list it has not pinned. This page lets you look at any
// list and marks an unpinned one, because it is a demo for exploring.
async function check(list, target, onStep = () => {}) {
  const out = { brand: list, address: target, listed: false, name: null, dealers: [], unpinned: !Object.hasOwn(BRAND.pins, list) }
  if (!/^0x[0-9a-fA-F]{40}$/.test(target)) return { ...out, reason: 'That is not an address.' }
  if (list === BRAND.top && BRAND.defaultList) return { ...out, reason: `${list} holds the brand's lists, not payees. Check a list, for example ${BRAND.defaultList}.` }
  const l = await dealerList(list, onStep)
  if (!l.registry) return { ...out, reason: `${list} has no list in ENS (halted, expired or never set up).` }
  if (l.mismatch) return { ...out, registry: l.registry, reason: `ENS now points ${list} at a different registry than the one this page pinned.` }
  out.registry = l.registry; out.dealers = l.dealers
  const t = target.toLowerCase()
  let refusal = null
  for (const d of l.dealers.filter(d => d.live)) {
    const resolvesHere = !!d.addr && d.addr.toLowerCase() === t, ownsIt = d.owner.toLowerCase() === t
    if (!resolvesHere && !ownsIt) continue
    if (d.noResolve) refusal = `${d.name} does not resolve on chain.`
    else if (!d.addr) refusal = `${d.name} has no address record on its resolver.`
    else if (resolvesHere !== ownsIt) refusal = `The record of ${d.name} was changed after the name was issued.`
    else if (!d.asIssued) refusal = `${d.name} is not as it was issued: its owner or token changed.`
    else if (d.roles !== 0n) refusal = `${d.name} carries roles for its holder, so the holder could repoint it. Dealer names are issued with none.`
    else if (d.age < BRAND.minAgeSeconds) refusal = `${d.name} was issued ${Math.floor(d.age / 60)} minutes ago. A name is payable ${BRAND.minAgeSeconds / 60} minutes after it is issued.`
    else return { ...out, listed: true, name: d.name }
  }
  if (refusal) return { ...out, reason: refusal }
  const was = l.dealers.find(d => !d.live && d.status === 'revoked' && d.issuedTo.toLowerCase() === t)
  return { ...out, reason: was
    ? `This address was issued ${was.name}, but the brand has revoked that name.`
    : `No live name under ${list} points to this address.` }
}
