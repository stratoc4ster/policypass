#!/usr/bin/env node
/**
 * policypass probe <facilitator-url> [--settle] [--out result.json]
 *   Sets up every wallet kind on testnet with throwaway keys, then sends honest and tampered payments to the
 *   facilitator and prints a pass/refuse matrix. Exits 1 if the facilitator accepts any tampered payment.
 */
import { writeFileSync } from 'node:fs';
import { format, probe, summary } from './probe.ts';
import { setupWallets } from './wallets.ts';

const [command, url, ...rest] = process.argv.slice(2);
if (command !== 'probe' || !url) {
  console.error('usage: policypass probe <facilitator-url> [--settle] [--out result.json]');
  process.exit(2);
}
const settle = rest.includes('--settle');
const out = rest[rest.indexOf('--out') + 1];
const supported = await fetch(`${url.replace(/\/$/, '')}/supported`).then((r) => r.json()).catch((e) => { throw new Error(`no facilitator at ${url}: ${e}`); });
console.log(`policypass probe ${url} (stellar:testnet${settle ? ', settling honest payments' : ''})`);
console.log(`facilitator supports: ${JSON.stringify(supported.kinds ?? supported)}`);
const wallets = await setupWallets((s) => console.log(`  setup: ${s}`));
const rows = await probe(url, wallets, { settle, log: (line) => console.log(line) });
console.log(`\n${format(rows)}\n\n${summary(rows)}`);
if (rest.includes('--out') && out) writeFileSync(out, `${JSON.stringify({ url, at: new Date().toISOString(), contracts: wallets.contracts, txs: wallets.txs, rows }, null, 1)}\n`);
process.exit(rows.some((r) => r.group === 'tamper' && r.got === 'pass') ? 1 : 0);
