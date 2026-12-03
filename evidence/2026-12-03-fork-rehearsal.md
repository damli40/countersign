# ENS dealer check: rehearsal on a local fork of Sepolia (3 Dec 2026, ~21:45 Lagos)

What: the full brand flow against the real ENSv2 Sepolia contracts, copied into a local anvil fork
(`anvil --fork-url <sepolia>`). Fake ETH and USDC were set on the fork only. Nothing here is on the live network.

Steps and results (gas):
- deploy resolver proxy 791,370; deploy dealer registry proxy 903,322
- midacontext.eth price, 28 days: 0.613701 USDC; commit 127,458; approve 137,757; register 791,207 (registry + resolver set in the same call)
- addr midacontext.eth -> brand owner 370,453
- issue lantern.midacontext.eth -> 0xd1B0...Df5a 385,237; set addr 273,128
- check honest 0xd1B0...Df5a: listed (exit 0), via the Universal Resolver
- check liar 0xeeeB...08a4: refused (exit 1), "no live dealer name under midacontext.eth resolves to this address"
- revoke lantern 163,102; check honest again: refused, status AVAILABLE, resolves to null

Bug found and fixed: the register call is checked against block time, so the script now waits for chain
time to pass the 60 s commitment age instead of sleeping on the wall clock.
Total gas for a brand plus one dealer: about 3.8M.
Brand file from this run: brand-fork-rehearsal-2026-12-03.json (fork addresses, not live).
