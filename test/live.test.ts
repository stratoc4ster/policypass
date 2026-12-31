/**
 * Live on testnet, over HTTP: PolicyPass's /verify refuses tampered payments. Skipped unless LIVE=1 (it needs
 * Friendbot and about two minutes): `LIVE=1 node --test test/live.test.ts`.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Keypair, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { ExactStellarScheme as StellarClient } from '@x402/stellar/exact/client';
import { facilitatorServer } from '../src/server.ts';
import { addAgentRule, clientSigner, createAccount, DAY, deploy, UNIT } from '../src/setup.ts';
import { fund, i128, NETWORK, type RuleKey, RPC_URL, struct, u32, XLM } from '../src/stellar.ts';

const live = process.env.LIVE === '1';
const network = 'stellar:testnet';
let url = '';
let close = () => {};
let limited: RuleKey, loud: RuleKey;
const payee = Keypair.random();

before(async () => {
  if (!live) return;
  const [payer, owner, facilitatorKey] = [Keypair.random(), Keypair.random(), Keypair.random()];
  await fund(payer, payee, facilitatorKey);
  const verifier = await deploy(payer, 'ed25519_verifier');
  const [spendingLimit, loudPolicy] = [await deploy(payer, 'spending_limit'), await deploy(payer, 'loud_policy')];
  const account = await createAccount(payer, owner, verifier, 5n * UNIT);
  const ownerKey = { account, rule: 0, verifier, key: owner };
  limited = (await addAgentRule(ownerKey, payer, Keypair.random(), 'limited', spendingLimit, struct({ spending_limit: i128(2n * UNIT), period_ledgers: u32(DAY) }))).key;
  loud = (await addAgentRule(ownerKey, payer, Keypair.random(), 'loud', loudPolicy, xdr.ScVal.scvVoid())).key;
  // A generous fee policy, so every refusal below is about the payment itself, not its fee.
  const srv = facilitatorServer(facilitatorKey.secret(), { maxFeeStroops: 2_000_000, xlmFeeShare: 10, dailyPayerBudgetStroops: 10_000_000 }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  close = () => srv.close();
});
after(() => close());

const requirements = (over: Record<string, unknown> = {}) =>
  ({ scheme: 'exact', network, asset: XLM, amount: String(UNIT / 10n), payTo: payee.publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true }, ...over });

async function payload(k: RuleKey) {
  const r = requirements();
  return { ...(await new StellarClient(clientSigner(k), { url: RPC_URL }).createPaymentPayload(2, r as never)), accepted: r, resource: { url: 'test' } };
}

async function verify(paymentPayload: unknown, paymentRequirements: unknown) {
  const res = await fetch(`${url}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements }) });
  return res.json() as Promise<{ isValid: boolean; invalidReason?: string }>;
}

test('control: an honest payment from a rule with a spending limit verifies', { skip: !live }, async () => {
  assert.deepEqual(await verify(await payload(limited), requirements()).then((r) => [r.isValid, r.invalidReason]), [true, undefined]);
});

test('a payment checked against a higher amount is refused', { skip: !live }, async () => {
  const r = requirements({ amount: String(UNIT / 10n + 1n) });
  assert.equal((await verify({ ...(await payload(limited)), accepted: r }, r)).invalidReason, 'invalid_exact_stellar_payload_wrong_amount');
});

test('a payment checked against another payee is refused', { skip: !live }, async () => {
  const r = requirements({ payTo: Keypair.random().publicKey() });
  assert.equal((await verify({ ...(await payload(limited)), accepted: r }, r)).invalidReason, 'invalid_exact_stellar_payload_wrong_recipient');
});

test('a transaction whose amount was changed after signing is refused', { skip: !live }, async () => {
  const p = await payload(limited);
  const tx = TransactionBuilder.fromXDR((p.payload as { transaction: string }).transaction, NETWORK);
  const env = tx.toEnvelope();
  if (env.type !== 'envelopeTypeTx') throw new Error('expected a plain transaction envelope');
  const body = env.v1.tx.operations[0]!.body;
  if (body.type !== 'invokeHostFunction' || body.invokeHostFunctionOp.hostFunction.type !== 'hostFunctionTypeInvokeContract') throw new Error('expected a contract call');
  body.invokeHostFunctionOp.hostFunction.invokeContract.args[2] = i128(UNIT); // 1 XLM instead of 0.1
  const r = requirements({ amount: String(UNIT) });
  const tampered = { ...p, accepted: r, payload: { transaction: env.toXDR('base64') } };
  assert.equal((await verify(tampered, r)).invalidReason, 'invalid_exact_stellar_payload_simulation_failed');
});

test('a payment whose policy emits a value event of its own is refused', { skip: !live }, async () => {
  assert.equal((await verify(await payload(loud), requirements())).invalidReason, 'invalid_exact_stellar_payload_value_event_from_other_contract');
});
