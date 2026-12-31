// The fee policy's per-payer paths in PolicyAwareScheme, with the stock verification and settlement stubbed out:
// a payment with no payer, the XLM share bound, and the daily budget counted at settlement, per payer.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { ExactStellarScheme } from '@x402/stellar/exact/facilitator';

type Stock = { response: { isValid: boolean; invalidReason?: string; payer?: string }; simResponse?: { minResourceFee: string } };
let next: Stock;
const proto = ExactStellarScheme.prototype as unknown as Record<string, unknown>;
// Must be stubbed before scheme.ts is loaded: it captures the stock method at import.
proto._verify = async () => next;
proto.settle = async function (this: { _verify: (p: unknown, r: unknown) => Promise<Stock> }, p: unknown, r: unknown) {
  const { response } = await this._verify(p, r); // the stock settle re-verifies through the overridden _verify
  return { success: response.isValid, payer: response.payer, transaction: 'tx', network: 'stellar:testnet', errorReason: response.invalidReason };
};
const { PolicyAwareScheme } = await import('../src/scheme.ts');

const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const req = (amount = 1_000_000n) => ({ scheme: 'exact', network: 'stellar:testnet', asset: XLM, payTo: 'G', amount: amount.toString() }) as never;
const ok = (payer: string | undefined, fee: number): Stock => ({ response: { isValid: true, payer }, simResponse: { minResourceFee: String(fee - 100) } });
let s: InstanceType<typeof PolicyAwareScheme>;
beforeEach(() => { s = new PolicyAwareScheme([{ address: Keypair.random().publicKey(), signTransaction: async () => ({ signedTxXdr: '' }) } as never]); });

test('a payment the stock checks pass but that names no payer is refused', async () => {
  next = ok(undefined, 10_000);
  assert.equal((await s.verify({} as never, req())).invalidReason, 'policypass_missing_payer');
});
test('a stock refusal comes back unchanged', async () => {
  next = { response: { isValid: false, invalidReason: 'invalid_exact_stellar_payload_wrong_amount', payer: 'A' } };
  assert.equal((await s.verify({} as never, req())).invalidReason, 'invalid_exact_stellar_payload_wrong_amount');
});
test('an XLM payment whose fee is over half its value is refused', async () => {
  next = ok('A', 60_000);
  assert.equal((await s.verify({} as never, req(100_000n))).invalidReason, 'policypass_fee_exceeds_payment_share');
});
test('settled fees count against the payer, until its daily budget refuses the next payment', async () => {
  next = ok('A', 90_000);
  for (let i = 0; i < 11; i++) assert.equal((await s.settle({} as never, req())).success, true, `payment ${i + 1}`);
  assert.equal(s.feeSpentToday('A'), 990_000);
  assert.equal((await s.verify({} as never, req())).invalidReason, 'policypass_payer_daily_fee_budget_exceeded');
  // Another payer has its own budget.
  next = ok('B', 90_000);
  assert.equal((await s.verify({} as never, req())).isValid, true);
});
test('a refused settlement costs the payer nothing', async () => {
  next = ok('A', 300_000); // over the default per-payment bound
  assert.equal((await s.settle({} as never, req())).success, false);
  assert.equal(s.feeSpentToday('A'), 0);
});
