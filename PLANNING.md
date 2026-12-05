# Planning notes and the instructions I gave

These are the decisions behind Countersign, in order, with who made each one. Times are Lagos time (UTC+1). The event opened at 18:00 on 3 December 2026.

## Before the event (ideas only, no code)

| When | Decision | Who |
|---|---|---|
| 2 Dec | Target the ENS prize. Earlier ENS entries that had the agent read the seller's own records did not win, so the brand should issue the names, not the seller. | Claude researched, I decided |
| 2 Dec | Keep this idea over two others I weighed, and open the pitch on the agent. | Me |
| 2 Dec | Test plan fixed: 2 models, 3 arms, 40 runs each, three numbers reported together, $12 cap. See [TEST-PLAN.md](TEST-PLAN.md). | Claude proposed, I approved |

## During the event

| When | Decision | Who |
|---|---|---|
| 3 Dec 20:30 | Read the model's own `pay` call with code and drop the judge model. | Claude proposed |
| 3 Dec 21:00 | ENSv2 gives a DNS name no registry of its own, so the dealer registry goes under `midacontext.eth`. Build on Sepolia first, mainnet later. | Claude found the limit, I chose the route |
| 3 Dec 22:55 | Register `midacontext.eth` on mainnet directly on the ENS registrar. | Me, from my own wallet |
| 3 Dec 23:00 | Demo page: one small file, live check in the browser, no wallet. Add a third seller whose name was issued and then revoked. | My brief, Claude built it |
| 3 Dec 23:15 | Cut the page text and add two sourced "why now" facts from my notes. A third fact had no source and was dropped. | Me |
| 3 Dec 23:20 | Go public: repository and live page. | Me |
| 4 Dec 00:30 | Make the check work for any claim (a list is any ENS name with its own registry), and split the brand's power into an everyday key and an admin key. | My idea, Claude built it |
| 4 Dec 00:55 | Rename to Countersign and use the split-seal mark. | Me |
| 4 Dec 01:30 | Before any new feature, attack the path where a seller's payout address changes. Fix the worst hole with a fixed rule, add a stop switch. | I asked about wallet changes and a sentinel; Claude proposed attacking first; I said run it |
| 4 Dec 03:00 | Publish the independent review as written and fix what it found. | Claude, under my standing rule to review adversarially |
| 4 Dec 10:00 | Close the two findings left open, add the sentinel for new names, and review again. | Me |
| 4 Dec 11:00 | Enter a second sponsor track: replace the single everyday key with a Bloxchain governed account (one key signs, another submits). | I asked which sponsor tech could strengthen the fix; Claude recommended this one; I said add it |

## What I asked for, in my own words

These are instructions I gave Claude Code, as typed or dictated.

- "let's lead with the agent but this idea feels forced"
- "okay brand dealer it is"
- "Set up the repo and the ENS subname check, and then the 240 test."
- "use the taste skill to make a demo page that very simple and straight to the point make sure it loads fast on a 3g network and do sonnet agents to research the judges and see what they like in pages"
- "add pitches from our pitch bank numbers from stripe etc and wiki/. the page is too wordy."
- "simple add, let's build this as a framework to fit any claim? and that single point can be a multisig?"
- "I was thinking the name should be abstract and should mark my entry into ai research on money moving agents."
- "split seal and add it as a favicon to the web and deploy fit for phones."
- "what if someone wants to change their wallet or wants to use this but not necessarily receive money onchain? the update is how quick and can we add a sentinel that watches for wallet irregularities and flags or halts the payments? i'm thinking more security here"
- "Also check other sponsor posts to see if our fix holds or our fix can be used. Any part of our process can be made better or made as effective using their tech, so we can enter more sponsored tracks." Then: "add it"
- "Do M1 and L2 and upgrade and let's do the Sentinel for the new name alerts, and let's do a review"

## What changed from the first plan

- **The name lives under `.eth`, not my `.xyz` domain.** ENSv2 resolves DNS names live from DNS and does not give them a registry.
- **No judge model.** The agent's `pay` call is the answer.
- **One prize, not two.** A paid checker on Hedera was planned as an add-on and cut for time.
- **Any claim, not only dealers.** Added on 4 December.
- **Dealers moved into their own list.** `lantern.midacontext.eth` became `lantern.dealers.midacontext.eth`, so the everyday key could be taken off the top registry.

## What is not done

- The admin key is one test key. It can be a multisig; that is not deployed.
- The dealer registry is on Sepolia only.
- The refusal message does not yet tell the agent who the real dealers are.
- The sentinel flags; it does not halt. Off-chain payouts are not built.
