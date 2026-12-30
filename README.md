# PolicyPass

**An x402 facilitator for Stellar that lets smart accounts with policies pay.**

Stellar's smart accounts are how you give an agent a bounded key: OpenZeppelin's `stellar-accounts` lets an account
owner add a rule that a key may only call one token, only until a date, and only within a spending limit. x402 is
how agents pay for HTTP resources. On Stellar today the two don't meet: the stock `@x402/stellar` facilitator refuses
any payment whose simulation emits an event other than the token transfer, and OpenZeppelin's `spending_limit`
policy emits one on every payment. It also caps the fee it will sponsor at 50,000 stroops, and a smart account's
payment costs more than that (rent for the policy's state). So the account that is *safest* to hand an agent is the
one that cannot pay.

PolicyPass is the stock facilitator with exactly one rule changed and a fee ceiling that leaves room for rent. It speaks
the x402 facilitator HTTP interface (`GET /supported`, `POST /verify`, `POST /settle`), so the unmodified x402 client,
resource server middleware and facilitator client work with it.

## Live on testnet (from `npm run demo`, Dec 30, 2026)

An OpenZeppelin smart account ([`CDWRLSSY…`](https://stellar.expert/explorer/testnet/contract/CDWRLSSYP6UDSHFB3DZWQUCLP25TLXWEBM5ZFDDLZTUPQ5FW3RN7MVO3))
gives an agent key a rule on XLM with OpenZeppelin's stock `spending_limit`, 2 XLM a day
([rule tx](https://stellar.expert/explorer/testnet/tx/39e97bf39e0a16fd2116872f690581266794c462d78fa2b921814516b205ec31)).
The agent then buys an HTTP resource for 0.1 XLM with the unmodified `@x402/fetch` client, behind the unmodified
`@x402/express` middleware.

| Facilitator | Result |
|---|---|
| stock `@x402/stellar` 2.35.0 | refused: `fee_exceeds_maximum` (847,534 stroops simulated, ceiling 50,000) |
| stock, with the fee ceiling removed | refused: `event_not_transfer` (the policy's event) |
| PolicyPass, first payment | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/a871fe1a77d74b9ffbe2e620fce7c510845ea77374ab2799b81435855799471e); fee 734,331 stroops (the policy's first state write) |
| PolicyPass, second payment | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/a7c28b19308f05e9674bea565bec0d287de76256328f5095e496c4971a26b055); fee 76,252 stroops, still above the stock ceiling |

The full run is in [`demo-run.json`](demo-run.json).

## Run it

Needs Node 22.18+. Everything runs against Stellar testnet with throwaway keys from Friendbot.

```bash
npm install
npm test            # the event rule, offline
npm run demo        # deploys the contracts, sets up the account, pays twice; writes demo-run.json
FACILITATOR_SECRET=S... npm run facilitator   # serve it on :4021 (a funded testnet key; it pays the fees)
```

Point any x402 resource server at it with `new HTTPFacilitatorClient({ url: 'http://localhost:4021' })`.

## What changed, and why it is still safe

Verification still simulates the payer's signed transaction and keeps every stock check: one operation, an
`InvokeHostFunction` calling `transfer` on the required asset with the exact payee and amount; the facilitator is
neither the source, the payer nor in any auth entry; auth entries are address credentials with no sub-invocations,
the payer has signed, nothing is pending, and the signature expires within the payment's timeout. Settlement
re-signs and submits the transaction the stock way.

The one rule replaced is the event check (`src/scheme.ts`):

- **Stock:** every contract event must be the token transfer.
- **PolicyPass:** the asset must emit exactly one event, the expected `transfer` (payer → payee, amount). Other
  contracts, such as the payer's policy and verifier contracts, may emit their own events, as long as none of them
  is a value event (`transfer`, `mint`, `burn`, `clawback`, `approve`, `set_admin`, `set_authorized`). So a second
  transfer, an approval, or any other token moving in the same transaction is still refused.

Why the relaxation doesn't let more money move: the transaction's only operation is the asset's `transfer`, so the
only other code that runs is the payer account's own authorization (`__check_auth`) and the contracts it calls, and
the facilitator never authorizes anything. If that code moved any token, the token's own value event would show up
and the payment would be refused. The unit tests (`test/scheme.test.ts`) cover each refusal.

The fee ceiling defaults to 1,000,000 stroops (0.1 XLM) instead of 50,000: a smart account's payment pays rent for
its policy's state, and the facilitator sponsors it.

## Limits

- **The facilitator pays the rent.** The first payment from a new rule cost 734,331 stroops, about 0.073 XLM, to move
  0.1 XLM. That's fine for a demo and expensive at scale; a production facilitator needs a price for sponsorship or a
  per-payer budget. Each verified payment that later fails on chain still costs its fee.
- **It replaces a private method.** `validateSimulationEvents` is private in `@x402/stellar`'s typings; the version is
  pinned to 2.35.0 and a test fails if the stock facilitator stops calling it. The right fix is upstream: a
  configurable event rule in the stock facilitator.
- **Testnet only.** Not audited.

## Prior work and dependencies

Built during Stellar Hacks: Full Orbit (Dec 2026). The contracts in `contracts/` are OpenZeppelin's
`stellar-accounts` 0.8.0 (MIT), unchanged, wrapped as deployable contracts; `npm run demo` deploys fresh copies on
each run. The facilitator extends `@x402/stellar` 2.35.0 (Apache-2.0). See NOTICE.
