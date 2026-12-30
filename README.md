# PolicyPass

**An x402 facilitator for Stellar that lets smart accounts with policies pay.**

Stellar smart accounts are how you give an agent a bounded key. With OpenZeppelin's `stellar-accounts`, an account
owner adds a rule: this key may only call one token, only until a date, and only within a spending limit. x402 is how
agents pay for HTTP resources. On Stellar today the two don't meet:

- the stock `@x402/stellar` facilitator refuses any payment whose simulation emits an event other than the token
  transfer, and OpenZeppelin's `spending_limit` policy emits one on every payment (`event_not_transfer`);
- it sponsors at most 50,000 stroops of fees, and a payment through a policy costs more, because it pays rent for
  the policy's state (`fee_exceeds_maximum`).

So the account that is *safest* to hand an agent is the one that cannot pay. PolicyPass is the stock facilitator
with the event rule replaced and the fee ceiling replaced by a fee policy. It speaks the x402 facilitator HTTP
interface (`GET /supported`, `POST /verify`, `POST /settle`), so the unmodified x402 client, resource server
middleware and facilitator client work with it.

## Run it

Needs Node 22.18+. Everything runs on Stellar testnet, with throwaway keys from Friendbot.

```bash
npm install
npm test             # offline: the event rule and the fee policy
npm run demo         # about 3 minutes: deploys the contracts, sets up an account, pays; writes demo-run.json
npm run test:live    # about 2 minutes: tampered payments refused by /verify, over HTTP
FACILITATOR_SECRET=S... npm run facilitator    # serve it on :4021 (a funded testnet key; it pays the fees)
```

`site/` is a one-page explainer of the same run, deployed to GitHub Pages by `.github/workflows/site.yml`.

Point any x402 resource server at it with `new HTTPFacilitatorClient({ url: 'http://localhost:4021' })`. The fee
policy is set with `MAX_FEE_STROOPS`, `XLM_FEE_SHARE` and `DAILY_PAYER_BUDGET_STROOPS` (below).

## Live on testnet (`npm run demo`, Dec 30, 2026)

An OpenZeppelin smart account ([`CCN4KJQ3…`](https://stellar.expert/explorer/testnet/contract/CCN4KJQ3MWEK7SIMDDB3NHHRWYER3HQMGJSBJTEYLWLOMVJ7N5TPJWCA))
gives an agent key a rule on XLM with OpenZeppelin's stock `spending_limit`, 2 XLM a day
([rule](https://stellar.expert/explorer/testnet/tx/a86f4aeaccf0a4a021e634e944dd089f5ab4726c6e36ba6a6b1c46e8910474b5)).
The agent buys an HTTP resource for 0.1 XLM with the unmodified `@x402/fetch` client, behind the unmodified
`@x402/express` middleware.

| Facilitator | Result |
|---|---|
| stock `@x402/stellar` 2.35.0 | refused: `fee_exceeds_maximum` (848,425 stroops simulated, ceiling 50,000) |
| stock, fee ceiling removed | refused: `event_not_transfer` (the policy's event) |
| PolicyPass, default fee policy, first payment | refused (HTTP 402): the fee is over the 100,000-stroop default |
| PolicyPass, setup sponsored (bound raised to 1,000,000) | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/7078880fb1715ee3753d3183d4a88504d1a7b3dc08751978fc159377fa7ec518); fee 735,107 stroops |
| PolicyPass, default fee policy, second payment | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/25ff5ef44995d917a7491212fa856f2694adb5dc026fdfd74b6792bbdda30129); fee 76,319 stroops |

The first payment of a new rule writes the policy's state, so it costs about ten times more than the ones after it.
The whole run is in [`demo-run.json`](demo-run.json).

`npm run test:live` then sends tampered payments to `/verify` over HTTP. Each is refused: checked against a higher
amount (`wrong_amount`), against another payee (`wrong_recipient`), a transaction whose amount was changed after
signing (`simulation_failed`), and a payment whose policy emits a `transfer` event of its own
(`value_event_from_other_contract`, using a test-only policy in `contracts/loud-policy`). An honest payment from the
same account verifies.

## What changed, and why it is still safe

Verification still simulates the payer's signed transaction and keeps every stock check: one operation, an
`InvokeHostFunction` calling `transfer` on the required asset with the exact payee and amount; the facilitator is
neither the source, the payer nor in any auth entry; auth entries are address credentials with no sub-invocations,
the payer has signed, nothing is pending, and the signature expires within the payment's timeout. Settlement
re-verifies, re-signs and submits the transaction the stock way.

**The event rule** (`checkEvents` in `src/scheme.ts`):

- **Stock:** every contract event must be the token transfer.
- **PolicyPass:** the asset must emit exactly one event, the expected `transfer` (payer → payee, amount). Other
  contracts, such as the payer's policy and verifier contracts, may emit their own events, as long as none of them
  is a value event (`transfer`, `mint`, `burn`, `clawback`, `approve`, `set_admin`, `set_authorized`). A second
  transfer, an approval, or any other token moving in the same transaction is still refused.

The transaction's only operation is the asset's `transfer`, so the only other code that runs is the payer account's
own authorization (`__check_auth`) and the contracts it calls; the facilitator never authorizes anything. If that
code moved any token, the token's own value event would show up, and the payment would be refused.

**The fee policy** (`feeRefusal` in `src/scheme.ts`). The facilitator pays every fee, so an open ceiling would let
a payer make it spend more on fees than the payment is worth. All three bounds apply:

| Bound | Default | Env |
|---|---|---|
| fee of one payment | 100,000 stroops (0.01 XLM) | `MAX_FEE_STROOPS` |
| fee as a share of an XLM payment | 0.5 (half its value) | `XLM_FEE_SHARE` |
| fees one payer may cost per UTC day | 1,000,000 stroops (0.1 XLM) | `DAILY_PAYER_BUDGET_STROOPS` |

The trade-off: the defaults let a rule's ongoing payments through (76,319 stroops above) but refuse its first one,
which writes the policy's state (about 735,000 stroops). An operator who wants new rules to pay from the first call
raises `MAX_FEE_STROOPS` and accepts sponsoring that setup; one who doesn't leaves the default, and the account owner
pays that first write some other way. The share bound applies only to XLM payments, because for other assets the
facilitator has no price. The daily budget is counted in memory, per process, after settlement: concurrent payments
from one payer can each pass before either is counted, and a restart resets it. A production deployment needs a
shared store with reservations.

## Limits

- **It replaces private methods.** `validateSimulationEvents` and `_verify` are private in `@x402/stellar`'s
  typings. The version is pinned to 2.35.0, and a test fails if the stock facilitator stops calling them. The right
  fix is upstream: a configurable event rule and fee policy in the stock facilitator.
- Each verified payment that later fails on chain still costs its fee.
- Testnet only. Not audited.

## Prior work and dependencies

Built during Stellar Hacks: Full Orbit (Dec 2026).

- **OpenZeppelin `stellar-accounts` 0.8.0 (MIT):** the smart account, Ed25519 verifier and `spending_limit` policy in
  `contracts/` are OpenZeppelin's code, unchanged, wrapped as deployable contracts. `npm run demo` deploys fresh copies
  on each run. `contracts/loud-policy` is a test fixture written for this repo.
- **x402 packages (Apache-2.0):** the facilitator extends `@x402/stellar` 2.35.0's `exact` scheme; the demo uses the
  unmodified `@x402/core`, `@x402/express`, `@x402/fetch` and `@x402/stellar` client and server.
- `@stellar/stellar-sdk` 17.5.0, Express 5.

See NOTICE.
