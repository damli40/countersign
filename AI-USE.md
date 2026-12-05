# How AI was used

I built Countersign with Claude Code (Anthropic's coding agent) during ETHGlobal Agentic Markets, 3 to 6 December 2026. This file says who did what, file by file. The planning notes and the instructions I gave are in [PLANNING.md](PLANNING.md).

## What I did

- **The question and the idea.** The question (does a false claim on a seller's page change what an AI agent buys?) comes from my own earlier research. I chose this idea over two others I considered for this event, and I chose to lead the pitch with the agent.
- **The test design.** Three arms, two models, 40 runs each, the three numbers to report, and the $12 spend cap were fixed with my approval before any run.
- **The design calls.** Build on Sepolia first and mainnet later. Make the check work for any claim, not only dealers. Split the brand's power into an everyday key and an admin key. Make the demo page one small file that loads on a slow phone connection, and cut its text down.
- **Security direction.** I asked what happens when a seller changes its wallet, asked for a sentinel that flags odd activity, asked for the attack-first plan to be run, and then asked for the two findings left open to be closed and for a second review.
- **The name and the mark.** I set the direction for the name (abstract, and the start of my research on AI agents that move money) and picked Countersign and the split-seal logo from the options.
- **The pitch facts.** I brought the "why now" facts from my own notes. One of them had no source, so it was dropped.
- **Things only I could do.** Turning on DNSSEC for my domain, funding the test wallet, registering `midacontext.eth` on mainnet from my own wallet, and recording the video in my own voice.
- **Review.** I read the results and the limits before they went public.

## What Claude did

- Read the ENSv2 docs and contracts and worked out how a brand can run its own registry.
- Wrote the code in this repository under my direction, ran the 240 test runs, and wrote first drafts of the README, the page text and the evidence files.
- Found and fixed its own mistakes along the way. Three are on the record in the evidence files and commit messages: a commit-reveal timing bug, a wrong brand name in the refusal message, and a rate-limit failure on the live page.
- Proposed attacking the payout-address path before adding features, wrote and ran the attack scripts, and ran two independent reviewer agents with fresh context. Their reports are published unedited in `evidence/`.

## File by file

| File | Who wrote it | Notes |
|---|---|---|
| `ens/check.mjs` | Claude, to my design | The rule (pay only an address that a live name under the list resolves to) is mine. |
| `ens/setup.mjs`, `ens/config.mjs` | Claude | Lists and the two-key split were added at my request. |
| `tests/run.py`, `tests/models.py`, `tests/demo.py` | Claude | Arms, run counts and the cap follow the plan I approved. |
| `tests/pages.py` | Claude | Invented brand, product and sellers. |
| `demo/src/page.html`, `demo/src/ens-lite.js`, `demo/build.py` | Claude | I set the brief (very simple, fast on 3G, fewer words) and supplied the pitch facts. |
| `security/*.mjs`, `tests/redteam.py`, `THREAT-MODEL.md` | Claude | Attack table, attack and timing scripts, sentinel. The request for each was mine. |
| `evidence/2026-12-04-review.md`, `review-2.md` | Independent reviewer agents (Claude, fresh context) | Published as written. |
| `.github/workflows/sentinel.yml`, `ens/expected-names.json` | Claude | The approved-names file is the brand's sign-off on each name. |
| `governed/*.mjs`, `FEEDBACK.md` | Claude (a separate builder agent wrote the scripts on a fork; Claude ran them live) | Adding the Bloxchain track was my call after I asked which other sponsor tech could make the fix stronger. |
| `logo/countersign.svg` | Claude drew six, I picked one | |
| `README.md`, `TEST-PLAN.md`, `evidence/*.md` | Claude drafted, I reviewed | |
| `data/*.jsonl` | Produced by the test runner | Raw output of the two models under test. |
| Demo video | Me | My own voice, no AI voiceover. |

No code was generated before the event started. No code, pages, data or results from my earlier public study are used here.
