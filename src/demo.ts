/**
 * End to end on testnet: an OpenZeppelin smart account whose agent rule carries OpenZeppelin's stock spending_limit
 * pays for an HTTP resource with the unmodified x402 client, resource server middleware and HTTP facilitator client.
 * The stock facilitator refuses the same payment; this one settles it.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { Address, Keypair, Operation, scValToNative, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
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
import { facilitatorServer } from './server.ts';
import { addr, external, fund, i128, NETWORK, type RuleKey, RPC_URL, server, signForAccount, struct, submit, sym, u32, vec, XLM } from './stellar.ts';

const UNIT = 10_000_000n;
const DAY = 17_280; // ledgers at 5 s
const tx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const contract = (c: string) => `https://stellar.expert/explorer/testnet/contract/${c}`;
const wasm = (name: string) => readFileSync(new URL(`../wasm/${name}.wasm`, import.meta.url));

async function deploy(payer: Keypair, name: string, args: xdr.ScVal[] = []) {
  const code = wasm(name);
  await submit(payer, Operation.uploadContractWasm({ wasm: code }));
  const { returnValue } = await submit(payer, Operation.createCustomContract({
    address: new Address(payer.publicKey()), wasmHash: createHash('sha256').update(code).digest(), constructorArgs: args,
  }));
  return Address.fromScVal(returnValue!).toString();
}

/** Call a contract as the smart account, authorized by `k` through its rule. */
async function invokeAs(k: RuleKey, payer: Keypair, target: string, fn: string, args: xdr.ScVal[]) {
  const op = Operation.invokeContractFunction({ contract: target, function: fn, args });
  const account = await server.getAccount(payer.publicKey());
  const sim = await server.simulateTransaction(new TransactionBuilder(account, { fee: '100', networkPassphrase: NETWORK }).addOperation(op).setTimeout(60).build());
  if ('error' in sim) throw new Error(sim.error);
  const auth = await Promise.all((sim.result?.auth ?? []).map((a) => signForAccount(k, a, sim.latestLedger + 60)));
  return submit(payer, Operation.invokeContractFunction({ contract: target, function: fn, args, auth }));
}

const run: Record<string, unknown> = { network: 'stellar:testnet', rpc: RPC_URL, at: new Date().toISOString() };
const [payer, owner, agent, payee, facilitatorKey] = [Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random()];
console.log('Funding throwaway testnet keys with Friendbot...');
await fund(payer, payee, facilitatorKey);

console.log('Deploying OpenZeppelin contracts (stellar-accounts 0.8.0, unchanged)...');
const verifier = await deploy(payer, 'ed25519_verifier');
const spendingLimit = await deploy(payer, 'spending_limit');
const account = await deploy(payer, 'account', [external(verifier, owner)]);
console.log(`  smart account ${contract(account)}`);
await submit(payer, Operation.invokeContractFunction({ contract: XLM, function: 'transfer', args: [addr(payer.publicKey()), addr(account), i128(5n * UNIT)] }));

const ownerKey: RuleKey = { account, rule: 0, verifier, key: owner };
const { sequence } = await server.getLatestLedger();
const added = await invokeAs(ownerKey, payer, account, 'add_context_rule', [
  vec([sym('CallContract'), addr(XLM)]),
  xdr.ScVal.scvString('agent: 2 XLM a day'),
  u32(sequence + 30 * DAY),
  vec([external(verifier, agent)]),
  xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(spendingLimit), val: struct({ spending_limit: i128(2n * UNIT), period_ledgers: u32(DAY) }) })]),
]);
const rule: number = scValToNative(added.returnValue!).id;
console.log(`  agent rule ${rule} with OpenZeppelin's spending_limit (2 XLM a day): ${tx(added.hash)}`);
Object.assign(run, { account, verifier, spendingLimit, rule, ruleTx: added.hash, payee: payee.publicKey() });

