# What changed, and why it is still safe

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

## The fee policy

`feeRefusal` in `src/scheme.ts`. The facilitator pays every fee, so an open ceiling would let
a payer make it spend more on fees than the payment is worth. All three bounds apply:

| Bound | Default | Env |
|---|---|---|
| fee of one payment | 200,000 stroops (0.02 XLM; 100,000 until Dec 31, [why](#testnet-fees-moved-on-dec-31)) | `MAX_FEE_STROOPS` |
| fee as a share of an XLM payment | 0.5 (half its value) | `XLM_FEE_SHARE` |
| fees one payer may cost per UTC day | 1,000,000 stroops (0.1 XLM) | `DAILY_PAYER_BUDGET_STROOPS` |

The share bound applies only to XLM payments, because for other assets the facilitator has no price.

## Setup sponsored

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
78% and 82% of the 1,000,000-stroop payment, and 929,143 to 950,059 (93–95%) in Dec 31 runs
([`demo-run-2026-12-31.json`](evidence/demo-run-2026-12-31.json),
[`verify-cold-2026-12-31.log`](evidence/verify-cold-2026-12-31.log)). An operator who doesn't want that leaves the defaults, and the account owner pays
the first write some other way.

## Testnet fees moved on Dec 31

On Dec 31, 2026 (about 08:50 CST) `npm run verify` from a fresh clone failed: the spending-limit wallet's first
payment now simulated at 1,071,567 stroops, over the 1,000,000 bound the demos then used
([`fee-drift-2026-12-31.log`](evidence/fee-drift-2026-12-31.log)). The same code passed the night before. Its
next payment also outgrew the 100,000 default: with the default set back to 100,000, it simulates at 109,995 stroops
and is refused on fee ([`fee-bound-100k-2026-12-31.log`](evidence/fee-bound-100k-2026-12-31.log), 09:53 CST).
So the default per-payment bound is now 200,000 stroops and the setup-sponsored runs allow 2,000,000; at those bounds
the same run passed at 09:55 CST, with the first payment at 929,143 stroops and the next at 93,029
([`demo-run-2026-12-31.log`](evidence/demo-run-2026-12-31.log)).
