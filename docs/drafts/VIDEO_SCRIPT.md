# Video script draft: PolicyPass (75 s)

> Draft. Real terminal output only: every frame below is a recording of a command in this repo or of a page it links
> to. Nothing is mocked. Setup time (Friendbot and contract deploys, ~3 min) is cut, and the cuts are marked on screen
> ("setup: 3 min, cut").

## Recording plan

- Terminal: 120 columns, large font, dark theme. Run in the repo root on testnet, with fresh throwaway keys.
- Recording 1: `npm run facilitator -- --stock` on :4021 and `FACILITATOR_SECRET=... npm run facilitator` on :4022
  (two panes; the secret comes from a file in the shell, never typed on screen).
- Recording 2: `npm run probe -- http://localhost:4021 --settle`, then the same against :4022. With the default fee
  policy, PolicyPass refuses first payments on fee, so for the "all green" shot run the probe a second time against
  :4022 (next payments), or start :4022 with `MAX_FEE_STROOPS=1000000 XLM_FEE_SHARE=1`. Say which on screen.
- Fallback if testnet is slow on the day: `cat docs/evidence/probe-stock.txt` and `probe-policypass-default-next.txt`
  (real output of the Dec 30 run), labelled "recorded Dec 30".
- Browser: stellar.expert for one passkey payment and one multisig payment from `docs/evidence/matrix.json`.

## Scenes

| # | Time | On screen (real) | Voiceover |
|---|---|---|---|
| 1 | 0–8 s | README top: "Every Stellar smart wallet can pay x402." | "Agents should pay from smart wallets: a passkey, a multisig, a spending limit. On Stellar's x402 today, most of them can't." |
| 2 | 8–14 s | Terminal: `npm run probe -- http://localhost:4021` starting, the `setup:` lines (cut marker) | "So we built a probe. It deploys every kind of smart wallet on testnet and pays any x402 facilitator." |
| 3 | 14–30 s | Probe output against the stock facilitator: `FAIL … REFUSE fee_exceeds_maximum`, `event_not_transfer`, then the summary `compatibility: 1/6 … safety: 5/5` | "The stock facilitator is safe: it refuses all five tampered payments. But it refuses smart wallets too. The first payment is over its fee ceiling, a spending limit is over it every time, and a multisig policy's event is never allowed." |
| 4 | 30–46 s | Same probe against PolicyPass: six `ok … PASS settled <hash>` rows, five `ok … REFUSE` rows, `compatibility: 6/6 … safety: 5/5` | "PolicyPass keeps every stock check except two. The asset must emit exactly the expected transfer, and other contracts may log, but never move value. A fee policy replaces the flat ceiling. Six wallets pay. Five attacks are still refused." |
| 5 | 46–54 s | stellar.expert: the passkey payment tx, then the multisig tx (from `matrix.json`) | "Real settlements on testnet: a passkey checked on chain by OpenZeppelin's verifier, and a two-of-two multisig." |
| 6 | 54–64 s | `grep CAP-85 docs/evidence/matrix-run.log`: `executable on the ledger: external_ref` and `unmodified x402 client: failed: … InternalError` | "A CAP-85 account, whose code another contract manages, pays too. The stock client can't build its payment yet, because of an RPC bug fixed on December 15 and not yet released. We sign before simulating." |
| 7 | 64–75 s | README matrix table, scroll to "The lasting fix: upstream", then `git apply --check` line in `docs/drafts/UPSTREAM_PATCH.md` | "The whole matrix is in the repo with transaction hashes, plus a draft patch that makes both rules options upstream. Run `npm run probe` against your own facilitator." |

## Notes

- Keep the hashes on screen long enough to read the first 8 characters; they match the README table.
- Don't show `FACILITATOR_SECRET` values, `.env` files or a shell history containing them.
- No logos other than the repo's; no claims beyond the evidence files.
