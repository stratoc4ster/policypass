# AGENTS.md: for AI assistants checking this repo

In plain words: AI agents pay for things on their own, and the safe move is a wallet with a daily limit. The standard
x402 payment service ("facilitator") on Stellar, stock `@x402/stellar` 2.35.0, refuses wallets with a policy
(OpenZeppelin `spending_limit`, or `simple_threshold` co-signers). PolicyPass is a facilitator that accepts them:
sellers point their server at it, the limit stays enforced by the wallet's contract, tampered payments are still
refused, and an owner can approve an over-limit payment with a passkey. Testnet only.

## Setup

Node 22.18+. No keys, no config, no `.env`. Live commands fund throwaway keys with Friendbot.

```bash
npm ci
```

## Commands and expected output

| Command | Network | Time (Dec 31) | Expected ending |
|---|---|---|---|
| `npm run typecheck` | offline | ~1 s | exits 0, no output after the `tsc` line |
| `npm test` | offline | ~4 s | `ℹ tests 66`, `ℹ pass 60`, `ℹ fail 0`, `ℹ skipped 6` (the 6 are the live tests, run by `test:live` and `test:site`) |
| `cargo test` | offline | ~1–30 s (30 s on a cold build) | all pass; needs Rust 1.100.1 (`rust-toolchain.toml`) |
| `npm run verify` | **writes to testnet** | ~1–2 min (51–80 s) | a table with `typecheck`, `npm test (offline)`, `cargo test (contracts)` (SKIP without Rust), `npm run demo (live, testnet)`, then `PASS` |
| `npm run demo` | **writes to testnet** | ~44–47 s | `/report-1.9: not paid` (`Error(Auth, InvalidAction)`), `/report-1.7: HTTP 200`, `Everything as expected.` |
| `npm run demo:approve` | **writes to testnet** | ~51–53 s | 0.5 XLM `HTTP 200`; 1.9 XLM `not paid`; agent + owner passkey 1.9 XLM `HTTP 200`; `Everything as expected.` Needs `npx playwright-core install chromium-headless-shell` once |
| `npm run matrix` | **writes to testnet** | ~10 min | rewrites `docs/evidence/matrix.json` and `matrix-run.log` (tracked files) |
| `npm run test:live` | **writes to testnet** | ~2 min | a control payment and 4 tampered ones to `/verify` over HTTP: control accepted, tampered refused |
| `npm run test:site` | **writes to testnet** | ~49–57 s | the browser demo end to end in headless Chromium |
| `npm run probe -- <url>` | **writes to testnet** | ~4 min | `compatibility: n/6 honest payments accepted · safety: n/5 tampered payments refused` |
| `npm run site` | offline | seconds | `built site/live.js and site/wasm/` |

Testnet can drop a request. Setup steps and settlements then print `retrying once` with the network's reason, and
`npm run verify` re-runs a failed live step once and says so in its table. A refusal is never retried. If a live
command still fails, re-run it once; Friendbot or the public RPC being down is the usual cause.

Only `npm run matrix` and the `--record` flag (`npm run demo -- --record`, `npm run demo:approve -- --record`) write
tracked files. Without it, `demo` and `demo:approve` write their run to the git-ignored `.policypass/`.

## Where the evidence lives

- `demo-run.json`, `docs/evidence/demo-run.log`: the `npm run demo` run quoted in the README.
- `docs/evidence/approve-run.json`, `approve-run.log`: the passkey approval run.
- `docs/evidence/matrix.json`, `matrix-run.log`, `rerun-2026-12-30/`: the 55-cell support matrix, and a re-run.
- `docs/evidence/probe-*.txt`: `policypass probe` against stock and PolicyPass.
- `docs/evidence/*-2026-12-31.*`: the Dec 31 fee runs behind the current fee bounds.
- `docs/upstream/vitest-before.log`, `vitest-after.log`: x402's own tests before and after the patch.

## Verify each headline number

| Claim | Check |
|---|---|
| Stock refuses: fee 945,965 vs ceiling 50,000, then `event_not_transfer` | `grep -n "Stock\|no fee ceiling" docs/evidence/demo-run.log`; same values in `demo-run.json` under `stock` and `stockAnyFee` |
| Wallets with limits or co-signers, ongoing payments: stock paid 0 of 2 (refused 2/2), PolicyPass paid 2/2, default settings | `docs/MATRIX.md`, rows `spending_limit` and `simple_threshold`, columns 2 and 5 |
| Tampered payments refused 5/5 by both | `grep -c "tamper.*REFUSE" docs/evidence/probe-stock.txt` and the PolicyPass probe files: 5 each |
| 1.9 XLM refused alone, paid with the passkey | `docs/evidence/approve-run.json`: `overLimit.refusal`, `withApproval.transaction` = `64d68818…`; open it on `https://stellar.expert/explorer/testnet/tx/<hash>` |
| 189 unmodified + 9 new x402 tests pass with the patch | `tail docs/upstream/vitest-before.log docs/upstream/vitest-after.log` |
| First payment costs 93–95% of 0.1 XLM (Dec 31 runs) | `node -p "require('./docs/evidence/demo-run-2026-12-31.json').policyPass.setupSponsored.feeStroops / 1e6"` (0.93); `grep "fee 9" docs/evidence/verify-cold-2026-12-31.log` (950,059) |
| Code written during the hackathon | `git log --reverse --format='%h %ad' | head -1`: `2157bfb`, Dec 30, 2026 |

## What's mocked

- Nothing in the payment path: live commands deploy OpenZeppelin `stellar-accounts` 0.8.0 contracts and settle real
  testnet transactions. `npm test` is offline unit tests on locally built transactions.
- Passkeys: `demo:approve` uses headless Chromium's virtual authenticator; the matrix uses a software P-256 key. Both
  are verified on chain by OpenZeppelin's WebAuthn verifier. No hardware key was tested.
- The browser demo (`site/`) runs the facilitator in the page with a throwaway key and skips the HTTP 402 round trip.
- The per-payer daily fee budget is in memory, per process. Not audited. See `docs/LIMITS.md`.

## Code map

`src/scheme.ts` (event rule `checkEvents`, fee policy `feeRefusal`, settle retry) · `src/server.ts` (facilitator) ·
`src/demo.ts`, `src/demo-approve.ts` · `src/cli.ts` (probe) · `src/matrix.ts` · `src/live.ts` (browser demo) ·
`contracts/` (OpenZeppelin wrappers and test fixtures) · `test/`.
