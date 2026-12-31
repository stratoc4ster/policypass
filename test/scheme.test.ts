import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { checkEvents, type ContractEvent, DEFAULT_FEE_POLICY, feeRefusal, onChainResult, PolicyAwareScheme, settleFailure } from '../src/scheme.ts';

const c = () => StrKey.encodeContract(Keypair.random().rawPublicKey());
const [asset, payer, payee, policy, other] = [c(), c(), Keypair.random().publicKey(), c(), c()];
const transfer = (over: Partial<ContractEvent> = {}): ContractEvent =>
  ({ contract: asset, name: 'transfer', topics: ['transfer', payer, payee, 'native'], data: 100n, ...over });
const check = (events: ContractEvent[]) => checkEvents(events, payer, payee, 100n, asset);

test('the plain transfer passes, as with the stock facilitator', () => assert.equal(check([transfer()]), undefined));

test('a policy event next to the transfer passes: the case the stock facilitator refuses', () => {
  const enforced: ContractEvent = { contract: policy, name: 'spending_limit_enforced', topics: ['spending_limit_enforced', payer], data: {} };
  assert.equal(check([enforced, transfer()]), undefined);
});

test('an event with no symbol topic from another contract passes', () =>
  assert.equal(check([{ contract: policy, name: null, topics: [], data: null }, transfer()]), undefined));

test('a second transfer of the asset is refused', () =>
  assert.equal(check([transfer(), transfer()]), 'invalid_exact_stellar_payload_multiple_asset_events'));

test('an approve on the asset next to the transfer is refused', () =>
  assert.equal(check([transfer(), transfer({ name: 'approve', topics: ['approve', payer, other] })]), 'invalid_exact_stellar_payload_multiple_asset_events'));

test('any other contract moving value is refused', () =>
  assert.equal(check([transfer(), transfer({ contract: other })]), 'invalid_exact_stellar_payload_value_event_from_other_contract'));

test('a mint from a policy contract is refused', () =>
  assert.equal(check([transfer(), { contract: policy, name: 'mint', topics: ['mint', payer], data: 1n }]), 'invalid_exact_stellar_payload_value_event_from_other_contract'));

test('no transfer is refused', () => assert.equal(check([]), 'invalid_exact_stellar_payload_no_transfer_events'));
test('the wrong payee is refused', () => assert.equal(check([transfer({ topics: ['transfer', payer, other, 'native'] })]), 'invalid_exact_stellar_payload_event_wrong_to'));
test('the wrong payer is refused', () => assert.equal(check([transfer({ topics: ['transfer', other, payee, 'native'] })]), 'invalid_exact_stellar_payload_event_wrong_from'));
test('the wrong amount is refused', () => assert.equal(check([transfer({ data: 101n })]), 'invalid_exact_stellar_payload_event_wrong_amount'));
test('a burn on the asset instead of the transfer is refused', () =>
  assert.equal(check([transfer({ name: 'burn', topics: ['burn', payer] })]), 'invalid_exact_stellar_payload_event_not_transfer'));

test('the stock facilitator still routes its event check through the method this one replaces', () => {
  const file = createRequire(import.meta.url).resolve('@x402/stellar/exact/facilitator');
  const source = readFileSync(file, 'utf8');
  assert.match(source, /this\.validateSimulationEvents\(/);
  assert.match(source, /await this\._verify\(payload, requirements\)/);
  const scheme = new PolicyAwareScheme([{ address: Keypair.random().publicKey(), signTransaction: async () => ({ signedTxXdr: '' }) } as never]);
  assert.notEqual((scheme as unknown as Record<string, unknown>).validateSimulationEvents, undefined);
  assert.equal(Object.getOwnPropertyNames(PolicyAwareScheme.prototype).includes('validateSimulationEvents'), true);
});

const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const fees = (fee: number, amount = 1_000_000n, spent = 0, assetId = XLM) => feeRefusal(fee, assetId, amount, spent, DEFAULT_FEE_POLICY);

test('by default a 76,252-stroop fee on a 0.1 XLM payment passes (the live second payment)', () => assert.equal(fees(76_252), undefined));
test('by default the first payment of a new rule, 734,331 stroops, is refused', () => assert.equal(fees(734_331), 'invalid_exact_stellar_payload_fee_exceeds_maximum'));
test('an XLM payment whose fee is over half its value is refused', () => assert.equal(fees(60_000, 100_000n), 'policypass_fee_exceeds_payment_share'));
test('the share rule does not apply to other assets, whose units are not stroops', () => assert.equal(fees(60_000, 100_000n, 0, asset), undefined));
test('a payer over its daily budget is refused', () => assert.equal(fees(76_252, 1_000_000n, 950_000), 'policypass_payer_daily_fee_budget_exceeded'));
test('a generous policy lets the first payment through', () =>
  assert.equal(feeRefusal(734_331, XLM, 1_000_000n, 0, { maxFeeStroops: 1_000_000, xlmFeeShare: 1, dailyPayerBudgetStroops: 5_000_000 }), undefined));
test('the scheme passes its fee ceiling to the stock check', () => {
  const scheme = new PolicyAwareScheme([{ address: Keypair.random().publicKey(), signTransaction: async () => ({ signedTxXdr: '' }) } as never], { feePolicy: { maxFeeStroops: 123 } });
  assert.equal(scheme.feePolicy.maxFeeStroops, 123);
  assert.equal((scheme as unknown as { maxTransactionFeeStroops: number }).maxTransactionFeeStroops, 123);
});

test('a failed settlement says why: the facilitator reason and the network result', () => {
  assert.equal(settleFailure({ errorReason: 'settle_exact_stellar_transaction_submission_failed', errorMessage: 'Soroban RPC sendTransaction returned status ERROR (txBadSeq)' }),
    'settle_exact_stellar_transaction_submission_failed: Soroban RPC sendTransaction returned status ERROR (txBadSeq)');
  // The x402 resource server copies the reason into an empty message; print it once.
  assert.equal(settleFailure({ errorReason: 'policypass_fee_exceeds_payment_share', errorMessage: 'policypass_fee_exceeds_payment_share' }), 'policypass_fee_exceeds_payment_share');
  assert.equal(settleFailure({}), 'settlement failed (no reason given)');
});

test('a submitted transaction that did not succeed is described by its on-chain status', () => {
  assert.equal(onChainResult({ status: 'NOT_FOUND' } as never), 'not on chain after polling (dropped or timed out)');
  assert.equal(onChainResult({ status: 'FAILED', resultXdr: { result: { type: 'txFailed' } } } as never), 'failed on chain (txFailed)');
  assert.equal(onChainResult({ status: 'SUCCESS' } as never), 'succeeded on chain');
});
