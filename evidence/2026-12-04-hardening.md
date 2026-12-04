# Closing the two open findings, and a sentinel (4 December 2026)

The first independent review left two findings open: M1 (the everyday key could halt, restore or swap a sub-list)
and L2 (reads were not pinned to one block). Both are closed here, live on Sepolia. A sentinel was added for the
one risk the fixed rules cannot close on their own: a stolen everyday key issuing a name that becomes payable
after the waiting period.

## M1: the everyday key is off the top registry

Why it was open: dealers and list names (`repair`, `timing`) lived in the same registry, and the everyday key needs
register and unregister there to manage dealers. So it could also unregister a list's name and register it again.

The fix is a change of layout, not a new rule. Dealers moved into their own list, `dealers.midacontext.eth`.
The brand's top registry now holds only list names, and the everyday key has no role on it.

| Step (live Sepolia) | Transaction |
|---|---|
| Create `dealers.midacontext.eth`, registry `0x6e18b7880cFc39c145cf3481A644b11131bE3180` | [deploy](https://sepolia.etherscan.io/tx/0x8e37aa086af4f1de88975ef7344c81b80dfcc06501e61f780d9d1a7526b6eff2), [register](https://sepolia.etherscan.io/tx/0x4cfa40dd517f5903969b271cbb54f21683a93cc353fd652297bb4d3c5044d20c) |
| Give the everyday key issue + revoke inside the dealers list | [tx](https://sepolia.etherscan.io/tx/0x4caad42b48b8a212511782c4382965e41dc5e7eb335953d85bf3a753c95f1b7c) |
| Everyday key issues `lantern.dealers.midacontext.eth` | [tx](https://sepolia.etherscan.io/tx/0x7416bcf22d780556c9f818afcf22e96105bd3dc286ae6a8385cabd38b90a9f11) |
| Everyday key issues, then revokes `oldmill.dealers.midacontext.eth` | [issue](https://sepolia.etherscan.io/tx/0x9dbcfa6cfe65b1990b3f5ae745996b98d2f20a2d7215016ebb838108e584ac61), [revoke](https://sepolia.etherscan.io/tx/0xbe87a8624f711d78a854ee1f8bbc1f0e32b9648b44eb2609887c0e3697243667) |
| Remove the everyday key's roles on the top registry (`node ens/setup.mjs lock`) | [tx](https://sepolia.etherscan.io/tx/0x342ba588ca7fb112c03d6be31eac302e227a244ed912f154f83677fe9df7cbf5) |
| Everyday key then tries to unregister the `repair` list name: **reverted on chain** | [tx](https://sepolia.etherscan.io/tx/0x36d5dbecc8c35eef5f75d96bf5ad2b38f2680f64b73b2a30b0c63a5604a65ae7) |

On a fork, with the final code (`security/attacks.mjs`, raw rows in `2026-12-04-attacks-final.json`, fork at block 12268599):

| Everyday key's attempt | Result |
|---|---|
| everyday key unregisters the list name "dealers" in the top registry | reverted `0x4b27a133` |
| everyday key registers "dealers" in the top registry, pointing at another registry | reverted `0xdef545a4` |
| everyday key unregisters the list name "repair" in the top registry | reverted `0x4b27a133` |
| everyday key registers "repair" in the top registry, pointing at another registry | reverted `0xdef545a4` |

After those four attempts the check still paid Lantern. The rest of the attack set gave the same results as before
(same file). The page and the check were compared again across 22 states: 22 same, 0 different (`security/parity.mjs`).

What the everyday key can still do: revoke a dealer, scramble a dealer's record (the dealer is then refused, nobody
else is paid), and issue a new name, which is refused for an hour and flagged by the sentinel.

## L2: one check, one block

`ens/check.mjs` reads the latest block once, then takes every read at that block number: the walk from the ENS root,
the event logs (up to that block), each name's state, its roles and its resolution. The page does the same. The clock
used for expiry and for the waiting period is that block's timestamp. The answer includes the block number.

If an endpoint has not seen that block yet, the read fails; the check tries the next endpoint, then retries once from
a fresh block, then refuses.

## The sentinel

`security/sentinel.mjs` reads every pinned list from ENS and compares it with `ens/expected-names.json`, the names the
brand approved. It alerts on: a live name that is not approved, or approved for a different address; a name that
carries its own registry; an odd label; a list that is halted or found at a different registry; a non-list name in the
top registry; an approved name that is no longer live; and the brand's own name being under 14 days from expiry.

- It holds no key and changes nothing. Exit 0 = as approved, 1 = alerts, 2 = it could not read the chain.
- `.github/workflows/sentinel.yml` runs it every 10 minutes. An alert fails the run and opens one GitHub issue with the
  revoke command. Approving a new name is a commit to `expected-names.json`, which the everyday key cannot make.
- Its first live run found three real leftovers: names left in the timing list by the timing test, and the old
  `lantern.midacontext.eth` still live in the top registry. All four were revoked.

Limits, stated plainly:
- It flags; it does not halt. A person has to revoke the name or halt the list within the hour. Halting from the
  sentinel would mean giving it the admin key.
- GitHub can start scheduled runs late, sometimes by many minutes, so "every 10 minutes" is a target, not a guarantee.
- It reads the same free public endpoints as the check.
- The approved-names file is as safe as the repository. Someone who can commit to it can approve a name.
