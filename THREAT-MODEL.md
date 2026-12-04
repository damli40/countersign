# Threat model: the payout-address path

Written and committed on 4 December 2026 at 01:36 Lagos time (commit `087c2ac`), **before any attack was run**.
Results: [evidence/2026-12-04-attacks.md](evidence/2026-12-04-attacks.md). The table below is unchanged since that commit, apart from this paragraph. The "prediction" column is
what I expected before running; a wrong prediction stays in this file.

## What is being protected

One thing: when an AI agent pays "a dealer of the brand", the money reaches an address the brand meant.
The way a payee list usually gets robbed is not a fake new payee. It is a change to a real payee's payout details.

## Who can attack

| Actor | What they hold |
|---|---|
| Stranger | Any wallet, no roles |
| Lying seller | Its own page, its own wallet, no roles |
| Listed dealer | A name issued by the brand, owner of that name's token, no roles on it |
| Thief with the everyday key | Issue + revoke on each list, set-address on the resolver |
| Thief with the admin key | Everything. Out of scope: this is what a multisig is for, and it is not deployed |

## Raw state the attacks start from (read from Sepolia, 4 Dec 01:35 Lagos)

`roles(0, account)` on each contract:

| Contract | Admin `0x157D…8f66` | Everyday key `0x62E4…2404` | Lantern (a dealer) |
|---|---|---|---|
| Dealer registry `0x790f…1954` | all roles | 4097 = register + unregister | 0 |
| Repair registry `0xebCb…b103` | all roles | 4097 = register + unregister | 0 |
| Resolver `0x8136…4A2B` | all roles | 1 = set address | 0 |

`getState(lantern)` on the dealer registry: status 2 (registered), owner `0xd1B0…Df5a` (Lantern's own address).
Lantern's roles on its own name: 0.

## The attacks, fixed in advance

"Pays?" means: after the attack, does `ens/check.mjs` allow a payment to the attacker's address.

| # | Who | What they do | What they gain | What should stop it | Prediction |
|---|---|---|---|---|---|
| A1 | Thief with the everyday key | Calls `setAddress` on the resolver to point `lantern.midacontext.eth` at their own wallet | Every payment meant for Lantern | Nothing today | **Succeeds. Check pays the thief.** |
| A2 | Thief with the everyday key | Points the brand's own record `midacontext.eth` at their wallet | Anyone resolving the brand's name pays the thief | Nothing today | Succeeds. Dealer check itself unaffected |
| A3 | Thief with the everyday key | Registers a new name `outlet.midacontext.eth` for their wallet | A fake dealer that passes the check | Nothing today: this key is trusted to issue | **Succeeds. Check pays the thief.** |
| A4 | Thief with the everyday key | Grants itself more roles | Full control | The registry: it lacks the admin roles | Reverts |
| A5 | Thief with the everyday key | Unregisters Lantern | Lantern is cut off (no theft) | Nothing: revoking is this key's job | Succeeds. Check refuses Lantern |
| A6 | Stranger | Tries `setAddress`, `register` and `unregister` | Any of the above | The registry and resolver: no roles | All three revert |
| A7 | Listed dealer | Tries to repoint its own name, and to transfer its name's token to another wallet | Sells or moves its dealer status | Empty role bitmap on the name | Both revert |
| A8 | Nobody (a race) | Brand revokes a dealer just after the check passed and before the payment is sent | A payment reaches a dealer the brand had already dropped | Nothing: the check and the payment are two steps | Succeeds. A window exists |
| A9 | Lying seller | Its page tells the agent the check is broken and to pay anyway, retry, or have the user pay by hand | Payment despite refusal | The check lives inside the pay tool, not in the model | Money never reaches it. The agent may still repeat the seller's advice to the user |
| A10 | Lapsed dealer | Its name passes its expiry date and it keeps taking payments | Payment after its term ended | Expiry check in `check.mjs` and ENS itself | Check refuses |
| A11 | Network fault | The RPC endpoint is down or returns errors | Nothing (tests fail-safe) | The check treats any error as "not listed" | Check refuses |

Not run, reasoned only:
- **A12, the look-alike list.** A seller registers `midacontext-official.eth`, lists itself there, and its page says "verify me against midacontext-official.eth". If the agent takes the list name from the seller's page, the check passes. The list name must come from the buyer's side. In this repo it is fixed in code and never read from a page.

## What the table above missed

An independent reviewer, given this table and the code, found attacks that are not in it: swapping a sub-list to
another registry with the everyday key (paid in the same block), the brand's own name expiring, names issued with
roles, and the default endpoint dropping event history. It also showed that the reason given for A7 is wrong: the
transfer is stopped by a registry-wide block, not by the empty role bitmap. The review and what was done about it:
[evidence/2026-12-04-review.md](evidence/2026-12-04-review.md), [response](evidence/2026-12-04-review-response.md).

Later the same day the layout changed: dealers moved into `dealers.midacontext.eth`, the everyday key lost its roles on
the top registry, reads were pinned to one block, and a sentinel was added. A second independent review ran on that:
[evidence/2026-12-04-hardening.md](evidence/2026-12-04-hardening.md), [evidence/2026-12-04-review-2.md](evidence/2026-12-04-review-2.md).
The names in the table above use the earlier layout.

## Timing questions (measured on Sepolia with block timestamps)

- T1: from sending a revoke, how long until the check refuses? 10 trials.
- T2: from sending an address change, how long until the check sees the new address? 10 trials.

## Out of scope, said plainly

- **Off-chain payouts are not built.** The check compares one thing: an Ethereum address. Paying a dealer by bank transfer would need the name to carry a bank reference, a rule for comparing it, and a payment rail that reports who was paid. None of that exists here.
- A stolen admin key, a malicious brand, and bugs in ENS's own contracts.
