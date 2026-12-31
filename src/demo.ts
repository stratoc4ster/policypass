/**
 * End to end on testnet: an OpenZeppelin smart account whose agent rule carries OpenZeppelin's stock spending_limit
 * pays for an HTTP resource with the unmodified x402 client, resource server middleware and HTTP facilitator client.
 * The stock facilitator refuses the payment; PolicyPass settles it within its fee policy. Then the agent tries to buy
 * more than its rule has left today, and the account's own spending_limit refuses to authorize it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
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
const xlm = (tenths: bigint) => ({ amount: String((tenths * UNIT) / 10n), asset: XLM });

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
  app.use(paymentMiddleware({
    'GET /forecast': { accepts: { scheme: 'exact', network, payTo, price }, description: 'A paid forecast' },
    'GET /report-1.9': { accepts: { scheme: 'exact', network, payTo, price: xlm(19n) }, description: 'A 1.9 XLM report' },
    'GET /report-1.7': { accepts: { scheme: 'exact', network, payTo, price: xlm(17n) }, description: 'A 1.7 XLM report' },
  }, resources));
  app.get('/forecast', (_req, res) => { res.json({ forecast: 'clear skies over the testnet' }); });
  app.get(['/report-1.9', '/report-1.7'], (_req, res) => { res.json({ report: 'a long one' }); });
  return `http://127.0.0.1:${await listen(app)}/forecast`;
}

/** One request through the unmodified x402 fetch client; returns the status, settlement and the fee it cost. */
async function paidRequest(label: string, url: string, k: RuleKey) {
  const client = x402Client.fromConfig({
    schemes: [{ network, client: new StellarClient(clientSigner(k), { url: RPC_URL }) }],
    // The client's own cap is loose (2 XLM a payment) so that the account's on-chain rule is what decides.
    spendControls: { allowedAssets: [{ network, asset: XLM, maxAmountPerPayment: String(2n * UNIT) }] },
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
  if (settled?.transaction) console.log(`  paid from the smart account: ${txLink(settled.transaction)} (fee ${fee} stroops, paid by the facilitator)`);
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

// 4. The rule still holds through x402. 0.2 XLM is spent today of the rule's 2 XLM. A 1.9 XLM report would break the
// limit: the account's spending_limit refuses to authorize it, so the client can't even build the payment. The control:
// a 1.7 XLM report, from the same agent a moment later, fits under the limit and is paid. The account holds 4.8 XLM,
// so the balance is not what refuses the first one.
const buy = async (path: string) => {
  try {
    const r = await paidRequest(`PolicyPass, default fee policy, ${path}`, defaults.replace('/forecast', path), agentKey);
    return { ...r, refusal: r.status === 200 ? null : `HTTP ${r.status}` };
  } catch (e) {
    console.log(`PolicyPass, default fee policy, ${path}: not paid, the x402 client could not build the payment`);
    console.log(`  ${(e as Error).message}`);
    return { status: null, transaction: null, feeStroops: null, refusal: (e as Error).message };
  }
};
console.log('\nThe rule still holds: 0.2 XLM spent today of 2 XLM');
const overLimit = await buy('/report-1.9');
const underLimit = await buy('/report-1.7');
const limitHeld = overLimit.status === null && underLimit.status === 200;
run.spendingLimit = { overLimit, underLimit };

// A run goes to the gitignored .policypass/ so it never dirties the committed evidence; --record refreshes
// demo-run.json, the run the README and site cite.
const record = process.argv.includes('--record');
const out = new URL(record ? '../demo-run.json' : '../.policypass/demo-run.json', import.meta.url);
mkdirSync(new URL('.', out), { recursive: true });
writeFileSync(out, `${JSON.stringify(run, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 1)}\n`);
const ok = !policyPassDefault.isValid && !stock.isValid && !stockAnyFee.isValid && refused.status === 402 && first.status === 200 && second.status === 200 && limitHeld;
console.log(ok ? `\nEverything as expected. Wrote ${record ? 'demo-run.json' : '.policypass/demo-run.json (npm run demo -- --record refreshes the committed demo-run.json)'}.` : '\nUnexpected result: see above.');
process.exit(ok ? 0 : 1);
