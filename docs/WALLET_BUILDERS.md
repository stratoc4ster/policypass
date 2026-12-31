# Add x402 payments to an OpenZeppelin smart wallet

For wallet and agent builders on Stellar testnet. You have (or will deploy) an OpenZeppelin `stellar-accounts` 0.8.0
smart account, and you want your agent to pay x402 resources from it, with the owner's on-chain rules still in force.
PolicyPass is not a published package: clone the repo and copy what you need.

| Copy | For |
|---|---|
| `src/scheme.ts`, `src/server.ts`, `src/stellar.ts` | the facilitator (or run it as is: step 1) |
| `src/paywall.ts` | a paywall in front of it (step 2) |
| `src/setup.ts`, `src/stellar.ts`, `wasm/` | adding rules to the account and the agent's x402 signer (steps 3 and 4) |
| `src/browser-passkey.ts` | an owner passkey from a WebAuthn authenticator (optional) |

Every snippet below is copied from code that runs in `npm run demo` or `npm run demo:approve`, and is covered by the
test named under it. Only OpenZeppelin smart accounts were tested; see the README's [Limits](../README.md#limits).

## 1. Run a facilitator that accepts smart-account payments

The facilitator pays every fee, so it needs a funded testnet key.

```bash
stellar keys generate pp --network testnet --fund
export FACILITATOR_SECRET=$(stellar keys secret pp)
npm run facilitator          # PolicyPass on http://localhost:4021: GET /supported, POST /verify, POST /settle
```

Or `docker build -t policypass . && docker run -p 4021:4021 -e FACILITATOR_SECRET policypass`. The fee bounds are
environment variables, read in `src/server.ts`; the defaults are `DEFAULT_FEE_POLICY` in `src/scheme.ts:60`:

| Env | Default | Meaning |
|---|---|---|
| `MAX_FEE_STROOPS` | 100000 | most fee one payment may cost |
| `XLM_FEE_SHARE` | 0.5 | most fee as a share of an XLM payment's value |
| `DAILY_PAYER_BUDGET_STROOPS` | 1000000 | most fees one payer may cost per UTC day (in memory, per process) |

The defaults refuse a rule's first payment, which pays rent on the rule's state. To accept it, raise all three, as
the recorded runs do: `MAX_FEE_STROOPS=1000000 XLM_FEE_SHARE=1 DAILY_PAYER_BUDGET_STROOPS=5000000` (what that costs:
[setup sponsored](../README.md#setup-sponsored)).

Tested by: `test/builders.test.ts` ("the facilitator serves the x402 HTTP interface"), `test/fee-policy.test.ts`,
`test/verify.test.ts`.

## 2. Put a paywall in front of it

Unmodified `@x402/express` middleware, pointed at the facilitator (`paywall` in `src/paywall.ts`):

```ts
const resources = new x402ResourceServer(new HTTPFacilitatorClient({ url: facilitatorUrl })).register(network, new StellarServer());
app.use(paymentMiddleware(Object.fromEntries(Object.entries(routes).map(([path, tenths]) => [`GET ${path}`, {
  accepts: { scheme: 'exact', network, payTo, price: { amount: String((tenths * UNIT) / 10n), asset: XLM } },
  description: `A ${Number(tenths) / 10} XLM resource`,
}])), resources));
```

`network` is `'stellar:testnet'`, `XLM` the native asset's contract, `UNIT` 10,000,000 stroops. A request without
payment gets HTTP 402 with the price, asset and payee in the `PAYMENT-REQUIRED` header.

Tested by: `test/builders.test.ts` ("a paywall behind it answers 402 with the price, asset and payee").

## 3. Give the agent a rule on the smart account

The owner adds a context rule scoped to the XLM contract, with the agent's key as signer and OpenZeppelin's
`spending_limit` as policy (`src/demo-approve.ts`, using `addAgentRule` from `src/setup.ts`):

```ts
const limited = await addAgentRule(ownerKey, payer, agent, 'agent: 2 XLM a day', spendingLimit, struct({ spending_limit: i128(2n * UNIT), period_ledgers: u32(DAY) }));
```

For purchases over the limit, add an approval rule whose signers are the agent and the owner's passkey, with no policy,
so both must sign:

```ts
const approval = await addRule(ownerKey, payer, 'owner approval', [external(ed, agent), vec([sym('External'), addr(webauthn), bytes(passkey.publicKey)])], []);
```

Rule shapes that pay through PolicyPass in the recorded runs: a single Ed25519 or passkey signer; a signer plus
`spending_limit`; two signers plus `simple_threshold` (2-of-2); two signers with no policy (the approval rule); and the
same account deployed as a CAP-85 external reference. In the matrix the stock facilitator refuses the spending-limit
rule (fee over its 50,000-stroop ceiling) and the multisig rule (its policy's event); the approval rule was not run
against it.

Tested by: `contracts/account/tests/policies.rs` (each rule's allow and deny path through the account's real
`__check_auth`, including "over_the_limit_the_owner_cosigns_through_an_approval_rule") and
`contracts/webauthn-verifier/tests/chromium.rs` (real Chromium passkey assertions).

## 4. Pay from the agent

The unmodified `@x402/fetch` client with a signer that signs auth entries for the smart account through the agent's
rule (`paidRequest` in `src/paywall.ts`; `clientSigner` in `src/setup.ts`):

```ts
const client = x402Client.fromConfig({
  schemes: [{ network, client: new StellarClient(clientSigner(k), { url: RPC_URL }) }],
  // The client's own cap is loose (2 XLM a payment) so that the account's on-chain rule is what decides.
  spendControls: { allowedAssets: [{ network, asset: XLM, maxAmountPerPayment: String(2n * UNIT) }] },
});
const res = await wrapFetchWithPayment(fetch, client)(url);
```

`k` is `{ account, rule, verifier, key }` for one Ed25519 agent key, or `{ account, rule, signers: [...] }` for a rule
with several signers, such as the approval rule with the agent and the owner's passkey:

```ts
const approved: Wallet = { account, rule: approval.rule, signers: [ed25519Signer(ed, agent), browserPasskeySigner(webauthn, passkey)] };
```

Tested by: `test/builders.test.ts` ("clientSigner signs an auth entry for the smart account through one rule").

## What refusals look like

| Where | What you see | Why |
|---|---|---|
| agent's client, before paying | `Failed to create payment payload: ... HostError: Error(Auth, InvalidAction)` | the account's own rule refused to authorize it, such as a purchase over the spending limit |
| facilitator `/verify` | `invalid_exact_stellar_payload_fee_exceeds_maximum` | the fee is over `MAX_FEE_STROOPS`: usually a rule's first payment |
| facilitator `/verify` | `policypass_fee_exceeds_payment_share`, `policypass_payer_daily_fee_budget_exceeded` | the other two fee bounds |
| facilitator `/verify` | `..._wrong_amount`, `..._wrong_recipient`, `..._wrong_asset`, `..._simulation_failed` | the payment doesn't match the price, or was changed after signing |
| facilitator `/verify` | `invalid_exact_stellar_payload_value_event_from_other_contract` | a contract other than the asset emitted a value event (`transfer`, `approve`, ...) |

Tested by: `test/verify.test.ts` and `test/fee-policy.test.ts` (each code above), and the live matrix
(`npm run matrix`, recorded in `docs/evidence/`).

## Check it end to end

`npm run demo:approve` runs steps 2 to 4 on testnet in about 75 seconds, and `npm run verify` runs the tests and the
live demo with a PASS/FAIL table.
