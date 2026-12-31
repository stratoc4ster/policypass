# PolicyPass

**Agents now pay for things on their own. The safe move is to give yours a wallet with a daily limit.**

But on Stellar, the standard payment service sellers use to accept those payments (the x402 *facilitator*) refuses
wallets with limits. It's like a card terminal that declines every card with a spending cap.

**So today you choose: no limit, or an agent that can't pay.**

**▶ [Try it in your browser](https://stratoc4ster.github.io/policypass/)** (live once GitHub Pages is on) ·
**▶ [Watch the 64-second video](https://youtu.be/Lft3H7nSoDI)**

## What PolicyPass does

PolicyPass is a payment service that **accepts wallets with limits** (Stellar smart wallets, OpenZeppelin
stellar-accounts). Sellers point their server at it instead of the standard one.

- **The limit lives in the wallet.** Even a hijacked agent can't spend past it.
- **The owner can approve one purchase over the limit** with a passkey.
- **Tampered payments are still refused:** 5 kinds tried, 5 refused.

**Safe shouldn't mean stuck.**

![Recorded run of npm run demo:approve on Stellar testnet: the agent pays 0.5 XLM alone (HTTP 200), a 1.9 XLM purchase over its 2 XLM daily limit is not paid, then the owner approves with a passkey and the same 1.9 XLM purchase is paid (HTTP 200).](docs/media/demo-approve.gif)

## Try it (how to run)

**In your browser (about a minute, nothing to install):** [the live demo](https://stratoc4ster.github.io/policypass/).
Fresh testnet keys, a new wallet with a 2 XLM daily limit, and a passkey you create on your own device as the owner.
The agent pays 0.5 XLM, a 1.9 XLM purchase is refused, you approve it with your passkey, and it's paid. Every step
links to the testnet explorer.

**From a clone (Node 22.18+, no keys, no config, no `.env`):** live commands fund throwaway keys with Friendbot.

```bash
git clone https://github.com/stratoc4ster/policypass && cd policypass
npm ci                 # 3 s
npm run verify         # 1–2 min: typecheck, tests, the live testnet demo, PASS/FAIL table
npm run demo:approve   # ~1 min: over the limit, the owner approves with a passkey
```

`demo:approve` needs `npx playwright-core install chromium-headless-shell` once.

**Every command, and how it should end** (times from Dec 31, 2026 runs on macOS arm64,
[`timings-2026-12-31.txt`](docs/evidence/timings-2026-12-31.txt)):

| Command | Network | Time | Expected ending |
|---|---|---|---|
| `npm run typecheck` | offline | ~1 s | exits 0, no output after the `tsc` line |
| `npm test` | offline | ~4 s | `ℹ tests 66`, `ℹ pass 60`, `ℹ fail 0`, `ℹ skipped 6` (the 6 are the live tests, run by `test:live` and `test:site`) |
| `cargo test` | offline | ~1–30 s (30 s cold) | all pass; needs Rust 1.100.1 (`rust-toolchain.toml`) |
| `npm run verify` | **writes to testnet** | 1–2 min (51–80 s) | a table with `typecheck`, `npm test (offline)`, `cargo test (contracts)` (SKIP without Rust), `npm run demo (live, testnet)`, then `PASS` |
| `npm run demo` | **writes to testnet** | 44–47 s | `/report-1.9: not paid` (`Error(Auth, InvalidAction)`), `/report-1.7: HTTP 200`, `Everything as expected.` |
| `npm run demo:approve` | **writes to testnet** | 51–53 s | 0.5 XLM `HTTP 200`; 1.9 XLM `not paid`; agent + owner passkey 1.9 XLM `HTTP 200`; `Everything as expected.` |
| `npm run matrix` | **writes to testnet** | ~10 min | rewrites `docs/evidence/matrix.json` and `matrix-run.log` (tracked files) |
| `npm run test:live` | **writes to testnet** | ~2 min | a control payment and 4 tampered ones to `/verify` over HTTP: control accepted, tampered refused |
| `npm run test:site` | **writes to testnet** | 49–57 s | the browser demo end to end in headless Chromium |
| `npm run probe -- <url>` | **writes to testnet** | ~4 min | `compatibility: n/6 honest payments accepted · safety: n/5 tampered payments refused` |
| `npm run site` | offline | seconds | `built site/live.js and site/wasm/` |

- **Testnet can drop a request.** Setup steps and settlements then print `retrying once` with the network's reason;
  `npm run verify` re-runs a failed live step once and says so. A refusal is never retried. If a live command still
  fails, re-run it once (Friendbot or the public RPC being down is the usual cause).
- **Tracked files:** only `npm run matrix` and the `--record` flag (`npm run demo -- --record`,
  `npm run demo:approve -- --record`) write them. Otherwise runs go to the git-ignored `.policypass/`.
- **Full output and every option:** [`docs/DEMOS.md`](docs/DEMOS.md).

## Proof (testnet, 0.1 XLM payments)

| Wallet | Standard service | PolicyPass |
|---|---|---|
| Plain smart wallet (Ed25519, passkey, CAP-85) | paid 3 of 3 | paid 3 of 3 |
| Wallet with a limit or a co-signer | **refused 2 of 2** | **paid 2 of 2** |
| Tampered payment (5 kinds) | refused 5 of 5 | refused 5 of 5 |

**Source:** ongoing payments, default settings, Dec 30, 2026 ([`docs/MATRIX.md`](docs/MATRIX.md)). A wallet's very
first payment costs more; PolicyPass pays it only if the operator chooses to sponsor it.

**The refusal it fixes**, recorded on testnet from a wallet with OpenZeppelin's `spending_limit`
([`demo-run.log`](docs/evidence/demo-run.log)):

```text
Stock @x402/stellar facilitator: isValid=false invalid_exact_stellar_payload_fee_exceeds_maximum simulation-derived fee 945965 stroops exceeds ceiling 50000 stroops
  ...with no fee ceiling at all: isValid=false invalid_exact_stellar_payload_event_not_transfer
```

**Where the evidence lives:**

| Claim | Evidence | Re-run |
|---|---|---|
| Stock refuses policy wallets; PolicyPass pays them; both refuse 5/5 tampered payments | [`matrix.json`](docs/evidence/matrix.json), [`matrix-run.log`](docs/evidence/matrix-run.log); a fresh-clone re-run had the same outcome in all 55 cells ([`rerun-2026-12-30/`](docs/evidence/rerun-2026-12-30/)) | `npm run matrix` |
| The spending limit holds through x402 | [`demo-run.json`](demo-run.json), [`demo-run.log`](docs/evidence/demo-run.log), [`demo-rerun.log`](docs/evidence/demo-rerun.log) | `npm run demo` |
| The owner approves an over-limit purchase with a passkey | [`approve-run.json`](docs/evidence/approve-run.json), [`approve-run.log`](docs/evidence/approve-run.log) | `npm run demo:approve` |
| Fee bounds, and why they moved on Dec 31 | [`demo-run-2026-12-31.json`](docs/evidence/demo-run-2026-12-31.json), [`fee-drift-2026-12-31.log`](docs/evidence/fee-drift-2026-12-31.log), other `docs/evidence/*-2026-12-31.*` | `npm run verify` |
| Any facilitator, probed: stock vs PolicyPass | [`probe-*.txt`](docs/evidence/) | `npm run probe -- <url>` |
| The upstream patch passes x402's own tests (189 unmodified + 9 new) | [`vitest-before.log`](docs/upstream/vitest-before.log), [`vitest-after.log`](docs/upstream/vitest-after.log) | [`docs/upstream/`](docs/upstream/) |

A one-line check for each headline number: [`docs/DEMOS.md`](docs/DEMOS.md#verify-each-headline-number).

## New for Stellar in 2026

- **Spending limits hold through x402:** with a 2 XLM daily limit, the wallet itself refuses 1.9 XLM and pays 1.7 XLM.
- **Passkey approval over the limit,** checked on chain by OpenZeppelin's WebAuthn verifier.
- **A probe for any facilitator:** `policypass probe <url>` tests six kinds of wallet and five tampered payments.
- **An upstreamable fix:** [`docs/upstream/`](docs/upstream/) holds a patch for the standard facilitator (189 existing
  tests pass, plus 9 new). Not submitted yet.

## Who it's for

- **Sellers and facilitator operators:** point your server at PolicyPass, and buyers whose wallets have limits can pay
  you. A fee policy bounds what you sponsor per payment and per payer per day.
- **Wallet builders:** add x402 to an OpenZeppelin smart wallet. [`WALLET_BUILDERS.md`](docs/WALLET_BUILDERS.md) lists
  the files to copy and the code for each step.
- **Agent developers:** the limit is enforced on chain, not by the agent's own code, and the agent can still pay.

## How it works

- **The wallet decides.** Its `__check_auth` runs the limit. Over the limit, it refuses, and nothing can be paid.
- **Why the standard service refuses:** the limit emits its own event and raises the fee above a fixed ceiling.
- **What PolicyPass changes:** it accepts the policy's own events but still refuses any second token movement, and
  replaces the fixed ceiling with a fee policy. Every other stock check stays ([`FEES.md`](docs/FEES.md)).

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

Step by step, and the code map: [`docs/DEMOS.md`](docs/DEMOS.md#how-it-works-step-by-step).

## Contract IDs & transactions

Every run deploys fresh copies of the contracts, so these are from the recorded runs (Stellar testnet).

| What | ID / hash | Evidence |
|---|---|---|
| Smart account, `npm run demo` | [`CBEX4CIJ…TFRL`](https://stellar.expert/explorer/testnet/contract/CBEX4CIJROCSGPUZECOXAYVOKF5R3VAD22YU3RQ2LVDRG3D3GGSQTFRL) | [`demo-run.json`](demo-run.json) |
| Its Ed25519 verifier | [`CAPRYN63…6G44`](https://stellar.expert/explorer/testnet/contract/CAPRYN63Z6VTS7JYFW2MVFQVK44MN6XGD2OIKIJQTTDPYRFOXG5A6G44) | [`demo-run.json`](demo-run.json) |
| Agent rule with `spending_limit` (2 XLM a day) installed | [`fa0036d9…`](https://stellar.expert/explorer/testnet/tx/fa0036d98b7f9193bb1f0dd0ceb58338565c88081857a6c020819f885ec97483) | [`demo-run.log`](docs/evidence/demo-run.log) |
| First payment, setup sponsored (fee 819,922 stroops) | [`d1fa6768…`](https://stellar.expert/explorer/testnet/tx/d1fa67683a9b92ecd83f33ee89a28bee97647ef8ec336828236b5b66813607f2) | same |
| Second payment, default fee policy (fee 83,622) | [`8201762c…`](https://stellar.expert/explorer/testnet/tx/8201762cff458373e0083840b6a5745af42ea0a077fdb9e0bbc2f1f2c1cd45b3) | same |
| 1.7 XLM paid under the limit (1.9 XLM refused, no tx) | [`93456606…`](https://stellar.expert/explorer/testnet/tx/93456606970d0a4ca6aada4965a312271752d905ecf72bec1bbde74fc7c8f8f5) | same |
| Smart account, `npm run demo:approve` | [`CBNBJT6Y…4RLI`](https://stellar.expert/explorer/testnet/contract/CBNBJT6YK73IFZV7OOJ3347XGS2UPCUSOQEI3YA7SVXMTFIKTSS54RLI) | [`approve-run.json`](docs/evidence/approve-run.json) |
| Rule 2 installed: agent + owner passkey | [`63a71cf1…`](https://stellar.expert/explorer/testnet/tx/63a71cf16b86647bb3c529b505cb7b261456cd9edf945350159b028491da7e6c) | same |
| 0.5 XLM, agent alone | [`a7881b6b…`](https://stellar.expert/explorer/testnet/tx/a7881b6b8b9f598812b6802253a269035522c10b035402afa8986d99cc3a222a) | same |
| 1.9 XLM, approved with the passkey | [`64d68818…`](https://stellar.expert/explorer/testnet/tx/64d68818cc4a37098de47ac1d633003ae26bd566414b943ff07aa5352bd9d1ac) | same |

Every cell of the matrix links its own transaction in [`docs/MATRIX.md`](docs/MATRIX.md).

## What's mocked / limits

- **Nothing in the payment path is mocked.** Live commands deploy OpenZeppelin's contracts and settle real testnet
  transactions. `npm test` is offline (66 tests; the 6 live ones are skipped unless `LIVE=1`).
- **The browser demo** runs the facilitator inside the page with its own throwaway key. It skips the HTTP 402 round
  trip: the page hands the signed payment straight to verify and settle.
- **Passkeys:** `demo:approve` uses headless Chromium's virtual authenticator; the matrix uses a software P-256 key.
  The browser demo uses your own device. No hardware key was tested.
- **First payments are expensive** (93–95% of a 0.1 XLM payment in Dec 31 runs), so the default fee policy refuses
  them. Sponsoring them is the operator's choice ([setup sponsored](docs/FEES.md#setup-sponsored)).
- **Scope:** the per-payer daily budget is counted in memory, per process. Only OpenZeppelin `stellar-accounts` 0.8.0
  was tested, with `@x402/stellar` 2.35.0. Testnet only. Not audited. Full list: [`docs/LIMITS.md`](docs/LIMITS.md).

## Prior work

All code in this repo was written during Stellar Hacks: Full Orbit; the first commit is `2157bfb` (Dec 30, 2026).
Independent project, not an official Stellar, SDF or x402 product.

- **OpenZeppelin `stellar-accounts` 0.8.0 (MIT):** the smart account, the Ed25519 and WebAuthn verifiers, and the
  `spending_limit` and `simple_threshold` policies in `contracts/` are OpenZeppelin's code, wrapped as deployable
  contracts (the WebAuthn wrapper decodes the signature bytes the account passes it). `contracts/fleet` (CAP-85 owner),
  `contracts/loud-policy` and `contracts/heavy-policy` (test fixtures) were written for this repo. `wasm/` is rebuilt
  and compared byte for byte in CI.
- **x402 packages (Apache-2.0):** the facilitator extends `@x402/stellar` 2.35.0's `exact` scheme; the probe and demo
  use the unmodified `@x402/core`, `@x402/express`, `@x402/fetch` and `@x402/stellar` client and server.
- `@stellar/stellar-sdk` 17.5.0, Express 5. See [NOTICE](NOTICE).

## Go deeper

- [`DEMOS.md`](docs/DEMOS.md): every command, full output, the claim checks, the code map
- [`MATRIX.md`](docs/MATRIX.md): every cell, the probe kit
- [`FEES.md`](docs/FEES.md): what changed and why it is still safe
- [`WALLET_BUILDERS.md`](docs/WALLET_BUILDERS.md): add x402 to an OpenZeppelin wallet
- [`upstream/`](docs/upstream/): the patch, not submitted yet
- [`LIMITS.md`](docs/LIMITS.md): the full list of limits
