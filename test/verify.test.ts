// Tampered and mismatched payments through PolicyAwareScheme.verify, offline. The checks before simulation run on a
// real signed-shape transaction; for the ones after it, the RPC simulation is replaced by a canned response.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Account, Address, Keypair, nativeToScVal, Networks, Operation, rpc, SorobanDataBuilder, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { PolicyAwareScheme } from '../src/scheme.ts';

const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const c = () => StrKey.encodeContract(Keypair.random().rawPublicKey());
const [payer, policy] = [c(), c()];
const payTo = Keypair.random().publicKey();
const AMOUNT = 1_000_000n;

const logged: string[] = [];
const scheme = (maxFeeStroops?: number) =>
  new PolicyAwareScheme([{ address: Keypair.random().publicKey(), signTransaction: async () => ({ signedTxXdr: '' }) } as never],
    { ...(maxFeeStroops ? { feePolicy: { maxFeeStroops } } : {}), log: (l) => logged.push(l) });

const payment = (o: { asset?: string; to?: string; amount?: bigint } = {}) => {
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeContractFunction({
      contract: o.asset ?? XLM, function: 'transfer',
      args: [nativeToScVal(Address.fromString(payer)), nativeToScVal(Address.fromString(o.to ?? payTo)), nativeToScVal(o.amount ?? AMOUNT, { type: 'i128' })],
    }))
    .setTimeout(60).build();
  return { x402Version: 2, accepted: { scheme: 'exact', network: 'stellar:testnet' }, payload: { transaction: tx.toXDR() } } as never;
};
const requirements = { scheme: 'exact', network: 'stellar:testnet', asset: XLM, payTo, amount: AMOUNT.toString(), maxTimeoutSeconds: 60 } as never;
const verify = async (s: PolicyAwareScheme, p = payment()) => (await s.verify(p, requirements)).invalidReason;

const event = (contract: string, name: string, ...rest: xdr.ScVal[]) => new xdr.DiagnosticEvent({
  inSuccessfulContractCall: true,
  event: new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(), contractId: (Address.fromString(contract).toScAddress() as unknown as { contractId: never }).contractId, type: xdr.ContractEventType.contract,
    body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics: [xdr.ScVal.scvSymbol(name), ...rest], data: nativeToScVal(AMOUNT, { type: 'i128' }) })),
  }),
});
const addr = (a: string) => nativeToScVal(Address.fromString(a));
const theTransfer = () => event(XLM, 'transfer', addr(payer), addr(payTo), nativeToScVal('native'));

const realSimulate = rpc.Server.prototype.simulateTransaction;
const simulate = (sim: object) => { rpc.Server.prototype.simulateTransaction = async () => ({ latestLedger: 1, _parsed: true, ...sim }) as never; };
afterEach(() => { rpc.Server.prototype.simulateTransaction = realSimulate; });

test('checked against another asset: refused before simulation', async () =>
  assert.equal(await verify(scheme(), payment({ asset: c() })), 'invalid_exact_stellar_payload_wrong_asset'));
test('checked against another payee: refused', async () =>
  assert.equal(await verify(scheme(), payment({ to: Keypair.random().publicKey() })), 'invalid_exact_stellar_payload_wrong_recipient'));
test('checked against a higher amount: refused', async () =>
  assert.equal(await verify(scheme(), payment({ amount: AMOUNT - 1n })), 'invalid_exact_stellar_payload_wrong_amount'));
test('a transaction that does not parse: refused', async () => {
  const s = scheme(); const quiet = console.error; console.error = () => {};
  try { assert.equal(await verify(s, { x402Version: 2, accepted: { scheme: 'exact', network: 'stellar:testnet' }, payload: { transaction: 'AAAA' } } as never), 'invalid_exact_stellar_payload_malformed'); }
  finally { console.error = quiet; }
});

