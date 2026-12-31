# The support matrix, live on Stellar testnet

`npm run matrix` (Dec 30, 2026, 14:56 CST): one set of wallets, each paying 0.1 XLM, sent over HTTP to the stock
facilitator and to PolicyPass, and settled when accepted. First and next payments are shown apart
([why](FEES.md#setup-sponsored)). Every link is a settled transaction; every refusal is the facilitator's own reason (fee in
stroops).

Columns: (1) stock, first payment; (2) stock, next payment; (3) PolicyPass with its default fee policy, the same first
payments, verified only; (4) PolicyPass with [setup sponsored](FEES.md#setup-sponsored), first payments, settled; (5)
PolicyPass with its default fee policy, next payments. Every first payment is a true first: nothing was paid through
that rule before.

- **Matrix** (`npm run matrix`, [`matrix.json`](evidence/matrix.json)): the stock facilitator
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
  [`matrix.json`](evidence/matrix.json) records `external_ref` read from the ledger). The facilitator side
  works unchanged. The unmodified x402 *client* can't build its payment yet: RPC v30.0.1 simulation fails with
  `HostError: Error(Context, InternalError)` in recording-mode auth, a host bug fixed in rs-soroban-env on Dec 15, 2026
  ([#1783](https://github.com/stellar/rs-soroban-env/pull/1783)) and not yet in a release. The probe signs the auth
  entry before simulating (`presignedPayload` in `src/probe.ts`), which works today.

Logs and full probe outputs: [`docs/evidence/`](evidence/).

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

Its output against the stock facilitator and PolicyPass is committed in [`docs/evidence/`](evidence/)
(`probe-*.txt`).
