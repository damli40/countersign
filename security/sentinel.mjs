// The sentinel: one fixed job. It reads every pinned list from ENS and compares it with the names the brand
// has approved in ens/expected-names.json. Anything else is an alert. It holds no key and changes nothing.
//
//   node security/sentinel.mjs            exit 0 = all as approved, 1 = alerts, 2 = could not read the chain
//                                         (the workflow treats 2 as an alert too: silence must mean "all clear")
//
// Why it exists: a stolen everyday key can issue a name. The check refuses a new name for the waiting period
// (one hour here), and this is what uses that hour: it tells the brand, who can revoke the name or halt the list.
// Approving a name is a commit to expected-names.json, which the everyday key cannot make.
// It runs every 10 minutes from .github/workflows/sentinel.yml and opens a GitHub issue on an alert.
import { readFileSync } from 'node:fs'
import { keccak256, toHex, getAddress } from 'viem'
import { NETWORKS, loadBrand, regAbi, pinsOf, DEFAULT_MIN_AGE_SECONDS } from '../ens/config.mjs'
import { client, readList } from '../ens/check.mjs'

const b = loadBrand(), NET = NETWORKS[b.network]
const expected = JSON.parse(readFileSync(new URL('../ens/expected-names.json', import.meta.url), 'utf8'))
const minAge = b.minAgeSeconds ?? DEFAULT_MIN_AGE_SECONDS
const alerts = [], ok = []
const same = (x, y) => { try { return !!x && !!y && getAddress(x) === getAddress(y) } catch { return false } }
const SOON = 14 * 86400

async function main() {
  const pub = client(b), head = await pub.getBlock()

  // 1. The brand's own name. If it lapses, every check refuses everyone.
  const own = await pub.readContract({ address: NET.ethRegistry, abi: regAbi, functionName: 'getState',
    args: [BigInt(keccak256(toHex(b.brand.split('.')[0])))], blockNumber: head.number })
  const days = Math.floor((Number(own.expiry) - Number(head.timestamp)) / 86400)
  if (days < 14) alerts.push(`${b.brand} expires in ${days} days. Renew it: node ens/setup.mjs renew 30`)
  else ok.push(`${b.brand} expires in ${days} days`)

  // 2. The top registry may hold list names only.
  const top = await readList(pub, b, b.brand, head)
  if (top.problem) alerts.push(top.problem)
  for (const e of top.entries) {
    if (e.kind === 'list') { if (e.expiry - Number(head.timestamp) < SOON) alerts.push(`the list name ${e.name} expires in ${Math.floor((e.expiry - Number(head.timestamp)) / 86400)} days`); continue }
    if (e.odd) alerts.push(`odd name in the top registry: ${e.name}`)
    else if (e.live) alerts.push(`${e.name} is live in the top registry, which should hold only list names` + (e.owner ? ` (issued to ${e.owner})` : ''))
  }

  // 3. Each list: found at its pinned registry, and holding exactly the approved names.
  for (const list of Object.keys(pinsOf(b)).filter(l => l !== b.brand)) {
    // Approved names are looked up with Object.hasOwn, so a name such as "constructor" cannot match a built-in.
    const want = Object.hasOwn(expected, list) ? expected[list] : {}
    let l
    try { l = await readList(pub, b, list, head) }
    catch (err) { alerts.push(`COULD NOT READ ${list}: ${String(err.shortMessage || err.message).split('\n')[0].slice(0, 160)}. Treat as an alert until it reads cleanly`); continue }
    if (l.problem) { alerts.push(l.problem); continue }
    const live = new Set()
    for (const e of l.entries) {
      if (e.odd) { alerts.push(`odd name issued in ${list}: ${JSON.stringify(e.name)}`); continue }
      if (!e.live) continue
      live.add(e.member)
      if (e.kind) { alerts.push(`${e.name} carries its own registry: someone created a list inside ${list}`); continue }
      const left = minAge - e.age_seconds
      const when = left > 0 ? `payable in ${Math.ceil(left / 60)} minutes` : 'PAYABLE NOW'
      const approved = Object.hasOwn(want, e.member)
      if (!approved) alerts.push(`UNAPPROVED NAME ${e.name}, issued to ${e.owner}, ${when}. Revoke: node ens/setup.mjs revoke ${e.member} --list ${list}. If the everyday key is stolen, revoking one name is not enough: node ens/setup.mjs halt --list ${list}, then node ens/setup.mjs drop-ops --list ${list}   (tx ${e.tx})`)
      else if (!same(want[e.member], e.owner)) alerts.push(`${e.name} is approved for ${want[e.member]} but was issued to ${e.owner}, ${when}`)
      else if (left > 0) alerts.push(`${e.name} was issued or re-issued ${Math.floor(e.age_seconds / 60)} minutes ago and is refused until the waiting period ends (${when}). Expected once after a new approval; if it repeats, someone is re-issuing it`)
      else if (e.problem) alerts.push(`${e.name}: ${e.problem}`)
      else if (e.expiry - Number(head.timestamp) < SOON) alerts.push(`${e.name} expires in ${Math.floor((e.expiry - Number(head.timestamp)) / 86400)} days`)
      else ok.push(`${e.name} -> ${e.owner}${left > 0 ? `, ${when}` : ''}`)
    }
    for (const m of Object.keys(want)) if (!live.has(m)) alerts.push(`${m}.${list} is approved but not live (revoked or expired)`)
    ok.push(`${list} is at its pinned registry ${l.registry}`)
  }

  console.log(`Countersign sentinel, ${b.network} block ${head.number}, ${new Date(Number(head.timestamp) * 1000).toISOString()}`)
  for (const a of alerts) console.log('ALERT  ' + a)
  for (const o of ok) console.log('ok     ' + o)
  console.log(alerts.length ? `${alerts.length} alert(s)` : 'all as approved')
  process.exit(alerts.length ? 1 : 0)
}
main().catch(e => { console.log('sentinel could not read the chain: ' + String(e.shortMessage || e.message).slice(0, 200)); process.exit(2) })
