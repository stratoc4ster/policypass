# Run it and the two demos

## Run it

Needs Node 22.18+ and network access to Stellar testnet. Everything runs with throwaway Friendbot keys; no account,
key or config is needed for `npm test`, `npm run matrix` or `npm run demo`.

```bash
npm ci
npm run verify                                 # 1–2 min (51–80 s): typecheck, npm test, cargo test (if installed), live demo, PASS/FAIL table
npm test                                       # offline, 4 s: event rule, fee policy, every refusal path, passkey signer
                                               #   (npm test lists 6 live tests as skipped; npm run test:live runs them)
npm run demo                                   # 44–47 s: an agent pays an x402 paywall from a spending-limit wallet
                                               #   (writes .policypass/demo-run.json; --record refreshes the committed one)
npm run demo:approve                           # 51–53 s: over the limit, the owner approves with a passkey (needs Chromium:
                                               #   npx playwright-core install chromium-headless-shell, once)
npm run matrix                                 # ~10 min: the table in [MATRIX.md](MATRIX.md), written to docs/evidence/
npm run site                                   # builds the live browser demo into site/ (src/live.ts -> site/live.js)
npm run test:site                              # 49–57 s: that demo end to end in headless Chromium on testnet

# Contract tests (Rust 1.100.1, pinned in rust-toolchain.toml): each policy's allow and deny path through the
# account's real __check_auth with a real Ed25519 signature.
cargo test

# A facilitator needs a funded testnet key, because it pays the fees. With the stellar CLI (tested with 30.0.1):
stellar keys generate pp --network testnet --fund
export FACILITATOR_SECRET=$(stellar keys secret pp)
npm run facilitator                            # PolicyPass on :4021 (npm run facilitator -- --stock: the stock one)
npm run probe -- http://localhost:4021         # ~4 min: probe it, or any facilitator (--settle to settle honest payments)
```

Or with Docker: `docker build -t policypass . && docker run -p 4021:4021 -e FACILITATOR_SECRET policypass`. Point any x402 resource server at it with
`new HTTPFacilitatorClient({ url: 'http://localhost:4021' })`.

## The x402 HTTP flow end to end (`npm run demo`)

