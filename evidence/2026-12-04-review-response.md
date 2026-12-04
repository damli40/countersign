# Response to the independent review

The review is [2026-12-04-review.md](2026-12-04-review.md). It is published as the reviewer wrote it; nothing in it was
edited. The reviewer was a fresh agent given the code and the attack table, not the results, and told to break the
system. Its scripts and raw output are in `security/review-scratch/`. This file says what was done about each finding.

| Finding | What it showed | Status | What was done |
|---|---|---|---|
| **H1** | With the everyday key, a thief swapped the `repair` list to its own pre-aged registry and was paid in the same block | **Fixed** | The check accepts only lists pinned in `brand.json`, and the registry ENS returns must equal the pin. The reviewer's own script now gets `registry mismatch` for the thief. Open part: the swap still refuses the real partner (no theft, lost sales) |
| **H2** | `midacontext.eth` expired 31 Dec 2026; after the grace period a stranger could buy it and be listed on sub-lists and on the demo page | **Reduced** | Renewed to 17 Jan 2027 ([tx](https://sepolia.etherscan.io/tx/0x4578fdabceaa5bc19c9feb40e1feec2a9933392b66d32fa90017d89c3137c500)). The registry pin now covers sub-lists and the page, so a stranger's registry is refused. `setup.mjs status` prints the days left, and `renew` extends it. Nothing renews it automatically |
| **M1** | The everyday key can undo the admin's halt of a sub-list, and halt one itself | **Fixed** (later the same day) | Dealers moved into their own list and the everyday key's roles were removed from the top registry. Its attempts to unregister or re-register a list name now revert, on a fork and on Sepolia. See [2026-12-04-hardening.md](2026-12-04-hardening.md) |
| **M2** | The everyday key can issue names that carry roles; the holder kept set-resolver after the key was stripped | **Fixed in the check** | The check refuses a name whose holder has any role on it, and a name whose owner or token differs from its registration event. The reviewer's "sleeper" script is now refused. The key can still create such names; they are not payable |
| **M3** | The default endpoint drops event history after about 20,000 blocks, so every check would fail within days | **Fixed** | Measured again: publicnode refuses logs 20,000 blocks back. The check and the page now read from two endpoints that keep history (Tenderly, OnFinality) before publicnode, and read logs in chunks. Still free public endpoints; `RPC_URL` sets your own |
| **M4** | The demo page and `check.mjs` gave different answers | **Fixed, and tested** | The page now applies the same rules in the same order, takes its pins and waiting period from `brand.json` at build time, and keeps its list for 10 seconds, not 30. `security/parity.mjs` runs both through 22 states on a fork, including the attacks above: 22 same, 0 different. One deliberate difference remains: `check.mjs` refuses an unpinned list; the page shows it with a warning |
| **L1** | A halted sub-list's label was read as a payee of its parent | **Fixed** | Pinned list names are skipped as payees, halted or not |
| **L2** | Reads are not pinned to one block | **Fixed** (later the same day) | Every read in one check is taken at one block number, in the check and the page. An endpoint that lacks the block fails over, then the check retries once, then refuses |
| **L3** | Look-alike labels `x.lantern` and `LANTERN` were reported as listed | **Fixed** | Only labels of lower-case letters, digits and hyphens are considered, in the check and the page |
| **L4** | Any list name was accepted | **Fixed in the check** | Unpinned lists are refused |
| **L5** | An off-chain resolver could make the check fetch a URL or hang | **Fixed** | The check never follows off-chain lookups, and a check that does not answer in 60 seconds is a refusal |

## Claims the review showed were wrong, and their corrections

- "The everyday key cannot grant roles, change the resolver or touch other lists" (a comment in `setup.mjs`). Wrong on all three for names it issues. The comment now says what the key can do.
- "Only the admin can halt." True for the brand's own list. Not for sub-lists.
- "A change of payout address is a revoke plus a new name." The owner-binding rule enforces this for names in a pinned registry. Before the pin, a sub-list could be swapped whole.
- "The check confirms the registry against ENS." It did so only for the brand's list. Now for every list.
- "The fix is identically in the demo page." It was not. It is now, and a test backs it.
- A7 said the dealer cannot transfer its name because the name has an empty role bitmap. The chain's actual reason is error `0x54838f98`, a registry-wide block on transfers in the deployed registry. The reviewer did not find how that block is lifted. The check no longer relies on either: it refuses a name whose owner or token changed since it was issued.
- The brand name's own expiry was mentioned nowhere. It is now in the README limits.

## Not done

- The first reviewer did not re-review the fixes; a second, fresh reviewer did. The same attack scripts were re-run by the author, which is weaker than a second independent pass.
- M1 and L2 were open when this was first written. Both are now fixed, and a second independent review ran on the result: [2026-12-04-review-2.md](2026-12-04-review-2.md).
