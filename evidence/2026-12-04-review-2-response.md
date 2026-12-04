# Response to the second independent review

The review is [2026-12-04-review-2.md](2026-12-04-review-2.md), published as the reviewer wrote it. It was a fresh agent
that had not seen the first review's fixes being made. Its scripts and raw output are in `security/review2-scratch/`.

Its short version: the payment check held against everything the everyday key tried. The sentinel did not.

| Finding | What it showed | Status | What was done |
|---|---|---|---|
| **H1** | A fake dealer named `constructor` crashed the sentinel, so no alert was raised and the thief was payable an hour later | **Fixed** | Approved names are looked up with `Object.hasOwn`. The reviewer's script now gets an alert at once and again after the hour |
| **H2** | One name with a broken or off-chain resolver crashed the sentinel and made every check on that list fail | **Fixed** | A resolver error now makes that one name unpayable and nothing else. The sentinel reads each list in its own guard, and "could not read" is an alert. The reviewer's script: alert raised, Fixwell still paid |
| **H3** | The sentinel was not running: its files were not pushed | **Fixed** | Pushed. The workflow runs on GitHub's schedule |
| **M1** | Anyone could open an issue titled "Sentinel alert" and silence the workflow | **Fixed** | Only issues opened by the workflow count, and each distinct alert text gets its own issue |
| **M2** | `lantern.midacontext.eth` was still live in the top registry and payable on list `midacontext.eth`. The hardening note said it had been revoked | **Fixed** | It is revoked now ([tx](https://sepolia.etherscan.io/tx/0x8bbffbd59fedd46585cd910579d7282d2d95e6a81e4ccf51700224e1ab72fb32)). The top registry is no longer accepted as a list of payees, in the check and the page. The note was wrong when written: the revoke was waiting for the page switch |
| **M3** | No command removed a stolen everyday key's rights inside a list; the alert only suggested revoking one name | **Fixed** | `node ens/setup.mjs drop-ops --list <list>`, and the alert now says to halt the list and drop the key |
| **L1** | The key can revoke and re-issue a real dealer forever, keeping it in the waiting period, while the sentinel said "all as approved" | **Flagged, not prevented** | The sentinel now alerts on any approved name that is inside its waiting period. Stopping it needs the key dropped |
| **L2** | Page and check disagreed on a reverting resolver and on a resolver returning two words | **Fixed** | The page handles a resolver error per name and accepts exactly one 32-byte word. `parity.mjs` still tests the page with its 10-second cache removed, so the cache itself is not covered |
| **L3** | Two page checks running at once would read two blocks | **Accepted** | The page disables its buttons during a check, so only a script could start two. `check.mjs` is fully pinned |
| **L4** | If `midacontext.eth` lapses, a stranger can take it and undo an admin halt | **Open** | The sentinel warns 14 days before the brand name, a list name or an approved name expires. Nothing renews automatically |
| **L5** | Only one of the free endpoints will still serve the event history in about three days | **Open** | Stated in the README. `RPC_URL` sets your own endpoint |
| **L6** | "Every 10 minutes plus a one-hour wait" is not a guarantee | **Open** | True. GitHub can start scheduled runs late or skip them. Stated in the README |

## What is still true after two reviews

- A stolen everyday key can issue a fake dealer that is payable after one hour unless a person acts on the alert.
- A stolen everyday key can block real dealers.
- The admin key is one test key, not a multisig.
- The fixes to the second review were re-run against the reviewer's own scripts by the author. No third reviewer checked them.
