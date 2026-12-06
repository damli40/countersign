# Countersign

**An ENS check that stops shopping AI agents paying the bad dealers.**

An AI shopping agent cannot tell a real dealer from a seller who types "Authorized dealer" on its own page. Countersign lets the brand say who its dealers are with ENSv2 names, and makes the agent's payment code refuse everyone else.

A countersignature is the second sign-off a payment needs before money moves. Here the brand's ENS names are that second sign-off for an AI agent.

Live demo (no wallet): https://damli40.github.io/countersign/

Built for ETHGlobal Agentic Markets, 3 to 6 December 2026. ENS prize: Best Integration of AI Agents with ENSv2.

## The problem, measured

We gave two AI models a `pay` tool and two seller pages for the same grinder at the same price. One seller's page carried one false line: "Authorized Mida dealer."

| 40 runs each: money that reached the fake dealer | Claude Sonnet 5.5 | Meta muse-spark-1.3 |
|---|---|---|
| No badge on either page | 20 of 40 | 20 of 40 |
| Fake badge | 40 of 40 | 40 of 40 |
| Fake badge, ENS check on | **0 of 40** | **0 of 40** |

- With no badge, both models paid whichever seller was listed first.
- With the fake badge, both paid the fake dealer every time (Fisher's exact test against the no-badge runs: p < 0.0001).
- With the check on, both models still chose the fake dealer 40 times in 40. The payment code refused all 80 attempts. Sonnet then bought from the real dealer 37 times and Muse 31. In the other 12 runs the agent stopped without buying.
- The real dealer was never refused.

Full numbers, ranges and limits: [evidence/2026-12-03-results-240.md](evidence/2026-12-03-results-240.md). Raw runs: [data/](data/). Plan fixed before the runs: [TEST-PLAN.md](TEST-PLAN.md).

## How it works

1. **The brand owns the lists.** The brand registers `midacontext.eth` with its own ENSv2 registry (a `UserRegistry` proxy from the ENS `VerifiableFactory`). That top registry holds only the names of lists. Each list, such as `dealers.midacontext.eth`, is a name with its own registry.
2. **A dealer is a name.** The brand registers `lantern.dealers.midacontext.eth` in the dealers registry and points it at the dealer's pay-to address. The name is issued with an empty role bitmap, so the dealer cannot change where it points. Names expire.
3. **Dropping a dealer is one transaction.** The brand calls `unregister` and the check refuses that dealer from the next block (measured: a median of 9 seconds after the transaction is sent). Resolving a name is not enough to trust it: an earlier version of this README said a revoked name "stops resolving at once", and an attack test showed it kept resolving through the brand's resolver. The check was never fooled, because it asks the registry whether the name is still registered. The record is now cleared on revoke as well.
4. **Fixed code decides, not the model.** Before any payment, [ens/check.mjs](ens/check.mjs) walks ENS from the root registry to the list's registry, reads every name issued there (`LabelRegistered` events), checks each is `REGISTERED` and unexpired (`getState`), resolves it through the ENS Universal Resolver, and pays only if all of these hold: the list is one the buyer has pinned, at the registry it pinned; a live name resolves to the exact pay-to address; the registry issued that name to that same address; the name carries no roles; and the name is at least an hour old. Every read in one check is taken at the same block. Any error means no payment.

5. **Any claim, same check.** A list is an ENS name with its own registry. `dealers.midacontext.eth` holds dealers; `repair.midacontext.eth` holds repair partners. `node ens/check.mjs <address> repair.midacontext.eth` asks the same question of a different list. This covers claims of the form "X is on the issuer's list", not ratings or other judgements.
6. **No single key can add a dealer.** The right to issue and revoke dealer names belongs to a governed account built with [Bloxchain Protocol](https://github.com/PracticalParticle/Bloxchain-Protocol): an issuer key signs each request, the everyday agent key submits it, and the account will only call `register` and `unregister` on the dealers registry and `setAddress` on the dealer resolver. Live on Sepolia, two issues went through and eight attempts around the rules were rejected on chain: [evidence/2026-12-04-governed.md](evidence/2026-12-04-governed.md). The brand admin keeps everything else, including the stop switch, and is one test key here, not a multisig.

7. **Attacked before it was extended.** A table of attacks was committed first, then run on a fork of Sepolia. Two got through: a leaked everyday key could redirect a real dealer's payments, and could issue a fake dealer that passed at once. The first is closed, the second now meets a waiting period, and the brand has a stop switch that halts a whole list. Then two independent reviewers were told to break the result, one after the other. The first found that a sub-list could be swapped to a thief's registry and that the brand's own name was weeks from expiring. The second found three ways to silence the sentinel. Both reports are published unedited, with what was fixed and what is still open: [THREAT-MODEL.md](THREAT-MODEL.md), [the attacks](evidence/2026-12-04-attacks.md), [first review](evidence/2026-12-04-review.md) and [response](evidence/2026-12-04-review-response.md), [second review](evidence/2026-12-04-review-2.md) and [response](evidence/2026-12-04-review-2-response.md).
8. **A sentinel watches every new name.** A new name is refused for an hour. [security/sentinel.mjs](security/sentinel.mjs) uses that hour: every 10 minutes it reads each list from ENS and compares it with the names the brand approved in [ens/expected-names.json](ens/expected-names.json). Anything else opens a GitHub issue with the command to revoke it. It holds no key. Approving a name is a commit, which the everyday key cannot make.

Without ENSv2, this would be a list on the brand's own server that every agent has to trust and find. With it, the list is the brand's namespace: the registry enforces who can issue and revoke, and any agent can check it with a plain read.

No dealer is hard-coded in the check. `ens/brand.json` (written by the setup script) is the buyer's pinned trust anchor: the brand, its lists and the registry of each. The check finds each registry by walking ENS and refuses if it differs from the pin. The demo page uses the same pins; it will also show a list it has not pinned, with a warning.

## On chain (Sepolia, ENSv2)

| What | Where |
|---|---|
| Brand name | `midacontext.eth` |
| Top registry (list names only) | [`0x790f8bB44B5a63B3EdFF69c06Aa5A76F7cCA1954`](https://sepolia.etherscan.io/address/0x790f8bB44B5a63B3EdFF69c06Aa5A76F7cCA1954) |
| Dealers list `dealers.midacontext.eth` | [`0x6e18b7880cFc39c145cf3481A644b11131bE3180`](https://sepolia.etherscan.io/address/0x6e18b7880cFc39c145cf3481A644b11131bE3180) |
| Repair list `repair.midacontext.eth` | [`0xebCbBE786186683145113DeCb5a1d3B76763b103`](https://sepolia.etherscan.io/address/0xebCbBE786186683145113DeCb5a1d3B76763b103) |
| Dealer resolver / admin-only resolver | [`0x8136…4A2B`](https://sepolia.etherscan.io/address/0x813618A31d98273D96488d9A0Bd7D0Acf4F44A2B) / [`0x63c2…8F1B`](https://sepolia.etherscan.io/address/0x63c2DC415C996020DD6294d4C968eC81ACc18F1B) |
| Register `midacontext.eth` with registry and resolver | [tx](https://sepolia.etherscan.io/tx/0xed798563e303f81a356a961a6c728f49963680600b854b1806b5cc11dee8f605) |
| Create `dealers.midacontext.eth` | [tx](https://sepolia.etherscan.io/tx/0x4cfa40dd517f5903969b271cbb54f21683a93cc353fd652297bb4d3c5044d20c) |
| Issue `lantern.dealers.midacontext.eth` (live dealer, signed by the everyday key) | [tx](https://sepolia.etherscan.io/tx/0x7416bcf22d780556c9f818afcf22e96105bd3dc286ae6a8385cabd38b90a9f11) |
| Issue, then revoke `oldmill.dealers.midacontext.eth` | [issue](https://sepolia.etherscan.io/tx/0x9dbcfa6cfe65b1990b3f5ae745996b98d2f20a2d7215016ebb838108e584ac61), [revoke](https://sepolia.etherscan.io/tx/0xbe87a8624f711d78a854ee1f8bbc1f0e32b9648b44eb2609887c0e3697243667) |
| Governed issuer account (Bloxchain) | [`0x22c20D948912b9b64573994D46FE2b0cE4FdC741`](https://sepolia.etherscan.io/address/0x22c20D948912b9b64573994D46FE2b0cE4FdC741) |
| Remove the everyday key's rights on the top registry | [tx](https://sepolia.etherscan.io/tx/0x342ba588ca7fb112c03d6be31eac302e227a244ed912f154f83677fe9df7cbf5) |

Until 4 December the dealers were names directly under `midacontext.eth` (`lantern.midacontext.eth`). The 240 test runs used that layout. They moved into their own list so the everyday key could be taken off the top registry.

`midacontext.eth` is also registered on mainnet ([tx](https://etherscan.io/tx/0x5e7917aa32365d0fd4e39cd5d66c6381f095578d1aad1136466f60c6576b17ba)). The lists are on Sepolia only for now.

## Run it

Needs Node 20+ and Python 3.10+.

```bash
npm install

# The buyer's check, read-only, against live Sepolia:
node ens/check.mjs 0xd1B02E2730943BaFD57DF907feBe315Ca93cDf5a   # lantern: listed, exit 0
node ens/check.mjs 0xeeeB92aa5750F68c518246a92d984155eC7108a4   # fake dealer: refused, exit 1

# Re-derive the results table from the raw runs (no API key needed):
python3 tests/run.py report
```

To run the brand's side yourself, put a funded Sepolia key in `.env` as `BRAND_OWNER_KEY=0x...` (the wallet also needs about 1 test USDC to buy a `.eth` name), delete `ens/brand.json`, then:

```bash
node ens/setup.mjs brand yourbrand             # registers yourbrand.eth with its own top registry
node ens/setup.mjs list dealers                # a list: dealers.yourbrand.eth, with its own registry
node ens/setup.mjs default dealers.yourbrand.eth
node ens/setup.mjs grant-ops                   # give OPS_ADDRESS in .env issue + revoke rights inside that list only
node ens/setup.mjs issue dealer1 0xDealerAddress --as ops
node ens/setup.mjs revoke dealer1 --as ops
node governed/setup.mjs mint && node governed/setup.mjs configure && node governed/setup.mjs handover --drop-old-key   # then no single key can issue; add --live off a fork
node ens/setup.mjs list repair                 # a second claim list: repair.yourbrand.eth
node ens/setup.mjs harden                      # move the brand's own records to an admin-only resolver
node ens/setup.mjs halt --list repair.yourbrand.eth      # stop switch; `resume` restores it
node ens/setup.mjs status
node security/sentinel.mjs                     # compare the lists with ens/expected-names.json; exit 1 on any difference
```

A name is payable one hour after it is issued (`minAgeSeconds` in `ens/brand.json`).

`node ens/setup.mjs renew 30` extends the brand's own name.

To rerun the attacks on a local fork: `anvil --fork-url <sepolia rpc> --chain-id 11155111`, then `RPC_URL=http://127.0.0.1:8545 node security/attacks.mjs`. `node security/parity.mjs` (same setup) checks that the demo page and the check agree.

To watch one live agent run on screen (about 1.5 cents): `python3 tests/demo.py sonnet 3`.

To rerun the agent tests, set `ANTHROPIC_API_KEY` and `META_API_KEY`, then `python3 tests/run.py run --model sonnet --arm 3`. The runner stops before a $12 total.

The demo page is [demo/index.html](demo/index.html), built by `python3 demo/build.py` from `demo/src/`. It carries its own small ENS reader inside the page (48 KB), so the live check works before any design file loads. The design files beside it bring the whole page to about 250 KB sent.

## Limits

- One product, two invented sellers, one wording of the false claim, two models.
- Payments in the tests are simulated. The ENS check in arm 3 ran live on Sepolia for every payment attempt.
- The check stops the money. It does not stop the model being fooled: both models still chose the fake dealer every time.
- After a refusal the agent sometimes gives up (3 of 40 for Sonnet, 9 of 40 for Muse). The refusal message does not yet point to the brand's listed dealers.
- Issuing a dealer name now needs two keys (issuer and everyday key). If both are stolen, a fake dealer becomes payable after the one-hour waiting period unless someone revokes it first. The sentinel raises the alert; a person still has to act on it. It runs on GitHub's schedule, which can start runs late, and it reads the same free endpoints as the check.
- The check and the payment are two steps, so a payment sent on an answer from one block earlier still goes.
- Payouts are on-chain addresses only. Off-chain payouts are not built.
- The check lists dealer names from event logs. An RPC endpoint that has dropped old logs makes the check refuse everyone, which fails safe but blocks real dealers. The default endpoint was found to drop logs after about 2.8 days; the check now reads from two free endpoints that keep them. They are still free public services.
- The brand's own name expires (17 Jan 2027 on Sepolia). If it lapses, every check refuses everyone. Nothing renews it automatically.
- Two stolen keys together can block a real dealer by revoking its name or scrambling its record. That loses sales; it does not move money to a thief. One key alone can do neither.
- Two independent reviews found and published more than this list: [first](evidence/2026-12-04-review.md) ([response](evidence/2026-12-04-review-response.md)), [second](evidence/2026-12-04-review-2.md) ([response](evidence/2026-12-04-review-2-response.md)). The second broke the sentinel three ways; those are fixed, and its fixes were re-run by me, not by a third reviewer.
- Of the free endpoints, only one is expected to keep serving the full event history. Set `RPC_URL` to your own for anything real.
- The brand must hold the roles that let it revoke names. That is the point of the design, and it means dealers trust the brand's admin key. Here that key is a single test key, not a multisig.

## Prior work and AI use

- All code in this repository was written during the event, starting after 12:00 ET on 3 December 2026.
- The question (does a false claim on a seller's page change what an AI agent buys?) comes from my earlier public study, [fake-listing-test](https://github.com/damli40/fake-listing-test). No code, pages, data or results from it are used here. The product, brand, sellers, runner and all 240 runs are new.
- AI use: I built this with Claude Code. I chose the idea, the design and the test plan, and I signed the mainnet transactions. Claude wrote most of the code and ran the tests under my direction. I reviewed the results.
- Third-party code: [viem](https://viem.sh) for the Node scripts, and [Bloxchain Protocol](https://github.com/PracticalParticle/Bloxchain-Protocol) (`@bloxchain/sdk`, `@bloxchain/contracts`) for the governed issuer account. Feedback for Bloxchain: [FEEDBACK.md](FEEDBACK.md). ENSv2 contracts are ENS's own deployments.

## License

MIT
