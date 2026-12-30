import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { checkEvents, type ContractEvent, PolicyAwareScheme } from '../src/scheme.ts';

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
  assert.match(readFileSync(file, 'utf8'), /this\.validateSimulationEvents\(/);
  const scheme = new PolicyAwareScheme([{ address: Keypair.random().publicKey(), signTransaction: async () => ({ signedTxXdr: '' }) } as never]);
  assert.notEqual((scheme as unknown as Record<string, unknown>).validateSimulationEvents, undefined);
  assert.equal(Object.getOwnPropertyNames(PolicyAwareScheme.prototype).includes('validateSimulationEvents'), true);
});
