# Limits

- **It replaces private methods.** `validateSimulationEvents` and `_verify` are private in `@x402/stellar`'s
  typings. The `@x402/*` packages are pinned to exactly 2.35.0, and a test fails if the stock facilitator stops calling
  them. Making both rules public options upstream would remove the need.
- **First payments are expensive**, and the facilitator pays them: 93–95% of a 0.1 XLM payment in Dec 31 runs (929,143 stroops in
  [`demo-run-2026-12-31.json`](evidence/demo-run-2026-12-31.json), 950,059 in
  [`verify-cold-2026-12-31.log`](evidence/verify-cold-2026-12-31.log)); see
  [setup sponsored](FEES.md#setup-sponsored)). The default policy refuses them; sponsoring them is an operator decision with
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
