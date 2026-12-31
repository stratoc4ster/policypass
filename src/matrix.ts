/**
 * The support matrix, live on testnet: one set of wallets, probed (and honest payments settled) against the stock
 * @x402/stellar facilitator and against PolicyPass, both served over HTTP on local ports. Writes docs/evidence/.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { Keypair } from '@stellar/stellar-sdk';
import { format, presignedPayload, probe, type Row, summary } from './probe.ts';
import type { FeePolicy } from './scheme.ts';
import { clientSigner } from './setup.ts';
import { RPC_URL, XLM } from './stellar.ts';
import { ExactStellarScheme as StellarClient } from '@x402/stellar/exact/client';
import { facilitatorServer } from './server.ts';
import { fund } from './stellar.ts';
import { executableKind, setupWallets } from './wallets.ts';

const listen = async (stock: boolean, feePolicy: Partial<FeePolicy> = {}) => {
  const key = Keypair.random();
  await fund(key);
  const s = facilitatorServer(key.secret(), feePolicy, { stock }).listen(0, '127.0.0.1'); // the URL below is 127.0.0.1, so bind exactly that
  await new Promise((r) => s.once('listening', r));
  s.unref();
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

// The stock code logs every failed simulation. The tampered transaction (amount changed after signing) always fails
// with this auth error, so that one log becomes a short expected line; any other log is printed in full.
const logError = console.error.bind(console);
const TAMPERED = /^Simulation error:.*HostError: Error\(Auth, InvalidAction\)/s;
console.error = (...a: unknown[]) =>
  TAMPERED.test(a.map(String).join(' '))
    ? console.log('  facilitator: simulation refused the tampered transaction, Error(Auth, InvalidAction) (expected)')
    : logError('  (facilitator log)', ...a);

const dir = new URL('../docs/evidence/', import.meta.url);
mkdirSync(dir, { recursive: true });
// A wallet's first payment through a rule costs several times the later ones (it pays rent to extend its state's TTL),
// so the matrix runs PolicyPass twice: once with a fee policy that sponsors that setup (0.2 XLM per payment, up to twice a 0.1 XLM payment's value), settling
// every honest payment, then with the default policy (0.02 XLM per payment) for each wallet's next payment; and the
// stock facilitator sees those next payments too.
const matrixPolicy = { maxFeeStroops: 2_000_000, xlmFeeShare: 2, dailyPayerBudgetStroops: 10_000_000 };
const [stockUrl, defaultUrl, policyPassUrl] = [await listen(true), await listen(false), await listen(false, matrixPolicy)];
const wallets = await setupWallets((s) => console.log(`setup: ${s}`));
const cap85Executable = await executableKind(wallets.contracts.capAccount!);
console.log(`CAP-85 account ${wallets.contracts.capAccount} executable on the ledger: ${cap85Executable}`);
const r = { scheme: 'exact', network: 'stellar:testnet', asset: XLM, amount: '1000000', payTo: wallets.payee.publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } };
const cap85UnmodifiedClient = await new StellarClient(clientSigner(wallets.cap85), { url: RPC_URL }).createPaymentPayload(2, r as never)
  .then(() => 'built', (e) => `failed: ${String(e).split('\n')[0]}`);
console.log(`CAP-85 account, unmodified x402 client: ${cap85UnmodifiedClient}`);
await presignedPayload(wallets.cap85, r); // throws if even the presigned path cannot simulate
const results: Record<string, Row[]> = {};
const runs = [
  ['stock', stockUrl, 'stock @x402/stellar 2.35.0 (default 50,000-stroop fee ceiling)', true],
  ['policypass-default-first', defaultUrl, 'PolicyPass, default fee policy (200,000 stroops per payment), first payments, verify only', false],
  ['policypass-setup-sponsored', policyPassUrl, 'PolicyPass, fee policy 2,000,000 stroops per payment (setup sponsored), first payments', true],
  ['policypass-default-next', defaultUrl, 'PolicyPass, default fee policy (200,000 stroops per payment), next payments', true],
  ['stock-next', stockUrl, 'stock @x402/stellar 2.35.0 (default 50,000-stroop fee ceiling), next payments', true],
] as const;
for (const [name, url, label, settle] of runs) {
  console.log(`\n== ${label} (${url}) ==`);
  const rows = await probe(url, wallets, { settle, log: (l) => console.log(l) });
  results[name] = rows;
  const text = `policypass probe: ${label}, ${new Date().toISOString()}, stellar:testnet\n\n${format(rows)}\n\n${summary(rows)}\n`;
  writeFileSync(new URL(`probe-${name}.txt`, dir), text);
  console.log(`\n${summary(rows)}`);
}
writeFileSync(new URL('matrix.json', dir), `${JSON.stringify({ at: new Date().toISOString(), network: 'stellar:testnet', rpc: RPC_URL, matrixPolicy, contracts: wallets.contracts, cap85Executable, cap85UnmodifiedClient, txs: wallets.txs, results }, null, 1)}\n`);
console.log('\nWrote docs/evidence/probe-*.txt and matrix.json');
