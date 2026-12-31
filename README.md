# PolicyPass

**Stellar smart wallets with spending rules can pay x402.** An agent holding a Stellar smart wallet can pay for web
resources over x402 while the owner's spending rules, enforced on chain by the wallet's own contract, still hold, and
the owner can approve a purchase over the limit with a passkey. The stock x402 facilitator for Stellar refuses these
wallets; PolicyPass is a facilitator that accepts them.

![Recorded run of npm run demo:approve on Stellar testnet: the agent pays 0.5 XLM alone (HTTP 200), a 1.9 XLM purchase over its 2 XLM daily limit is not paid, then the owner approves with a passkey and the same 1.9 XLM purchase is paid (HTTP 200).](docs/media/demo-approve.gif)

| 0.1 XLM payments on testnet ([matrix](docs/MATRIX.md)) | stock `@x402/stellar` 2.35.0 | PolicyPass, default settings |
|---|---|---|
| smart wallet with a plain signer (Ed25519, passkey, CAP-85)¹ | paid, 3 of 3 | paid, 3 of 3 |
| smart wallet with a policy (spending limit, 2-of-2 multisig)¹ | refused, 2 of 2 | paid, 2 of 2 |
| tampered payment (5 kinds) | refused, 5 of 5 | refused, 5 of 5 |

¹ After the wallet's first payment through the rule, which costs more; see [setup sponsored](docs/FEES.md#setup-sponsored).

