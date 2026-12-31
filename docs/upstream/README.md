# Proposed upstream patch: pluggable event rule and fee policy for `@x402/stellar`

**Status: not submitted.** Nothing here has been sent to the x402 maintainers yet. This is a proposal, kept in the repo
so it can be read, applied and tested.

Patch: [`x402-stellar-event-hook.patch`](x402-stellar-event-hook.patch), against
`typescript/packages/mechanisms/stellar` in `x402-foundation/x402` at commit
`e24ef17d3eb960f0ee165f4abafbc546ae42debd` (Dec 30, 2026), where the package is version 2.35.0, the version
PolicyPass pins. 3 files, +320 / -86.

## Why

The stock `ExactStellarScheme` facilitator refuses a payment when any contract emits any event other than the one
token transfer, and it caps the fee at one fixed `maxTransactionFeeStroops`. A smart account whose policy emits its
own event (OpenZeppelin's `spending_limit` and `simple_threshold` both do) can never pay, and a rule's first payment,
which pays rent on its state, needs a smarter limit than one ceiling. Today the only way around both is to override
private methods (`validateSimulationEvents`, `_verify`), which is what PolicyPass does in `src/scheme.ts`.

## What it changes

Two optional constructor options, exported with their types from `@x402/stellar/exact/facilitator`:

```ts
new ExactStellarScheme(signers, {
  validateEvents?: EventRule, // default: strictTransferEventRule, today's rule moved unchanged into a function
  feePolicy?: FeePolicy,      // default: none; runs after maxTransactionFeeStroops, never instead of it
});
```

- `strictTransferEventRule`: the body of today's `validateSimulationEvents`, same checks in the same order, same
  reason codes.
- `allowNonValueEventsFromOtherContracts`: ignores events from contracts other than the asset unless they are value
  events (`transfer`, `mint`, `burn`, `clawback`, `approve`, `set_admin`, `set_authorized`), then runs the strict rule
  on the rest. The asset must still emit exactly the expected transfer; a value event from another contract is still
  refused.
- `feePolicy` gets the simulated fee, the payer and the requirements, and can only add refusals: the fee ceiling is
  still checked first and stays a hard cap.

With neither option set, behaviour is unchanged. Nine new unit tests cover: the default still refuses a policy's
event; the new rule accepts it, refuses other contracts' value events, and still needs exactly one asset transfer; a
custom rule gets the expected context and its refusal is returned; a throwing rule gives `unexpected_verify_error`;
`feePolicy` gets the fee, its refusal is returned, it can't replace the ceiling, and `undefined` passes.

With the patch, PolicyPass's two `Object.defineProperty` overrides and the extra simulation in `settle` would go away.
Two PolicyPass reason codes would become stock ones (`value_event_from_other_contract` becomes `event_wrong_asset` or
`event_not_transfer`).

## Apply and test it locally

```bash
git clone https://github.com/x402-foundation/x402 && cd x402
git checkout e24ef17d3eb960f0ee165f4abafbc546ae42debd
git apply --check /path/to/policypass/docs/upstream/x402-stellar-event-hook.patch
cd typescript
pnpm install --frozen-lockfile --filter "@x402/stellar..."
pnpm --filter "@x402/stellar^..." build          # builds @x402/core, which the tests import
(cd packages/mechanisms/stellar && npx vitest run test/unit)   # before: 189 passed
cd .. && git apply /path/to/policypass/docs/upstream/x402-stellar-event-hook.patch
(cd typescript/packages/mechanisms/stellar && npx vitest run test/unit)   # after: 198 passed
```

Recorded on Dec 30, 2026 (CST): [`vitest-before.log`](vitest-before.log) (10 files, 189 passed) and
[`vitest-after.log`](vitest-after.log) (10 files, 198 passed: the 189 existing tests unmodified, plus the 9 new ones).

## Open questions for maintainers

1. Is a pluggable security check acceptable, or would a fixed second rule behind a flag be easier to audit?
2. `VALUE_EVENT_NAMES` is a denylist of known SEP-41 and Stellar Asset Contract value events. Is it enough, given that
   auth entries with sub-invocations are already refused?
3. Should the charged fee come back in the settle response, so a per-payer budget doesn't have to remember it between
   `verify` and `settle`?