One command, no keys or config, 44 to 47 seconds on testnet (Dec 31 runs). An OpenZeppelin smart account
([`CBEX4CIJ…`](https://stellar.expert/explorer/testnet/contract/CBEX4CIJROCSGPUZECOXAYVOKF5R3VAD22YU3RQ2LVDRG3D3GGSQTFRL)) gives an agent key a rule on XLM with
OpenZeppelin's stock `spending_limit`, 2 XLM a day ([rule](https://stellar.expert/explorer/testnet/tx/fa0036d98b7f9193bb1f0dd0ceb58338565c88081857a6c020819f885ec97483)). The agent buys HTTP resources with the
unmodified `@x402/fetch` client, behind the unmodified `@x402/express` middleware.

| Step | Result |
|---|---|
| 0.1 XLM, stock `@x402/stellar` 2.35.0 | refused: `fee_exceeds_maximum` (945,965 stroops simulated, ceiling 50,000) |
| 0.1 XLM, stock, fee ceiling removed | refused: `event_not_transfer` (the policy's event) |
| 0.1 XLM, PolicyPass, default fee policy, first payment | refused (HTTP 402): the fee is over the default per-payment bound (100,000 stroops then) |
| 0.1 XLM, PolicyPass, [setup sponsored](FEES.md#setup-sponsored) | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/d1fa67683a9b92ecd83f33ee89a28bee97647ef8ec336828236b5b66813607f2); fee 819,922 stroops |
| 0.1 XLM, PolicyPass, default fee policy, second payment | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/8201762cff458373e0083840b6a5745af42ea0a077fdb9e0bbc2f1f2c1cd45b3); fee 83,622 stroops |
| 1.9 XLM, with 0.2 of the 2 XLM spent today | not paid: the account's `spending_limit` refuses to authorize it, so the client can't build the payment (`Error(Auth, InvalidAction)` in simulation) |
| 1.7 XLM, a moment later (control: fits under the limit) | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/93456606970d0a4ca6aada4965a312271752d905ecf72bec1bbde74fc7c8f8f5); fee 83,526 stroops |

The last two rows are the point of a policy wallet: the agent pays x402 from it, and the owner's limit still holds.
The account holds 4.8 XLM at that moment, so the balance is not what stops the 1.9 XLM payment; the 1.7 XLM control
shows the line is the limit. The run is in [`demo-run.json`](../demo-run.json), and its console output in
[`docs/evidence/demo-run.log`](evidence/demo-run.log), printed by the code at `7833f95`; the paywall has since
moved to `src/paywall.ts` and answers with a different body (`{"resource":…}`).
[`docs/evidence/demo-rerun.log`](evidence/demo-rerun.log) is the current code's run (Dec 31, 00:02 CST): same
outcome in every step.

## Over the limit, the owner approves (`npm run demo:approve`)

One command, 51 to 53 seconds on testnet in Dec 31 runs (plus a one-time `npx playwright-core install chromium-headless-shell`). An
OpenZeppelin smart account ([`CBNBJT6Y…`](https://stellar.expert/explorer/testnet/contract/CBNBJT6YK73IFZV7OOJ3347XGS2UPCUSOQEI3YA7SVXMTFIKTSS54RLI)) has two rules
on XLM, both OpenZeppelin's stock code:

- rule 1, the agent's key alone, with `spending_limit` 2 XLM a day ([tx](https://stellar.expert/explorer/testnet/tx/59bfc884abeabc2778b419855a398f096d1f84c62092ae7156e4079c67358af8));
- rule 2, the agent's key and the owner's passkey, no policy, so both must sign ([tx](https://stellar.expert/explorer/testnet/tx/63a71cf16b86647bb3c529b505cb7b261456cd9edf945350159b028491da7e6c)).

The owner's passkey is registered and used through the browser's own `navigator.credentials.create` and `.get` in
headless Chromium with a virtual WebAuthn authenticator (`src/browser-passkey.ts`). The browser builds
`authenticatorData` and `clientDataJSON` and the authenticator signs them; OpenZeppelin's webauthn verifier checks the
assertion on chain. Every payment goes through the unmodified x402 client and middleware and the PolicyPass
facilitator with [setup sponsored](FEES.md#setup-sponsored).

| Step | Result |
|---|---|
| agent alone, 0.5 XLM | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/a7881b6b8b9f598812b6802253a269035522c10b035402afa8986d99cc3a222a); fee 809,469 stroops (the rule's first payment) |
| agent alone, 1.9 XLM (0.5 + 1.9 is over 2 XLM) | not paid: the account's `spending_limit` refuses to authorize it, so the client can't build the payment |
| agent + owner passkey, 1.9 XLM | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/64d68818cc4a37098de47ac1d633003ae26bd566414b943ff07aa5352bd9d1ac); fee 433,529 stroops, through rule 2 |

The approved transaction's auth entry names rule 2 and carries two signatures, the agent's Ed25519 and the
passkey's WebAuthn assertion. The run is in [`approve-run.json`](evidence/approve-run.json) and
[`approve-run.log`](evidence/approve-run.log). Tests: `contracts/webauthn-verifier/tests/chromium.rs` verifies two
recorded Chromium assertions with the verifier contract (one with the extra key Chrome sometimes adds to
`clientDataJSON`) and refuses one for another payload; `contracts/account/tests/policies.rs` checks the approval rule:
over the limit the agent alone is refused, and the owner's co-signature lets the same payment through.

`npm run test:live` then sends tampered payments to `/verify` over HTTP. Each is refused: checked against a higher
amount (`wrong_amount`), against another payee (`wrong_recipient`), a transaction whose amount was changed after
signing (`simulation_failed`), and a payment whose policy emits a `transfer` event of its own
(`value_event_from_other_contract`, using a test-only policy in `contracts/loud-policy`). An honest payment from the
same account verifies.

## Expected output, in full

`npm run verify` ends with (transaction links left out; without Rust the cargo row says SKIP):

```text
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
3. the owner approves the 1.9 XLM purchase with the passkey (a WebAuthn get in Chromium)
   agent + owner passkey, 1.9 XLM: HTTP 200 {"resource":"/item-1.9","note":"paid for over x402"}
```

Times are ranges from Dec 31, 2026 runs on macOS arm64 ([`timings-2026-12-31.txt`](evidence/timings-2026-12-31.txt));
transaction hashes differ on every run.

## How it works, step by step

1. The agent's smart wallet (OpenZeppelin `stellar-accounts` 0.8.0) signs the x402 payment through a rule: the agent's
   key alone under a `spending_limit`, or the agent plus the owner's passkey for an over-limit purchase.
2. The wallet's `__check_auth` runs the rule's policy. Over the limit, it refuses, and nothing can be paid.
3. The policy emits its own event, and the payment simulates above the stock fixed fee ceiling, so the stock
   facilitator refuses it on both counts: `event_not_transfer` and `fee_exceeds_maximum`.
4. PolicyPass accepts the policy's own events but still refuses any second token movement, and replaces the fixed
   ceiling with a fee policy. Every other stock check stays ([details](FEES.md)).

In the matrix (testnet, Dec 30), wallet by wallet: ongoing payments from wallets with a policy (spending limit, 2-of-2
multisig) were refused 2 of 2 by stock `@x402/stellar` 2.35.0 and paid 2 of 2 by PolicyPass with default settings;
both refused the five kinds of tampered payment 5 of 5 ([matrix](MATRIX.md)). PolicyPass is a fix anyone can adopt,
not a fork: run the facilitator as is, or apply the [patch](upstream/) to `@x402/stellar`; it passes x402's own 189
unmodified tests plus 9 new ones.

## Verify each headline number

| Claim | Check |
|---|---|
| Stock refuses: fee 945,965 vs ceiling 50,000, then `event_not_transfer` | `grep -n "Stock\|no fee ceiling" docs/evidence/demo-run.log`; same values in `demo-run.json` under `stock` and `stockAnyFee` |
| Wallets with limits or co-signers, ongoing payments: stock paid 0 of 2 (refused 2/2), PolicyPass paid 2/2, default settings | `docs/MATRIX.md`, rows `spending_limit` and `simple_threshold`, columns 2 and 5 |
| Tampered payments refused 5/5 by both | `grep -c "tamper.*REFUSE" docs/evidence/probe-stock.txt` and the PolicyPass probe files: 5 each |
| 1.9 XLM refused alone, paid with the passkey | `docs/evidence/approve-run.json`: `overLimit.refusal`, `withApproval.transaction` = `64d68818…`; open it on `https://stellar.expert/explorer/testnet/tx/<hash>` |
| 189 unmodified + 9 new x402 tests pass with the patch | `tail docs/upstream/vitest-before.log docs/upstream/vitest-after.log` |
| First payment costs 93–95% of 0.1 XLM (Dec 31 runs) | `node -p "require('./docs/evidence/demo-run-2026-12-31.json').policyPass.setupSponsored.feeStroops / 1e6"` (0.93); `grep "fee 9" docs/evidence/verify-cold-2026-12-31.log` (950,059) |
| Code written during the hackathon | `git log --reverse --format='%h %ad' \| head -1`: `2157bfb`, Dec 30, 2026 |

## Code map

`src/scheme.ts` (event rule `checkEvents`, fee policy `feeRefusal`, settle retry) · `src/server.ts` (facilitator) ·
`src/demo.ts`, `src/demo-approve.ts` · `src/cli.ts` (probe) · `src/matrix.ts` · `src/live.ts` (browser demo) ·
`contracts/` (OpenZeppelin wrappers and test fixtures) · `test/`.