- [`npm run demo`](docs/DEMOS.md#the-x402-http-flow-end-to-end-npm-run-demo): with a 2 XLM daily `spending_limit`, the wallet
  refuses a 1.9 XLM purchase that would break the limit and pays a 1.7 XLM one.
- [`npm run demo:approve`](docs/DEMOS.md#over-the-limit-the-owner-approves-npm-run-demoapprove) (the GIF): the agent pays 0.5 XLM
  alone and is refused 1.9 XLM; the owner co-signs with a passkey and the same 1.9 XLM is paid.
- [`docs/WALLET_BUILDERS.md`](docs/WALLET_BUILDERS.md): which files to copy, and the code for each step, to add x402
  payments to an OpenZeppelin smart wallet.
- `npm run verify` runs the tests and the live demo and ends with a PASS/FAIL table. The repo also has
  `policypass probe`, which checks any x402 facilitator on Stellar against six kinds of wallet and five tampered
  payments. Repo: <https://github.com/stratoc4ster/policypass>
- Live demo (after Pages is on): <https://stratoc4ster.github.io/policypass/> runs the `demo:approve` story in your
  own browser on testnet, with fresh Friendbot keys, a new smart account, and a passkey you create on your device as
  the owner's approval. The facilitator runs in the page with its own throwaway key, and the page skips the HTTP 402
  round trip (it hands the signed payment straight to verify and settle). `npm run site` builds it into `site/`;
  `npm run test:site` runs it end to end in headless Chromium on testnet, at desktop and mobile widths, with a virtual
  authenticator.

```mermaid
sequenceDiagram
    participant A as Agent (x402 client)
    participant R as Resource server
    participant F as PolicyPass facilitator
    participant S as Smart account (OpenZeppelin)
    A->>R: GET /item
    R-->>A: 402, price and payee
    A->>S: simulate and sign the transfer through a rule (agent key, or agent + owner passkey)
    Note over A,S: the rule's policy runs here: over the limit, the account refuses and nothing is paid
    A->>R: GET /item with the signed payment
    R->>F: /verify (simulates again and checks the payment)
    R->>F: /settle
    F-->>R: settled transaction
    R-->>A: 200 and the resource
```

## Judge this in 5 minutes

Three commands from a fresh clone (Node 22.18+; no keys, no config; everything on testnet uses throwaway Friendbot
keys). The excerpts and times are from a fresh `git clone` of `5f55f06` on Dec 31, 2026, 09:55 CST (macOS, arm64);
transaction hashes differ on every run.

```bash
npm ci                 # 3 s
npm run verify         # 78 s: typecheck, npm test, cargo test (skipped without Rust), the live demo, PASS/FAIL table
npm run demo:approve   # 53 s: over the limit, the owner approves with a passkey (first time only, also run
                       #   npx playwright-core install chromium-headless-shell; it was already installed here)
```

Testnet can drop a request: each setup step (Friendbot, deploys, rule installs) and each settlement then runs once
more and prints `retrying once` with the network's reason, and `npm run verify` re-runs a failed live step once and
says so in its table. A real failure is never retried.

`npm run verify` ends with (transaction-link lines left out here and below; cargo test took 30 s of the 78, and without Rust that row says SKIP):

```text
facilitator: refused invalid_exact_stellar_payload_fee_exceeds_maximum: simulation-derived fee 1071567 stroops exceeds ceiling 200000 stroops

PolicyPass, default fee policy, first payment: HTTP 402 invalid_exact_stellar_payload_fee_exceeds_maximum
PolicyPass, setup sponsored (fee bound 2,000,000), first payment: HTTP 200 {"resource":"/forecast","note":"paid for over x402"}
PolicyPass, default fee policy, second payment: HTTP 200 {"resource":"/forecast","note":"paid for over x402"}

The rule still holds: 0.2 XLM spent today of 2 XLM
PolicyPass, default fee policy, /report-1.9: not paid, the x402 client could not build the payment
  Failed to create payment payload: Stellar simulation failed with error message: HostError: Error(Auth, InvalidAction)
PolicyPass, default fee policy, /report-1.7: HTTP 200 {"resource":"/report-1.7","note":"paid for over x402"}

step                          result  detail
----------------------------  ------  ------
typecheck                     PASS    1 s
npm test (offline)            PASS    4 s
cargo test (contracts)        PASS    30 s
npm run demo (live, testnet)  PASS    44 s

PASS
```

`npm run demo:approve` ends with:

```text
1. agent alone, 0.5 XLM: HTTP 200 {"resource":"/item-0.5","note":"paid for over x402"}
2. agent alone, 1.9 XLM (0.5 + 1.9 is over the 2 XLM limit): not paid, the x402 client could not build the payment
  Failed to create payment payload: Stellar simulation failed with error message: HostError: Error(Auth, InvalidAction)
3. the owner approves the 1.9 XLM purchase with the passkey (a WebAuthn get in Chromium)
   agent + owner passkey, 1.9 XLM: HTTP 200 {"resource":"/item-1.9","note":"paid for over x402"}

Everything as expected. Wrote .policypass/approve-run.json (--record writes docs/evidence/).
```

Each paid line is followed by its testnet transaction link. Neither command writes to tracked files.

## Proof

The committed evidence behind each claim on this page and in [`docs/`](docs/), and the command that re-runs it.

| Claim | Evidence | Re-run |
|---|---|---|
| Stock refuses policy wallets; PolicyPass pays them; both refuse 5/5 tampered payments | [`matrix.json`](docs/evidence/matrix.json), [`matrix-run.log`](docs/evidence/matrix-run.log); a re-run from a fresh clone (Dec 30, 2026, 20:29 CST) had the same outcome and reason in all 55 cells, settled fees 0 to 4.7% higher ([`rerun-2026-12-30/`](docs/evidence/rerun-2026-12-30/)) | `npm run matrix` |
| The spending limit holds through x402: 1.9 XLM refused, 1.7 XLM paid | [`demo-run.json`](demo-run.json), [`demo-run.log`](docs/evidence/demo-run.log), [`demo-rerun.log`](docs/evidence/demo-rerun.log) | `npm run demo` |
| The owner approves an over-limit purchase with a passkey | [`approve-run.json`](docs/evidence/approve-run.json), [`approve-run.log`](docs/evidence/approve-run.log) | `npm run demo:approve` |
| Fee bounds, and why they moved on Dec 31 | [`demo-run-2026-12-31.json`](docs/evidence/demo-run-2026-12-31.json), [`fee-drift-2026-12-31.log`](docs/evidence/fee-drift-2026-12-31.log), [`fee-bound-100k-2026-12-31.log`](docs/evidence/fee-bound-100k-2026-12-31.log) | `npm run verify` |
| Any facilitator, probed: stock vs PolicyPass | [`probe-*.txt`](docs/evidence/) | `npm run probe -- <url>` |
| The upstream patch passes x402's own tests (189 unmodified + 9 new) | [`vitest-before.log`](docs/upstream/vitest-before.log), [`vitest-after.log`](docs/upstream/vitest-after.log) | [`docs/upstream/`](docs/upstream/) |
| Event rule, fee policy, every refusal path; each policy through the account's real `__check_auth` | CI | `npm test`, `cargo test` |

## Go deeper

- [`docs/MATRIX.md`](docs/MATRIX.md): the full support matrix, cell by cell, and the `policypass probe` kit.
- [`docs/FEES.md`](docs/FEES.md): what changed from the stock facilitator and why it is still safe; the fee policy,
  setup sponsored, and testnet's fee move on Dec 31.
- [`docs/DEMOS.md`](docs/DEMOS.md): every command, the facilitator and Docker, and both demos step by step.
- [`docs/WALLET_BUILDERS.md`](docs/WALLET_BUILDERS.md): add x402 payments to an OpenZeppelin smart wallet.
- [`docs/upstream/`](docs/upstream/): the lasting fix, a patch to the stock facilitator (not submitted upstream yet).
- [`docs/LIMITS.md`](docs/LIMITS.md): what was and wasn't tested. Testnet only. Not audited.

## Prior work and dependencies

Built during Stellar Hacks: Full Orbit (Dec 2026).

- **OpenZeppelin `stellar-accounts` 0.8.0 (MIT):** the smart account, the Ed25519 and WebAuthn verifiers, and the
  `spending_limit` and `simple_threshold` policies in `contracts/` are OpenZeppelin's code, wrapped as deployable
  contracts (the WebAuthn wrapper decodes the signature bytes the account passes it). Each run deploys fresh copies.
  `contracts/fleet` (CAP-85 owner), `contracts/loud-policy` and `contracts/heavy-policy` (test fixtures) were written
  for this repo. `wasm/` is rebuilt and compared byte for byte in CI.
- **x402 packages (Apache-2.0):** the facilitator extends `@x402/stellar` 2.35.0's `exact` scheme; the probe and demo
  use the unmodified `@x402/core`, `@x402/express`, `@x402/fetch` and `@x402/stellar` client and server.
- `@stellar/stellar-sdk` 17.5.0, Express 5.

See NOTICE.
