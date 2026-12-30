/**
 * End to end on testnet: an OpenZeppelin smart account whose agent rule carries OpenZeppelin's stock spending_limit
 * pays for an HTTP resource with the unmodified x402 client, resource server middleware and HTTP facilitator client.
 * The stock facilitator refuses the payment; PolicyPass settles it within its fee policy.
 */
import { writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { Keypair } from '@stellar/stellar-sdk';
import { x402Client } from '@x402/core/client';
import { decodePaymentResponseHeader } from '@x402/core/http';
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { paymentMiddleware } from '@x402/express';
import { wrapFetchWithPayment } from '@x402/fetch';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme as StellarClient } from '@x402/stellar/exact/client';
import { ExactStellarScheme as StockFacilitator } from '@x402/stellar/exact/facilitator';
import { ExactStellarScheme as StellarServer } from '@x402/stellar/exact/server';
import express from 'express';
import type { FeePolicy } from './scheme.ts';
import { facilitatorServer } from './server.ts';
import { addAgentRule, clientSigner, contractLink, createAccount, DAY, deploy, txLink, UNIT } from './setup.ts';
import { fund, i128, type RuleKey, RPC_URL, server, struct, u32, XLM } from './stellar.ts';

const network = 'stellar:testnet' as const;
const price = { amount: String(UNIT / 10n), asset: XLM }; // 0.1 XLM

/** A PolicyPass facilitator and a paid route behind it, both on local ports; returns the route's URL. */
async function paidRoute(facilitatorSecret: string, payTo: string, feePolicy: Partial<FeePolicy> = {}) {
  const listen = async (s: { listen(p: number): import('node:http').Server }) => {
    const h = s.listen(0);
    await new Promise((r) => h.once('listening', r));
    h.unref();
    return (h.address() as AddressInfo).port;
  };
  const facilitatorUrl = `http://127.0.0.1:${await listen(facilitatorServer(facilitatorSecret, feePolicy))}`;
  const app = express();
  const resources = new x402ResourceServer(new HTTPFacilitatorClient({ url: facilitatorUrl })).register(network, new StellarServer());
  app.use(paymentMiddleware({ 'GET /forecast': { accepts: { scheme: 'exact', network, payTo, price }, description: 'A paid forecast' } }, resources));
  app.get('/forecast', (_req, res) => { res.json({ forecast: 'clear skies over the testnet' }); });
  return `http://127.0.0.1:${await listen(app)}/forecast`;
}

/** One request through the unmodified x402 fetch client; returns the status, settlement and the fee it cost. */
async function paidRequest(label: string, url: string, k: RuleKey) {
  const client = x402Client.fromConfig({
    schemes: [{ network, client: new StellarClient(clientSigner(k), { url: RPC_URL }) }],
    spendControls: { allowedAssets: [{ network, asset: XLM, maxAmountPerPayment: String(UNIT) }] },
  });
  const res = await wrapFetchWithPayment(fetch, client)(url);
  const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
  const settled = header ? decodePaymentResponseHeader(header) : null;
  let fee: number | null = null;
  if (settled?.transaction) {
    const done = await server.getTransaction(settled.transaction);
    // shortcut: the SDK's typings don't expose the decoded result's fee, though it is there.
    fee = done.status === 'SUCCESS' ? Number((done.resultXdr as unknown as { feeCharged: bigint }).feeCharged) : null;
  }
  const body = await res.text();
  console.log(`${label}: HTTP ${res.status} ${res.status === 200 ? body : ''}`);
  if (settled?.transaction) console.log(`  paid 0.1 XLM from the smart account: ${txLink(settled.transaction)} (fee ${fee} stroops, paid by the facilitator)`);
  return { status: res.status, transaction: settled?.transaction ?? null, feeStroops: fee };
}

