# PolicyPass

**Every Stellar smart wallet can pay x402.** PolicyPass is an x402 facilitator for Stellar, plus `policypass probe`, a
kit that checks any facilitator against every kind of smart wallet and a set of tampered payments.

Agents should pay from smart accounts: a passkey, a multisig, a spending limit, keys that can't drain the account.
The stock `@x402/stellar` facilitator refuses most of those payments, so the safest wallets are the ones that can't pay.

## The support matrix, live on Stellar testnet

`npm run matrix` (Dec 30, 2026): one set of wallets, each paying 0.1 XLM, sent over HTTP to the stock facilitator
and to PolicyPass, and settled when accepted. A wallet's *first payment* through a new rule costs far more than its
*next* ones, so both are shown. Every link is a settled transaction; every refusal is the facilitator's own reason
(fee in stroops).

| Payment | Stock, first payment | Stock, next payment | PolicyPass, first payment (setup sponsored) | PolicyPass default policy, next payment |
|---|---|---|---|---|
| classic account (G..., ed25519) | paid [3c0ffb94…](https://stellar.expert/explorer/testnet/tx/3c0ffb9421d5e42b1397308377afaf951f4f002bdade6a0491a6eff3a21b6ad2), fee 10,415 | paid [dc57ca87…](https://stellar.expert/explorer/testnet/tx/dc57ca87b75aa485f15f3324819532d46fef551c782bd824ce2eac5904809d91), fee 10,415 | paid [c52860c6…](https://stellar.expert/explorer/testnet/tx/c52860c6c4d289ce6afaeeb94bf7c0031bfb639c2a4fad294cdd219edd45d946), fee 10,415 | paid [57dbeb4e…](https://stellar.expert/explorer/testnet/tx/57dbeb4ead1d4945746ab142071bda2979874f295da96d8ed2f219f5eb2fbd8c), fee 10,415 |
| smart account, ed25519 signer | refused: `fee_exceeds_maximum` (436,021) | paid [2e0bc998…](https://stellar.expert/explorer/testnet/tx/2e0bc99846ce3fa25f59ce0c5baaed9117d5038842d6c957206b523dd12d7a15), fee 11,117 | paid [09ed414b…](https://stellar.expert/explorer/testnet/tx/09ed414b7d4f9ec7d70e1e643154bee105b26579dad311dac1699f8981242766), fee 376,195 | paid [36b6c1d8…](https://stellar.expert/explorer/testnet/tx/36b6c1d804bdce645ec5997f9ce43a2b5f3a41c4074d1eccd15ebb5bf829c9cc), fee 11,117 |
| smart account, ed25519 + spending_limit policy | refused: `fee_exceeds_maximum` (93,999) | refused: `fee_exceeds_maximum` (94,187) | paid [18c8c7f9…](https://stellar.expert/explorer/testnet/tx/18c8c7f99de968759706e3e0e29982af071e31d63d107886323447ff2c30736d), fee 79,084 | paid [fb28605d…](https://stellar.expert/explorer/testnet/tx/fb28605d44a338339bed32f2ae15a2d423488799f2412e2ea87ae21dd39bfc08), fee 79,222 |
| smart account, passkey (WebAuthn secp256r1) signer | refused: `fee_exceeds_maximum` (463,102) | paid [d25dc9eb…](https://stellar.expert/explorer/testnet/tx/d25dc9eb9938bc68eaa3e690aeece6820be1dba8198be9775041428a90c2044c), fee 12,674 | paid [1286c8ef…](https://stellar.expert/explorer/testnet/tx/1286c8ef2c5e899d9321136ddfc090d4a3ce25862c1d5b986fd7e54a93d7d830), fee 399,948 | paid [807afa77…](https://stellar.expert/explorer/testnet/tx/807afa779ee4f2e5a94a36296380c961d4f0edee501c4609de27cadcf6cd18ab), fee 12,674 |
| smart account, 2-of-2 multisig (simple_threshold) | refused: `fee_exceeds_maximum` (875,242) | refused: `event_not_transfer` | paid [d118de1d…](https://stellar.expert/explorer/testnet/tx/d118de1d8b8a2c30774e117036594a5a52220948339ab3330d0d14f867588353), fee 758,371 | paid [badafb4a…](https://stellar.expert/explorer/testnet/tx/badafb4a2f08856a59b2a8fb13f1c61284dcd4ea5b1f51ce90ca17fadb83b8b2), fee 14,612 |
| smart account deployed as a CAP-85 external ref * | refused: `fee_exceeds_maximum` (402,131) | paid [9f8b5bb8…](https://stellar.expert/explorer/testnet/tx/9f8b5bb893c987dce5e935ff8adef524aa9b1baba0d4088e55117c58e4429257), fee 11,269 | paid [282527a1…](https://stellar.expert/explorer/testnet/tx/282527a16922ca853fccd47d07ea66aaa7e46a0130f38fd2218ee45803affc74), fee 346,747 | paid [f6693770…](https://stellar.expert/explorer/testnet/tx/f6693770a1a93e588f8350d26e4b81dcb35e347ea28ef48aa1736c19edba3c22), fee 11,269 |
| checked against a higher amount | refused: `wrong_amount` | refused: `wrong_amount` | refused: `wrong_amount` | refused: `wrong_amount` |
| checked against another payee | refused: `wrong_recipient` | refused: `wrong_recipient` | refused: `wrong_recipient` | refused: `wrong_recipient` |
| amount changed after the payer signed | refused: `simulation_failed` | refused: `simulation_failed` | refused: `simulation_failed` | refused: `simulation_failed` |
| a policy emits its own transfer event | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` | refused: `value_event_from_other_contract` | refused: `fee_exceeds_maximum` |
| a policy writes 32 KiB per payment (fee griefing) | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` |

- **Stock `@x402/stellar` 2.35.0** pays a plain smart account's ongoing payments, but refuses every smart wallet's first
  payment (over its fixed 50,000-stroop fee ceiling) and every payment through a policy: a spending limit costs
  ~94,000 stroops each time, and the multisig policy emits an event, which it never allows.
- **PolicyPass** pays all six, first and next payments, and refuses all five tampered payments. With its default fee
  policy it refuses first payments on fee, as designed; an operator who sponsors setup raises the bound (column 3).
- **\*CAP-85.** The account's code is an external reference managed by another contract (`contracts/fleet`;
  [`matrix.json`](docs/evidence/matrix.json) records `external_ref` read from the ledger). The facilitator side
  works unchanged. The unmodified x402 *client* can't build its payment yet: RPC v30.0.1 simulation fails with
  `HostError: Error(Context, InternalError)` in recording-mode auth, a host bug fixed in rs-soroban-env on Dec 15, 2026
  ([#1783](https://github.com/stellar/rs-soroban-env/pull/1783)) and not yet in a release. The probe signs the auth
  entry before simulating (`presignedPayload` in `src/probe.ts`), which works today.
- **Passkey.** A P-256 key in software answers the WebAuthn `get` ceremony (`passkeySigner` in `src/wallets.ts`),
  checked on chain by OpenZeppelin's webauthn verifier; no hardware authenticator was used.

Logs and full probe outputs: [`docs/evidence/`](docs/evidence/).

## Run it

Needs Node 22.18+. Everything runs on Stellar testnet with throwaway Friendbot keys.

```bash
npm install
npm run matrix                                 # ~10 min: the table above, written to docs/evidence/
npm run probe -- http://localhost:4021         # ~4 min: probe any facilitator (--settle to settle honest payments)
FACILITATOR_SECRET=S... npm run facilitator    # serve PolicyPass on :4021 (add -- --stock for the stock one)
npm test                                       # offline: event rule, fee policy, passkey signer
```

Or with Docker: `docker build -t policypass . && docker run -p 4021:4021 -e FACILITATOR_SECRET=S... policypass`.
The facilitator needs a funded testnet key: it pays the fees. Point any x402 resource server at it with
`new HTTPFacilitatorClient({ url: 'http://localhost:4021' })`.

## `policypass probe <facilitator-url>`

A conformance kit for any x402 facilitator on Stellar. It deploys its own wallets, then posts each payment to the
facilitator's `/verify` (and honest ones to `/settle` with `--settle`), and prints a pass/refuse matrix. It exits 1 if
the facilitator accepts any tampered payment.

| Honest (should pass) | Tampered (should be refused) |
|---|---|
| classic G account | checked against a higher amount |
| smart account, Ed25519 signer | checked against another payee |
| smart account + OpenZeppelin `spending_limit` | amount changed after the payer signed |
| smart account, passkey (WebAuthn) signer | a policy emits a `transfer` event of its own (`contracts/loud-policy`) |
| smart account, 2-of-2 multisig (`simple_threshold`) | a policy writes 32 KiB per payment, fee griefing (`contracts/heavy-policy`) |
| CAP-85 smart account | |

Its output against the stock facilitator and PolicyPass is committed in [`docs/evidence/`](docs/evidence/)
(`probe-*.txt`).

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

The trade-off: the defaults let every wallet's ongoing payments through (11,000 to 80,000 stroops in the matrix) but
refuse a new rule's first payment, which pays rent on the rule's state (350,000 to 760,000 stroops): OpenZeppelin's
smart account extends every entry it reads to 30 days, and a spending limit also writes its first record. An operator who wants new rules to pay from the first call
raises `MAX_FEE_STROOPS` and accepts sponsoring that setup; one who doesn't leaves the default, and the account owner
pays that first write some other way. The share bound applies only to XLM payments, because for other assets the
facilitator has no price. The daily budget is counted in memory, per process, after settlement: concurrent payments
from one payer can each pass before either is counted, and a restart resets it. A production deployment needs a
shared store with reservations.

## The x402 HTTP flow end to end (`npm run demo`)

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

## The lasting fix: upstream

PolicyPass overrides two methods that are private in `@x402/stellar`'s typings. A draft patch (not filed) makes the
event rule and the fee policy public constructor options of the stock facilitator, with today's behaviour as the
default: [`docs/drafts/UPSTREAM_PATCH.md`](docs/drafts/UPSTREAM_PATCH.md). It applies to the upstream source at
version 2.35.0, and the upstream unit tests pass with it.

## Limits

- **It replaces private methods.** `validateSimulationEvents` and `_verify` are private in `@x402/stellar`'s
  typings. The version is pinned to 2.35.0, and a test fails if the stock facilitator stops calling them. The upstream
  patch above removes the need.
- **First payments are expensive**, and the facilitator pays them. The default policy refuses them; sponsoring them
  is an operator decision with a per-payer daily budget as the backstop.
- The daily budget is counted in memory, per process, after settlement: concurrent payments from one payer can each
  pass before either is counted, and a restart resets it. Production needs a shared store with reservations.
- CAP-85 accounts need the presigned client path until RPC ships the Dec 15 host fix. The passkey is a software key.
- Each verified payment that later fails on chain still costs its fee.
- Testnet only. Not audited.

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
