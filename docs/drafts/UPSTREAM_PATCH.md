# Upstream patch: pluggable event rule and fee policy for the x402 Stellar facilitator

> **Draft. Not filed.** Nothing here has been sent to the x402 maintainers.

Patch file: [`x402-stellar-event-hook.patch`](./x402-stellar-event-hook.patch)

## Problem

`ExactStellarScheme` (`@x402/stellar/exact/facilitator`) refuses a payment when any contract emits any event other
than the one token transfer, and it caps the fee at a fixed `maxTransactionFeeStroops`. A smart account whose policy
or verifier emits its own event (OpenZeppelin's `spending_limit`, for one) can never pay, and its rent-bearing fee
needs a smarter limit than one ceiling. Today the only way around both is to override private methods
(`validateSimulationEvents`, `_verify`), which is what PolicyPass does in `src/scheme.ts`.

## Proposed API

Two new constructor options, both optional:

```ts
type Refusal = { reason: string; message?: string };
type EventRuleContext = { from: string; to: string; amount: bigint; asset: string };
type EventRule = (events: xdr.DiagnosticEvent[], context: EventRuleContext) => Refusal | undefined;
type FeePolicy = (context: { feeStroops: number; payer: string; requirements: PaymentRequirements }) => Refusal | undefined;

new ExactStellarScheme(signers, {
  validateEvents?: EventRule, // default: strictTransferEventRule (today's rule, unchanged)
  feePolicy?: FeePolicy,      // default: none; runs AFTER maxTransactionFeeStroops, never instead of it
});
```

Exported from `@x402/stellar/exact/facilitator`:

- `strictTransferEventRule`: today's `validateSimulationEvents` body, moved to a module-level function that returns a
  `Refusal` instead of a `VerifyResponse`.
- `allowNonValueEventsFromOtherContracts`: drops the events of contracts other than the asset whose first topic is not
  a value event (`transfer`, `mint`, `burn`, `clawback`, `approve`, `set_admin`, `set_authorized`), then runs the strict
  rule on what is left. The asset must still emit exactly the expected transfer, and a value event from any other
  contract is still refused (`event_wrong_asset` for a transfer, `event_not_transfer` for the rest).
- Types `EventRule`, `EventRuleContext`, `FeePolicy`, `Refusal`.

Events stay as raw `xdr.DiagnosticEvent[]`, the form the simulation already returns, so the default rule moves over
without any change to its decoding or the order of its checks.

## Why it is safe (defaults unchanged)

- With neither option set, the code path is the same: same checks, same order, same reason codes, same `payer`, same
  `console.error` text. The private method now calls `this.validateEvents`, which defaults to the moved body.
- The per-event `try/catch` became one `try/catch` around the rule. Equivalent, because the rule returns on the first
  failing event before any later event is decoded, and nothing after the loop can throw. A custom rule that throws
  gets the same `unexpected_verify_error`.
- `feePolicy` can only add refusals: `maxTransactionFeeStroops` is still checked first and still a hard cap.
- All 189 existing unit tests pass unmodified, including the event and fee-ceiling tests in `facilitator-verify.test.ts`.

## Diff summary

Against `typescript/packages/mechanisms/stellar` (3 files, +320 / -86):

| File | Change |
|---|---|
| `src/exact/facilitator/scheme.ts` | New types; `strictTransferEventRule` (moved body) and `allowNonValueEventsFromOtherContracts`; two constructor options and private fields; a 10-line `feePolicy` call after the fee ceiling in `_verify`; `validateSimulationEvents` reduced to a wrapper around the rule. |
| `src/exact/facilitator/index.ts` | Export the two rules and four types. |
| `test/unit/facilitator-verify.test.ts` | 9 tests: the default still refuses a policy contract's event; the provided rule accepts it, refuses other contracts' value events, still needs exactly one asset transfer; a custom rule gets the expected context and its refusal is returned; a throwing rule gives `unexpected_verify_error`; `feePolicy` gets the fee and its refusal is returned, cannot replace the ceiling, and passes on `undefined`. |

### Source and verification

- Diffed against the upstream monorepo `x402-foundation/x402`, commit `e24ef17d3eb960f0ee165f4abafbc546ae42debd`
  (`main`, Dec 30 2026), where the package's `package.json` is version 2.35.0. There's no per-package git tag for
  2.35.0, so I also checked that the original TypeScript in the published 2.35.0 sourcemap
  (`dist/esm/exact/facilitator/index.mjs.map`, `sourcesContent`) is byte-identical to `scheme.ts` at that commit.
- `git apply --check` passes on a clean checkout of that commit.
- In that checkout (`pnpm install --frozen-lockfile --filter "@x402/stellar..."`): `vitest run test/unit` gives 198
  passed (189 before, plus 9 new). `prettier --check` is clean. `eslint` on the touched files is clean.
  `tsc --noEmit` shows the same 10 errors before and after the patch, all already in `facilitator-settle.test.ts`;
  the patch adds none.

## How PolicyPass would use it

The two `Object.defineProperty` blocks, `stockVerify`, `verifyWithFee`, `contractEvents` and `checkEvents` go away.
So does the extra simulation in `settle`. The constructor becomes:

```ts
import { ExactStellarScheme, allowNonValueEventsFromOtherContracts } from '@x402/stellar/exact/facilitator';

constructor(signers: Signers, options: Omit<Options, 'feePolicy'> & { feePolicy?: Partial<FeePolicy> } = {}) {
  const policy = { ...DEFAULT_FEE_POLICY, ...options.feePolicy };
  const spent = new Map<string, number>(), lastFee = new Map<string, number>();
  super(signers, {
    ...options,
    maxTransactionFeeStroops: policy.maxFeeStroops,
    validateEvents: allowNonValueEventsFromOtherContracts,
    feePolicy: ({ feeStroops, requirements, payer }) => {
      const reason = feeRefusal(feeStroops, requirements.asset, BigInt(requirements.amount), spent.get(`${utcDay()} ${payer}`) ?? 0, policy);
      if (reason) return { reason, message: `fee ${feeStroops} stroops` };
      lastFee.set(payer, feeStroops); // settle() adds lastFee.get(payer) to spent after super.settle() succeeds
    },
  });
  Object.assign(this, { feePolicy: policy, spent, lastFee });
}
```

Notes for that change:

- Two PolicyPass reason codes would become stock ones: `..._value_event_from_other_contract` becomes
  `..._event_wrong_asset` or `..._event_not_transfer`, and `..._multiple_asset_events` becomes
  `..._multiple_transfers` or `..._event_not_transfer`. Tests that check those codes need updating.
- The per-payer daily budget keeps its known limit: it lives in memory and is counted only after settlement.

## Open questions for maintainers

1. Is it OK to make a security check pluggable, or would you rather ship only a fixed second rule behind a flag
   (`allowNonValueEventsFromOtherContracts: true`)? The hook is more general. The flag is easier to audit.
2. `VALUE_EVENT_NAMES` is a denylist of known SEP-41 and Stellar Asset Contract value events. Should it be wider (any
   event whose topics name the payer?), or is the asset-only transfer check enough, given that auth entries with
   sub-invocations are already refused?
3. Should the fee that was charged come back to the caller, for example in `SettleResponse.extra.feeStroops`? Then a
   fee policy with per-payer budgets wouldn't need to remember it between `verify` and `settle`.
4. Should rules get decoded events (`{ contract, name, topics, data }`) instead of raw `xdr.DiagnosticEvent`? Decoded
   events are easier to write rules against, but the default rule's checks would have to be rewritten.
5. Should `feePolicy` also get the raw simulation response (resource breakdown, rent) for policies that price rent
   separately?
