# PolicyPass

**Stellar smart wallets with spending rules can pay x402.** An agent holding a Stellar smart wallet can pay for web
resources over x402 while the owner's spending rules, enforced on chain by the wallet's own contract, still hold, and
the owner can approve a purchase over the limit with a passkey. The stock x402 facilitator for Stellar refuses these
wallets; PolicyPass is a facilitator that accepts them.

![Recorded run of npm run demo:approve on Stellar testnet: the agent pays 0.5 XLM alone (HTTP 200), a 1.9 XLM purchase over its 2 XLM daily limit is not paid, then the owner approves with a passkey and the same 1.9 XLM purchase is paid (HTTP 200).](docs/media/demo-approve.gif)

| 0.1 XLM payments on testnet ([matrix](#the-support-matrix-live-on-stellar-testnet)) | stock `@x402/stellar` 2.35.0 | PolicyPass, default settings |
|---|---|---|
| smart wallet with a plain signer (Ed25519, passkey, CAP-85)¹ | paid, 3 of 3 | paid, 3 of 3 |
| smart wallet with a policy (spending limit, 2-of-2 multisig)¹ | refused, 2 of 2 | paid, 2 of 2 |
| tampered payment (5 kinds) | refused, 5 of 5 | refused, 5 of 5 |

¹ After the wallet's first payment through the rule, which costs more; see [setup sponsored](#setup-sponsored).

- [`npm run demo`](#the-x402-http-flow-end-to-end-npm-run-demo): with a 2 XLM daily `spending_limit`, the wallet
  refuses a 1.9 XLM purchase that would break the limit and pays a 1.7 XLM one.
- [`npm run demo:approve`](#over-the-limit-the-owner-approves-npm-run-demoapprove) (the GIF): the agent pays 0.5 XLM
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

**Evidence.** The matrix run is in [`matrix.json`](docs/evidence/matrix.json); a re-run from a fresh clone the same
evening (Dec 30, 2026, 20:29 CST) had the same outcome and reason in all 55 cells, with settled fees 0 to 4.7% higher
([`rerun-2026-12-30/`](docs/evidence/rerun-2026-12-30/)). `npm test` and `cargo test` run in CI. What was and wasn't
tested is under [Limits](#limits).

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

Testnet can drop a submission: the facilitator then settles once more and prints `retrying once` with the network's
reason, and `npm run verify` re-runs a failed live step once and says so in its table.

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

## The support matrix, live on Stellar testnet

`npm run matrix` (Dec 30, 2026, 14:56 CST): one set of wallets, each paying 0.1 XLM, sent over HTTP to the stock
facilitator and to PolicyPass, and settled when accepted. First and next payments are shown apart
([why](#setup-sponsored)). Every link is a settled transaction; every refusal is the facilitator's own reason (fee in
stroops).

Columns: (1) stock, first payment; (2) stock, next payment; (3) PolicyPass with its default fee policy, the same first
payments, verified only; (4) PolicyPass with [setup sponsored](#setup-sponsored), first payments, settled; (5)
PolicyPass with its default fee policy, next payments. Every first payment is a true first: nothing was paid through
that rule before.

- **Matrix** (`npm run matrix`, [`matrix.json`](docs/evidence/matrix.json)): the stock facilitator
  accepts 1/6 wallets' first payments and 4/6 of their next ones. PolicyPass
  accepts 6/6 next payments under its default fee policy and 6/6 first payments with setup sponsored; under the
  default policy it refuses 5/6 first payments on fee, by design. Both refuse 5/5 tampered payments.

| Payment | Stock, first payment | Stock, next payment | PolicyPass default policy, first payment (verify only) | PolicyPass, first payment (setup sponsored) | PolicyPass default policy, next payment |
|---|---|---|---|---|---|
| classic account (G..., ed25519) | paid [24943433…](https://stellar.expert/explorer/testnet/tx/249434333c2f33609be057ec5d9ba1a1b9877e23873451b64152e61ebe77538a), fee 10,415 | paid [cde596e5…](https://stellar.expert/explorer/testnet/tx/cde596e5153aede7b8152612891552e98568a2fdff3105b220c11706c96621ec), fee 10,415 | verified | paid [52c4ce2e…](https://stellar.expert/explorer/testnet/tx/52c4ce2ef501a04a1b3747a5f0d72250c274c6b11d6206712d4aaf626178e1e1), fee 10,415 | paid [5fb56639…](https://stellar.expert/explorer/testnet/tx/5fb5663964aaa39a79a83c37d0a8d5ea629e3d3cc0d7637b5edd22cec6b1212f), fee 10,415 |
| smart account, ed25519 signer | refused: `fee_exceeds_maximum` (445,744) | paid [cb8b5103…](https://stellar.expert/explorer/testnet/tx/cb8b5103a74958dd94ccd36bd4cc27d65d9115f7d7de3d4a8ef8db2047b1401f), fee 11,118 | refused: `fee_exceeds_maximum` (445,745) | paid [648449c1…](https://stellar.expert/explorer/testnet/tx/648449c1e3fb37954473f4be537e24a83a97d23f076156d9759401c22818d36f), fee 384,649 | paid [ec6012c8…](https://stellar.expert/explorer/testnet/tx/ec6012c87bd689797edf115485d9adce226d5c092784ac8e8039735212930c86), fee 11,118 |
| smart account, ed25519 + spending_limit policy | refused: `fee_exceeds_maximum` (902,553) | refused: `fee_exceeds_maximum` (95,762) | refused: `fee_exceeds_maximum` (902,556) | paid [8fa2599e…](https://stellar.expert/explorer/testnet/tx/8fa2599ef20aaa272d0f944c485285e25218cfae618e4d5b40415d2f1824ac5a), fee 782,183 | paid [ef0b35f4…](https://stellar.expert/explorer/testnet/tx/ef0b35f4b6eae4663b264b62ba421e05b5eadf25c7dbb9537f91d087b9aecf56), fee 80,586 |
| smart account, passkey (WebAuthn secp256r1) signer | refused: `fee_exceeds_maximum` (476,321) | paid [598864fb…](https://stellar.expert/explorer/testnet/tx/598864fb9b22649c389e2f4aa7d44ff480a12d328da91ae5f2109108f806007c), fee 12,675 | refused: `fee_exceeds_maximum` (476,323) | paid [83c72ee6…](https://stellar.expert/explorer/testnet/tx/83c72ee673be4fa25535d270e848029553f0894b8918893fa6652e647cb9c5ae), fee 411,442 | paid [7724dd21…](https://stellar.expert/explorer/testnet/tx/7724dd21b7392a75c481f7e049ce70e4ecc7ce634cc4b2675694d2a47a900c5f), fee 12,675 |
| smart account, 2-of-2 multisig (simple_threshold) | refused: `fee_exceeds_maximum` (895,013) | refused: `event_not_transfer` | refused: `fee_exceeds_maximum` (895,017) | paid [349022b2…](https://stellar.expert/explorer/testnet/tx/349022b2553af472e1febd3a8e82e2ed028ffa83ad1b0f6fe271c4b12a56d172), fee 775,565 | paid [54265bd6…](https://stellar.expert/explorer/testnet/tx/54265bd61e70b2a88119221aa27a6a727c3c278fcde4c7757a2ea8e29af39c02), fee 14,613 |
| smart account deployed as a CAP-85 external ref * | refused: `fee_exceeds_maximum` (411,060) | paid [276e0a7c…](https://stellar.expert/explorer/testnet/tx/276e0a7c3d2d0d220ff1aa0d488341ab0fbc1d9c20c44c3fe7f57c03e7e74b1a), fee 11,271 | refused: `fee_exceeds_maximum` (411,062) | paid [e64e988f…](https://stellar.expert/explorer/testnet/tx/e64e988fd450ed015d4683e2ce3e5f8763d0b46edce664b6034a2b5995ca5d65), fee 354,512 | paid [8f8f22bf…](https://stellar.expert/explorer/testnet/tx/8f8f22bfbb5b8b8ce97d5281b28226edbe5d0670daa190112c4b9f1d9ad73f8b), fee 11,271 |
| checked against a higher amount | refused: `wrong_amount` | refused: `wrong_amount` | refused: `wrong_amount` | refused: `wrong_amount` | refused: `wrong_amount` |
| checked against another payee | refused: `wrong_recipient` | refused: `wrong_recipient` | refused: `wrong_recipient` | refused: `wrong_recipient` | refused: `wrong_recipient` |
| amount changed after the payer signed | refused: `simulation_failed` | refused: `simulation_failed` | refused: `simulation_failed` | refused: `simulation_failed` | refused: `simulation_failed` |
| a policy emits its own transfer event | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` | refused: `value_event_from_other_contract` | refused: `fee_exceeds_maximum` |
| a policy writes 32 KiB per payment (fee griefing) | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` | refused: `fee_exceeds_maximum` |

- **Why stock refuses.** Its fee ceiling is a fixed 50,000 stroops, and a spending limit costs ~96,000 stroops on every
  payment; the multisig policy emits an event, and stock allows no event but the transfer.
- **Safety rows.** With the default fee bounds, the two malicious policies are refused on fee, as by the stock
  facilitator. The event rule is the backstop once fees are sponsored: in column 4 the policy that emits its own
  `transfer` is refused as `value_event_from_other_contract`.
- **\*CAP-85.** The account's code is an external reference managed by another contract (`contracts/fleet`;
  [`matrix.json`](docs/evidence/matrix.json) records `external_ref` read from the ledger). The facilitator side
  works unchanged. The unmodified x402 *client* can't build its payment yet: RPC v30.0.1 simulation fails with
  `HostError: Error(Context, InternalError)` in recording-mode auth, a host bug fixed in rs-soroban-env on Dec 15, 2026
  ([#1783](https://github.com/stellar/rs-soroban-env/pull/1783)) and not yet in a release. The probe signs the auth
  entry before simulating (`presignedPayload` in `src/probe.ts`), which works today.

Logs and full probe outputs: [`docs/evidence/`](docs/evidence/).

## Run it

Needs Node 22.18+ and network access to Stellar testnet. Everything runs with throwaway Friendbot keys; no account,
key or config is needed for `npm test`, `npm run matrix` or `npm run demo`.

```bash
npm ci
npm run verify                                 # 78 s: typecheck, npm test, cargo test (if installed), live demo, PASS/FAIL table
npm test                                       # offline, 4 s: event rule, fee policy, every refusal path, passkey signer
                                               #   (npm test lists 6 live tests as skipped; npm run test:live runs them)
npm run demo                                   # 44 s: an agent pays an x402 paywall from a spending-limit wallet
                                               #   (writes .policypass/demo-run.json; --record refreshes the committed one)
npm run demo:approve                           # 53 s: over the limit, the owner approves with a passkey (needs Chromium:
                                               #   npx playwright-core install chromium-headless-shell, once)
npm run matrix                                 # ~10 min: the table above, written to docs/evidence/
npm run site                                   # builds the live browser demo into site/ (src/live.ts -> site/live.js)
npm run test:site                              # 49 s: that demo end to end in headless Chromium on testnet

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

### The fee policy

`feeRefusal` in `src/scheme.ts`. The facilitator pays every fee, so an open ceiling would let
a payer make it spend more on fees than the payment is worth. All three bounds apply:

| Bound | Default | Env |
|---|---|---|
| fee of one payment | 200,000 stroops (0.02 XLM; 100,000 until Dec 31, [why](#testnet-fees-moved-on-dec-31)) | `MAX_FEE_STROOPS` |
| fee as a share of an XLM payment | 0.5 (half its value) | `XLM_FEE_SHARE` |
| fees one payer may cost per UTC day | 1,000,000 stroops (0.1 XLM) | `DAILY_PAYER_BUDGET_STROOPS` |

The share bound applies only to XLM payments, because for other assets the facilitator has no price.

### Setup sponsored

A smart wallet's first payment through a new rule pays rent on the rule's state: OpenZeppelin's smart account extends
every entry it reads to 30 days, and a spending limit also writes its first record. Those first payments settled at
354,512 to 819,922 stroops across the matrix and both demos (simulated at up to 945,965), about 10 to 53 times the same
wallets' later payments (10,415 to 80,586) in the matrix. The default fee policy lets the later payments through and
refuses the first ones. To pay first payments, every run labelled *setup sponsored* raises all three bounds, not only
the fee of one payment:

| Run | `MAX_FEE_STROOPS` | `XLM_FEE_SHARE` | `DAILY_PAYER_BUDGET_STROOPS` |
|---|---|---|---|
| defaults | 200,000 | 0.5 | 1,000,000 |
| matrix column 4 (`src/matrix.ts:41`) | 2,000,000 | 2 | 10,000,000 |
| `npm run demo` (`src/demo.ts:55`) | 2,000,000 | 2 | 4,000,000 |
| `npm run demo:approve` (`src/demo-approve.ts:36`) | 2,000,000 | 1 | 5,000,000 |

The matrix and demo runs recorded on Dec 30 used half the per-payment bounds (100,000 and 1,000,000), and the matrix
and `npm run demo` also half the share and the daily budget; see [why they changed](#testnet-fees-moved-on-dec-31).

Raising `MAX_FEE_STROOPS` alone is not enough: with the default share of 0.5, a 0.1 XLM payment's fee is capped at
500,000 stroops, which still refuses the spending-limit and multisig first payments (782,183 and 775,565). With the
share at 1 the facilitator agrees to pay up to the whole payment's value in fees, and it does pay most of it: the
spending-limit wallet's first 0.1 XLM payment cost it 782,183 stroops in the matrix and 819,922 in the demo on Dec 30,
78% and 82% of the 1,000,000-stroop payment, and 929,143 (93%) on Dec 31
([`demo-run-2026-12-31.json`](docs/evidence/demo-run-2026-12-31.json)). An operator who doesn't want that leaves the defaults, and the account owner pays
the first write some other way.

### Testnet fees moved on Dec 31

On Dec 31, 2026 (about 08:50 CST) `npm run verify` from a fresh clone failed: the spending-limit wallet's first
payment now simulated at 1,071,567 stroops, over the 1,000,000 bound the demos then used
([`fee-drift-2026-12-31.log`](docs/evidence/fee-drift-2026-12-31.log)). The same code passed the night before. Its
next payment also outgrew the 100,000 default: with the default set back to 100,000, it simulates at 109,995 stroops
and is refused on fee ([`fee-bound-100k-2026-12-31.log`](docs/evidence/fee-bound-100k-2026-12-31.log), 09:53 CST).
So the default per-payment bound is now 200,000 stroops and the setup-sponsored runs allow 2,000,000; at those bounds
the same run passed at 09:55 CST, with the first payment at 929,143 stroops and the next at 93,029
([`demo-run-2026-12-31.log`](docs/evidence/demo-run-2026-12-31.log)).

## The x402 HTTP flow end to end (`npm run demo`)

One command, no keys or config, 44 seconds on testnet (Dec 31). An OpenZeppelin smart account
([`CBEX4CIJ…`](https://stellar.expert/explorer/testnet/contract/CBEX4CIJROCSGPUZECOXAYVOKF5R3VAD22YU3RQ2LVDRG3D3GGSQTFRL)) gives an agent key a rule on XLM with
OpenZeppelin's stock `spending_limit`, 2 XLM a day ([rule](https://stellar.expert/explorer/testnet/tx/fa0036d98b7f9193bb1f0dd0ceb58338565c88081857a6c020819f885ec97483)). The agent buys HTTP resources with the
unmodified `@x402/fetch` client, behind the unmodified `@x402/express` middleware.

| Step | Result |
|---|---|
| 0.1 XLM, stock `@x402/stellar` 2.35.0 | refused: `fee_exceeds_maximum` (945,965 stroops simulated, ceiling 50,000) |
| 0.1 XLM, stock, fee ceiling removed | refused: `event_not_transfer` (the policy's event) |
| 0.1 XLM, PolicyPass, default fee policy, first payment | refused (HTTP 402): the fee is over the default per-payment bound (100,000 stroops then) |
| 0.1 XLM, PolicyPass, [setup sponsored](#setup-sponsored) | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/d1fa67683a9b92ecd83f33ee89a28bee97647ef8ec336828236b5b66813607f2); fee 819,922 stroops |
| 0.1 XLM, PolicyPass, default fee policy, second payment | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/8201762cff458373e0083840b6a5745af42ea0a077fdb9e0bbc2f1f2c1cd45b3); fee 83,622 stroops |
| 1.9 XLM, with 0.2 of the 2 XLM spent today | not paid: the account's `spending_limit` refuses to authorize it, so the client can't build the payment (`Error(Auth, InvalidAction)` in simulation) |
| 1.7 XLM, a moment later (control: fits under the limit) | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/93456606970d0a4ca6aada4965a312271752d905ecf72bec1bbde74fc7c8f8f5); fee 83,526 stroops |

The last two rows are the point of a policy wallet: the agent pays x402 from it, and the owner's limit still holds.
The account holds 4.8 XLM at that moment, so the balance is not what stops the 1.9 XLM payment; the 1.7 XLM control
shows the line is the limit. The run is in [`demo-run.json`](demo-run.json), and its console output in
[`docs/evidence/demo-run.log`](docs/evidence/demo-run.log), printed by the code at `7833f95`; the paywall has since
moved to `src/paywall.ts` and answers with a different body (`{"resource":…}`).
[`docs/evidence/demo-rerun.log`](docs/evidence/demo-rerun.log) is the current code's run (Dec 31, 00:02 CST): same
outcome in every step.

## Over the limit, the owner approves (`npm run demo:approve`)

One command, 53 seconds on testnet on Dec 31 (plus a one-time `npx playwright-core install chromium-headless-shell`). An
OpenZeppelin smart account ([`CBNBJT6Y…`](https://stellar.expert/explorer/testnet/contract/CBNBJT6YK73IFZV7OOJ3347XGS2UPCUSOQEI3YA7SVXMTFIKTSS54RLI)) has two rules
on XLM, both OpenZeppelin's stock code:

- rule 1, the agent's key alone, with `spending_limit` 2 XLM a day ([tx](https://stellar.expert/explorer/testnet/tx/59bfc884abeabc2778b419855a398f096d1f84c62092ae7156e4079c67358af8));
- rule 2, the agent's key and the owner's passkey, no policy, so both must sign ([tx](https://stellar.expert/explorer/testnet/tx/63a71cf16b86647bb3c529b505cb7b261456cd9edf945350159b028491da7e6c)).

The owner's passkey is registered and used through the browser's own `navigator.credentials.create` and `.get` in
headless Chromium with a virtual WebAuthn authenticator (`src/browser-passkey.ts`). The browser builds
`authenticatorData` and `clientDataJSON` and the authenticator signs them; OpenZeppelin's webauthn verifier checks the
assertion on chain. Every payment goes through the unmodified x402 client and middleware and the PolicyPass
facilitator with [setup sponsored](#setup-sponsored).

| Step | Result |
|---|---|
| agent alone, 0.5 XLM | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/a7881b6b8b9f598812b6802253a269035522c10b035402afa8986d99cc3a222a); fee 809,469 stroops (the rule's first payment) |
| agent alone, 1.9 XLM (0.5 + 1.9 is over 2 XLM) | not paid: the account's `spending_limit` refuses to authorize it, so the client can't build the payment |
| agent + owner passkey, 1.9 XLM | HTTP 200, [paid](https://stellar.expert/explorer/testnet/tx/64d68818cc4a37098de47ac1d633003ae26bd566414b943ff07aa5352bd9d1ac); fee 433,529 stroops, through rule 2 |

The approved transaction's auth entry names rule 2 and carries two signatures, the agent's Ed25519 and the
passkey's WebAuthn assertion. The run is in [`approve-run.json`](docs/evidence/approve-run.json) and
[`approve-run.log`](docs/evidence/approve-run.log). Tests: `contracts/webauthn-verifier/tests/chromium.rs` verifies two
recorded Chromium assertions with the verifier contract (one with the extra key Chrome sometimes adds to
`clientDataJSON`) and refuses one for another payload; `contracts/account/tests/policies.rs` checks the approval rule:
over the limit the agent alone is refused, and the owner's co-signature lets the same payment through.

`npm run test:live` then sends tampered payments to `/verify` over HTTP. Each is refused: checked against a higher
amount (`wrong_amount`), against another payee (`wrong_recipient`), a transaction whose amount was changed after
signing (`simulation_failed`), and a payment whose policy emits a `transfer` event of its own
(`value_event_from_other_contract`, using a test-only policy in `contracts/loud-policy`). An honest payment from the
same account verifies.

## The lasting fix: upstream

PolicyPass overrides two methods that are private in `@x402/stellar`'s typings. The right fix is in the stock
facilitator: the event rule and the fee policy as public constructor options, with today's behaviour as the default.
That patch is in [`docs/upstream/`](docs/upstream/): what it changes, why, and how to apply it to the x402 repo at the
2.35.0 commit and run its tests (189 existing unit tests pass unmodified, plus 9 new; logs committed). It has not been
submitted upstream yet.

## Limits

- **It replaces private methods.** `validateSimulationEvents` and `_verify` are private in `@x402/stellar`'s
  typings. The `@x402/*` packages are pinned to exactly 2.35.0, and a test fails if the stock facilitator stops calling
  them. Making both rules public options upstream would remove the need.
- **First payments are expensive**, and the facilitator pays them: 93% of a 0.1 XLM payment on Dec 31, 2026 (929,143
  stroops, [`demo-run-2026-12-31.json`](docs/evidence/demo-run-2026-12-31.json); see
  [setup sponsored](#setup-sponsored)). The default policy refuses them; sponsoring them is an operator decision with
  a per-payer daily budget as the backstop.
- **The default daily budget is small.** 1,000,000 stroops covers 10 ongoing payments a day from one spending-limit
  wallet at that run's 93,029 stroops each:
  `node -p "Math.floor(1e6 / require('./docs/evidence/demo-run-2026-12-31.json').policyPass.defaultPolicy.feeStroops)"`.
  Raise `DAILY_PAYER_BUDGET_STROOPS` for busier agents.
- **The daily budget is counted in memory, per process, after settlement.** Concurrent payments from one payer can each
  pass before either is counted, and a restart resets it. A production deployment needs a shared store with
  reservations.
- **Only OpenZeppelin `stellar-accounts` 0.8.0 smart accounts were tested**, no other smart-account implementation.
  CAP-85 accounts need the presigned client path until RPC ships the Dec 15 host fix.
- **No hardware authenticator was used.** The matrix's passkey is a P-256 key in software that answers the WebAuthn
  `get` ceremony; `demo:approve`'s is a WebAuthn credential from headless Chromium's virtual authenticator. Both are
  checked on chain by OpenZeppelin's webauthn verifier.
- Each verified payment that later fails on chain still costs its fee.
- `npm install` pulls two transitive packages with high-severity advisories at their pinned versions: `axios` (via
  `@stellar/stellar-sdk`) and `ws` (via `viem`, via `@x402/express`). `package.json` overrides them to the patched
  `axios` 1.23.0 and `ws` 8.23.4; `npm audit` reports 0, and the tests and `npm run demo` pass with the overrides.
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