test('amount changed after the payer signed: simulation fails, refused', async () => {
  simulate({ error: 'HostError: Error(Auth, InvalidAction)', events: [] });
  const logged: unknown[] = []; const quiet = console.error; console.error = (...a) => logged.push(...a);
  try { assert.equal(await verify(scheme()), 'invalid_exact_stellar_payload_simulation_failed'); }
  finally { console.error = quiet; }
  assert.match(logged.join(' '), /Auth, InvalidAction/);
});
test('over the default 200,000-stroop fee bound: refused', async () => {
  simulate({ minResourceFee: '734331', transactionData: {}, events: [theTransfer()] });
  assert.equal(await verify(scheme()), 'invalid_exact_stellar_payload_fee_exceeds_maximum');
  // The 402 carries only the reason, so the facilitator logs the fee it refused.
  assert.match(logged.at(-1) ?? '', /facilitator: refused invalid_exact_stellar_payload_fee_exceeds_maximum: simulation-derived fee 734431 stroops exceeds ceiling 200000 stroops/);
});
test('a policy emits its own transfer event: refused even with fees sponsored', async () => {
  simulate({ minResourceFee: '500000', transactionData: {}, events: [theTransfer(), event(policy, 'transfer', addr(payer), addr(payer))] });
  assert.equal(await verify(scheme(1_000_000)), 'invalid_exact_stellar_payload_value_event_from_other_contract');
});
test('a policy approves a spender next to the payment: refused', async () => {
  simulate({ minResourceFee: '50000', transactionData: {}, events: [theTransfer(), event(policy, 'approve', addr(payer), addr(policy))] });
  assert.equal(await verify(scheme()), 'invalid_exact_stellar_payload_value_event_from_other_contract');
});
test('the asset moves value twice: refused', async () => {
  simulate({ minResourceFee: '50000', transactionData: {}, events: [theTransfer(), theTransfer()] });
  assert.equal(await verify(scheme()), 'invalid_exact_stellar_payload_multiple_asset_events');
});

// Settlement, offline: the RPC's submit and status calls are canned too.
const realRpc = { send: rpc.Server.prototype.sendTransaction, get: rpc.Server.prototype.getTransaction, account: rpc.Server.prototype.getAccount };
afterEach(() => Object.assign(rpc.Server.prototype, { sendTransaction: realRpc.send, getTransaction: realRpc.get, getAccount: realRpc.account }));
const settleWith = async (sends: object[], maxFeeStroops?: number) => {
  simulate({ minResourceFee: '50000', transactionData: new SorobanDataBuilder(), events: [theTransfer()] });
  const key = Keypair.random().publicKey();
  let sent = 0;
  Object.assign(rpc.Server.prototype, {
    getAccount: async () => new Account(key, '1'),
    sendTransaction: async () => ({ hash: `h${sent}`, latestLedger: 1, ...sends[sent++] }),
    getTransaction: async () => ({ status: 'SUCCESS' }),
  });
  const lines: string[] = [];
  const s = new PolicyAwareScheme([{ address: key, signTransaction: async (x: string) => ({ signedTxXdr: x }) } as never],
    { feePolicy: maxFeeStroops ? { maxFeeStroops } : {}, log: (l: string) => lines.push(l) });
  // The auth-entry checks after the fee policy need a real signed payment and Horizon; a valid verification stands in.
  if (!maxFeeStroops) s.verifyWithFee = async () => ({ response: { isValid: true, payer }, simResponse: { minResourceFee: '50000', transactionData: new SorobanDataBuilder() }, fee: 50_100 }) as never;
  const settled = await s.settle(payment(), requirements);
  return { settled, sent, log: lines.join('\n') };
};

test('settle: testnet says try again later; resubmitted once, visibly, and paid', async () => {
  const r = await settleWith([{ status: 'TRY_AGAIN_LATER' }, { status: 'PENDING' }]);
  assert.equal(r.settled.success, true);
  assert.equal(r.sent, 2);
  assert.match(r.log, /TRY_AGAIN_LATER.*retrying once/);
});
test('settle: a bad sequence number is resubmitted once with a fresh one', async () => {
  const r = await settleWith([{ status: 'ERROR', errorResult: { result: { type: 'txBadSeq' } } }, { status: 'PENDING' }]);
  assert.equal(r.settled.success, true);
  assert.equal(r.sent, 2);
});
test('settle: a retry that fails too is reported with both results, no third try', async () => {
  const r = await settleWith([{ status: 'TRY_AGAIN_LATER' }, { status: 'TRY_AGAIN_LATER' }, { status: 'PENDING' }]);
  assert.equal(r.settled.success, false);
  assert.equal(r.sent, 2);
  assert.match(r.log, /settlement failed: settle_exact_stellar_transaction_submission_retryable: Soroban RPC sendTransaction returned status TRY_AGAIN_LATER/);
});
test('settle: a non-transient submission error is not retried', async () => {
  const r = await settleWith([{ status: 'ERROR', errorResult: { result: { type: 'txInsufficientBalance' } } }, { status: 'PENDING' }]);
  assert.equal(r.settled.success, false);
  assert.equal(r.sent, 1);
  assert.doesNotMatch(r.log, /retrying/);
});
test('settle: a policy refusal is never retried and nothing is submitted', async () => {
  const r = await settleWith([{ status: 'PENDING' }], 40_000);
  assert.equal(r.settled.success, false);
  assert.equal(r.settled.errorReason, 'invalid_exact_stellar_payload_fee_exceeds_maximum');
  assert.equal(r.sent, 0);
  assert.doesNotMatch(r.log, /retrying/);
});