const run: Record<string, unknown> = { network, rpc: RPC_URL, at: new Date().toISOString() };
const [payer, owner, agent, payee, facilitatorKey] = [Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random()];
console.log('Funding throwaway testnet keys with Friendbot...');
await fund(payer, payee, facilitatorKey);
console.log('Deploying OpenZeppelin contracts (stellar-accounts 0.8.0, unchanged)...');
const verifier = await deploy(payer, 'ed25519_verifier');
const spendingLimit = await deploy(payer, 'spending_limit');
const account = await createAccount(payer, owner, verifier, 5n * UNIT);
console.log(`  smart account ${contractLink(account)}`);
const added = await addAgentRule({ account, rule: 0, verifier, key: owner }, payer, agent, 'agent: 2 XLM a day', spendingLimit,
  struct({ spending_limit: i128(2n * UNIT), period_ledgers: u32(DAY) }));
const agentKey = added.key;
console.log(`  agent rule ${agentKey.rule} with OpenZeppelin's spending_limit (2 XLM a day): ${txLink(added.hash)}`);
Object.assign(run, { account, verifier, spendingLimit, rule: agentKey.rule, ruleTx: added.hash, payee: payee.publicKey() });

// 1. The stock facilitator refuses the payment.
const requirements = { scheme: 'exact', network, asset: XLM, amount: price.amount, payTo: payee.publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } };
const payload = { ...(await new StellarClient(clientSigner(agentKey), { url: RPC_URL }).createPaymentPayload(2, requirements)), accepted: requirements, resource: { url: 'demo' } } as never;
const stockWith = (maxTransactionFeeStroops?: number) => new StockFacilitator([createEd25519Signer(facilitatorKey.secret(), network)], { rpcConfig: { url: RPC_URL }, ...(maxTransactionFeeStroops ? { maxTransactionFeeStroops } : {}) }).verify(payload, requirements as never);
const stock = await stockWith();
const stockAnyFee = await stockWith(Number.MAX_SAFE_INTEGER);
console.log(`\nStock @x402/stellar facilitator: isValid=${stock.isValid} ${stock.invalidReason ?? ''} ${stock.invalidMessage ?? ''}`);
console.log(`  ...with no fee ceiling at all: isValid=${stockAnyFee.isValid} ${stockAnyFee.invalidReason ?? ''}`);
Object.assign(run, { stock, stockAnyFee });
const { PolicyAwareScheme } = await import('./scheme.ts');
const policyPassDefault = await new PolicyAwareScheme([createEd25519Signer(facilitatorKey.secret(), network)], { rpcConfig: { url: RPC_URL } }).verify(payload, requirements as never);
console.log(`PolicyPass, default fee policy, same payment: isValid=${policyPassDefault.isValid} ${policyPassDefault.invalidReason ?? ''} ${policyPassDefault.invalidMessage ?? ''}`);
run.policyPassDefaultVerify = policyPassDefault;

// 2. PolicyPass with its default fee policy refuses the rule's first payment, which writes the policy's state.
const defaults = await paidRoute(facilitatorKey.secret(), payee.publicKey());
const refused = await paidRequest('\nPolicyPass, default fee policy, first payment', defaults, agentKey);
// 3. An operator who agrees to sponsor a new rule's setup raises the bounds for it; later payments fit the defaults.
const generous = await paidRoute(facilitatorKey.secret(), payee.publicKey(), { maxFeeStroops: 1_000_000, xlmFeeShare: 1, dailyPayerBudgetStroops: 2_000_000 });
const first = await paidRequest('PolicyPass, setup sponsored (fee bound 1,000,000), first payment', generous, agentKey);
const second = await paidRequest('PolicyPass, default fee policy, second payment', defaults, agentKey);
run.policyPass = { refusedByDefault: refused, setupSponsored: first, defaultPolicy: second };

writeFileSync(new URL('../demo-run.json', import.meta.url), `${JSON.stringify(run, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 1)}\n`);
const ok = !policyPassDefault.isValid && !stock.isValid && !stockAnyFee.isValid && refused.status === 402 && first.status === 200 && second.status === 200;
console.log(ok ? '\nEverything as expected. Wrote demo-run.json.' : '\nUnexpected result: see above.');
process.exit(ok ? 0 : 1);
