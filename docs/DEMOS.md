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
