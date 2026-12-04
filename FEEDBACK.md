# Feedback for Bloxchain Protocol (Particle CS)

From building Countersign's governed issuer on Sepolia, 4 December 2026, with `@bloxchain/sdk` 2.0.2 and
`@bloxchain/contracts` 2.0.0. What we built and the transactions: [evidence/2026-12-04-governed.md](evidence/2026-12-04-governed.md).

## What worked well

- **The model fits agents.** "One key signs, another submits, and the account only makes whitelisted calls" closed a
  risk two security reviews had left open in our project: one stolen key issuing a fake payee.
- **Rejections are specific.** `TargetNotWhitelisted`, `SignerNotAuthorized`, `InvalidSignature`, `NoPermission`: each
  refusal named its reason, which made an allowed-and-rejected demo easy to prove.
- **"A mined receipt is not a result"** in the docs is accurate and saved us: an inner call can fail while the outer
  transaction succeeds. Our scripts check the inner record is COMPLETED.
- The official address catalog in the npm package matched what is deployed on Sepolia.

## What cost us time

1. **Gas constants in the SDK are far too low for Sepolia.** `GAS_ENVELOPE` sets `guardConfigBatch: 1000000n` and
   `roleConfigBatch: 2000000n`. Our six-action batches used 13.2M and 12.2M gas. A 3M send reverted with no named error.
   `guard-controller.md` also passes `1000000n` in its example.
2. **The mint gas story is confusing.** `getting-started.md` (sections 5 and 9) leads with about 16.1M used and a 16.7M
   limit. On Sepolia the mint used 76,738,279. The catalog JSON has the right number; the prose mentions the two
   regimes in one bullet.
3. **The mint fails on public RPC endpoints when sent through the SDK.** `BasicFactory.cloneBlox` simulates first. Public
   endpoints cap a simulated call below 76.7M gas, so the simulation fails (`OperationFailed`, or "Request exceeds
   defined limit") although the real transaction fits in a block. We had to send the call directly with an explicit gas
   limit. An option to skip the simulation, or a note in the docs, would help.
4. **Code samples import paths that do not exist.** `guard-controller.md` and `runtime-rbac.md` import from
   `@bloxchain/sdk/typescript`; the "Guarded Call" sample imports `@bloxchain/sdk/lib/EngineBlox`. Version 2.0.2 exports
   only `.`, `./abi` and `./abi/*`.
5. **Docs and SDK sign differently.** The doc samples sign with `signMessage({ message: { raw } })`. The SDK and the
   provisioning script sign EIP-712 typed data. We used the SDK path and did not test the other.
6. **The "Guarded Call" sample** uses `EngineBlox.NATIVE_TRANSFER_OPERATION` as the operation type for an ERC-20 transfer.
7. **An unregistered function fails as `ResourceNotFound(selector)`.** Correct, but a reader expects something like
   "function not allowed". One line in the guard doc would do.
8. **The factory requires the sender to be the owner.** So a fresh owner key must be funded for a 100M gas limit before
   it can mint. A relayed or sponsored mint would make onboarding an agent's account smoother.

## What we would like

- **Rules on arguments, not only on contract and function.** Our account may call `register` on one registry, but we
  cannot say "only with an empty role bitmap" or "only with this resolver". For agent payments and payee lists, the
  arguments are where the risk is.
- **A shorter minimum time lock on test networks.** One day is right for production and makes a live demo of
  review-before-settle impossible to finish inside a hackathon.
- **A way for recovery to veto a broadcaster change.** As we read `SecureOwnable.sol`, the owner alone can replace the
  broadcaster after the time lock, which turns two keys into one, a day later.