const agentKey: RuleKey = { account, rule, verifier, key: agent };
const signer = {
  address: account,
  signAuthEntry: async () => { throw new Error('a contract account signs through authorizeEntry'); },
  authorizeEntry: (entry: xdr.SorobanAuthorizationEntry, _signer: unknown, validUntil: number) => signForAccount(agentKey, entry, validUntil),
};
const network = 'stellar:testnet' as const;
const price = { amount: String(UNIT / 10n), asset: XLM }; // 0.1 XLM

// 1. The stock facilitator, given the same kind of payment, refuses it.
const requirements = { scheme: 'exact', network, asset: XLM, amount: price.amount, payTo: payee.publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } };
const payload = { ...(await new StellarClient(signer, { url: RPC_URL }).createPaymentPayload(2, requirements)), accepted: requirements, resource: { url: 'demo' } } as never;
const stockWith = (maxTransactionFeeStroops?: number) => new StockFacilitator([createEd25519Signer(facilitatorKey.secret(), network)], { rpcConfig: { url: RPC_URL }, ...(maxTransactionFeeStroops ? { maxTransactionFeeStroops } : {}) }).verify(payload, requirements as never);
const stock = await stockWith();
const stockAnyFee = await stockWith(Number.MAX_SAFE_INTEGER);
console.log(`\nStock @x402/stellar facilitator: isValid=${stock.isValid} ${stock.invalidReason ?? ''}`);
console.log(`  ...with no fee ceiling at all: isValid=${stockAnyFee.isValid} ${stockAnyFee.invalidReason ?? ''}`);
run.stock = stock; run.stockAnyFee = stockAnyFee;

// 2. The same flow through this facilitator, over HTTP, with the unmodified x402 middleware and client.
const fac = facilitatorServer(facilitatorKey.secret()).listen(0);
await new Promise((r) => fac.once('listening', r));
const facilitatorUrl = `http://127.0.0.1:${(fac.address() as AddressInfo).port}`;
const app = express();
const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: facilitatorUrl })).register(network, new StellarServer());
app.use(paymentMiddleware({ 'GET /forecast': { accepts: { scheme: 'exact', network, payTo: payee.publicKey(), price }, description: 'A paid forecast' } }, resourceServer));
app.get('/forecast', (_req, res) => { res.json({ forecast: 'clear skies over the testnet' }); });
const web = app.listen(0);
await new Promise((r) => web.once('listening', r));
const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/forecast`;

const client = x402Client.fromConfig({
  schemes: [{ network, client: new StellarClient(signer, { url: RPC_URL }) }],
  spendControls: { allowedAssets: [{ network, asset: XLM, maxAmountPerPayment: String(UNIT) }] },
});
const pay = wrapFetchWithPayment(fetch, client);
/** One paid request; returns the settlement and the fee the facilitator paid for it. */
async function paidRequest(label: string) {
  const res = await pay(url);
  const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
  const settled = header ? decodePaymentResponseHeader(header) : null;
  let fee: number | null = null;
  if (settled?.transaction) {
    const done = await server.getTransaction(settled.transaction);
    // shortcut: the SDK's typings don't expose the decoded result's fee, though it is there.
    fee = done.status === 'SUCCESS' ? Number((done.resultXdr as unknown as { feeCharged: bigint }).feeCharged) : null;
  }
  console.log(`${label}: HTTP ${res.status} ${JSON.stringify(await res.json())}`);
  if (settled?.transaction) console.log(`  paid 0.1 XLM from the smart account: ${tx(settled.transaction)} (fee ${fee} stroops, paid by the facilitator)`);
  return { status: res.status, transaction: settled?.transaction ?? null, feeStroops: fee };
}
const first = await paidRequest('This facilitator, first payment');
const second = await paidRequest('This facilitator, second payment');
run.policyAware = [first, second];
const res = { status: Math.max(first.status, second.status) };
web.close(); fac.close();

writeFileSync(new URL('../demo-run.json', import.meta.url), `${JSON.stringify(run, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 1)}\n`);
if (res.status !== 200 || stock.isValid || stockAnyFee.isValid) process.exitCode = 1;
