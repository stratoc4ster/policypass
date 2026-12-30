# DoraHacks submission draft: PolicyPass

> Draft for the user to review and paste. Nothing here has been submitted.

**Name:** PolicyPass

**One-liner:** Every Stellar smart wallet can pay x402: a facilitator that accepts passkey, multisig, spending-limit and
CAP-85 smart accounts, and a probe that checks any facilitator against all of them.

**Track / tags:** x402, smart accounts, OpenZeppelin stellar-accounts, passkeys, agent payments, testnet.

## The problem

Agents should pay from smart accounts: a passkey, a multisig, a spending limit, a key that can't drain the account.
The stock `@x402/stellar` facilitator refuses most of those payments. Every smart wallet's first payment is over its
fixed 50,000-stroop fee ceiling, a spending limit costs ~94,000 stroops on every payment, and a multisig policy emits
an event, which it never allows. So the safest wallets are the ones that can't pay.

## What we built

1. **PolicyPass, the facilitator.** The stock `exact` scheme with every check kept except two. The event rule: the
   asset must emit exactly the expected transfer, and other contracts (policies, verifiers) may emit events as long as
   none moves value. The fee rule: a fee policy with three bounds replaces the flat ceiling: per payment, share of
   value, and per payer per day. It speaks the standard facilitator HTTP API, so unmodified x402 clients and servers
   work with it.
2. **`policypass probe <facilitator-url>`.** A conformance kit for *any* x402 facilitator on Stellar. It deploys its own
   wallets on testnet and sends six honest payments: classic, Ed25519, spending limit, passkey, 2-of-2 multisig and
   CAP-85. It also sends five tampered ones: wrong amount, wrong payee, transaction changed after signing, a policy
   emitting its own transfer event, and a fee-griefing policy. It prints a pass/refuse matrix.
3. **The support matrix, live on testnet** (`npm run matrix`). It probes the stock facilitator and PolicyPass with the
   same wallets and settles accepted payments. Every row has a transaction hash, and logs are in `docs/evidence/`:
   - Stock: 1/6 honest payments accepted on first payments and 4/6 on next payments. 5/5 tampered refused.
   - PolicyPass: 6/6 honest payments accepted, first payments with setup sponsored and next payments under the
     default policy. 5/5 tampered refused.
4. **An upstreamable fix (draft, not filed).** A patch that makes the event rule and the fee policy public options of
   the stock facilitator, with today's behaviour as the default. It applies to the upstream source at 2.35.0, and its
   unit tests pass.

## What we learned (useful to anyone building on Stellar smart accounts)

- **A smart wallet's first payment through a new rule costs 30 to 50 times more than its next ones.** OpenZeppelin's
  smart account extends every entry it reads to 30 days, so the first payment pays that rent: 350,000 to 760,000
  stroops, against 11,000 to 15,000 for later payments (79,000 with a spending limit, which writes every time). A fee
  ceiling has to know this, or sponsor it on purpose.
- **CAP-85 accounts work on chain today, but the stock client can't build their payments yet.** RPC v30.0.1's
  recording-mode auth fails for contracts with an external-ref executable (`Error(Context, InternalError)`). The fix
  was merged in rs-soroban-env on Dec 15 (#1783) but isn't released yet. Signing the auth entry before simulating
  works around it, and PolicyPass's probe does that.
- **Passkeys verify on chain with OpenZeppelin's webauthn verifier** when the signature is passed as the XDR of
  `WebAuthnSigData`, because the account hands signatures to verifiers as raw bytes.

## How to run

```bash
git clone https://github.com/stratoc4ster/policypass && cd policypass && npm install
npm run matrix                              # the matrix, on testnet, throwaway keys (~10 min)
npm run probe -- http://localhost:4021      # probe any facilitator
docker build -t policypass . && docker run -p 4021:4021 -e FACILITATOR_SECRET=S... policypass
```

## Limits (stated up front)

- It overrides two methods that are private in `@x402/stellar` 2.35.0. The version is pinned and a test guards it;
  the upstream patch removes the need.
- The daily fee budget is in memory, per process.
- The passkey is a software P-256 key, not a hardware authenticator.
- Testnet only. Not audited.

## Built with

OpenZeppelin `stellar-accounts` 0.8.0 (smart account, verifiers, policies; MIT), the x402 packages (Apache-2.0) as
dependencies, `@stellar/stellar-sdk` 17.5.0, Soroban SDK 28. PolicyPass is an independent project, not an official
Stellar, SDF or x402 product.

**Links:** repo (https://github.com/stratoc4ster/policypass; private until the user makes it public), site (GitHub
Pages, once enabled), video (TODO: user).
