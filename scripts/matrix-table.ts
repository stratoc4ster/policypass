/** Print the support matrix in docs/evidence/matrix.json as a Markdown table (docs/MATRIX.md) or HTML rows (`--html`, site). */
import { readFileSync } from 'node:fs';
import type { Row } from '../src/probe.ts';

const m = JSON.parse(readFileSync(new URL('../docs/evidence/matrix.json', import.meta.url), 'utf8')) as { results: Record<string, Row[]> };
const html = process.argv.includes('--html');
const columns = [
  ['stock', 'Stock, first payment'],
  ['stock-next', 'Stock, next payment'],
  ['policypass-default-first', 'PolicyPass default policy, first payment (verify only)'],
  ['policypass-setup-sponsored', 'PolicyPass, first payment (setup sponsored)'],
  ['policypass-default-next', 'PolicyPass default policy, next payment'],
] as const;
const n = (v: number) => v.toLocaleString('en-US');
const link = (h: string) => (html ? `<a href="https://stellar.expert/explorer/testnet/tx/${h}">${h.slice(0, 8)}…</a>` : `[${h.slice(0, 8)}…](https://stellar.expert/explorer/testnet/tx/${h})`);
const short = (r = '') => r.replace(/^invalid_exact_stellar_payload_/, '');
function cell(r: Row | undefined) {
  if (!r) return '';
  if (r.group === 'tamper') return r.got === 'refuse' ? `refused: \`${short(r.reason)}\`` : '**accepted**';
  if (r.settle?.success && r.settle.transaction) return `paid ${link(r.settle.transaction)}, fee ${n(r.settle.feeStroops ?? 0)}`;
  if (r.got === 'pass') return 'verified';
  const fee = r.message?.match(/fee (\d+)/)?.[1];
  return `refused: \`${short(r.reason)}\`${fee ? ` (${n(Number(fee))})` : ''}`;
}
const ids = m.results.stock!.map((r) => r.id);
const label = (id: string) => m.results.stock!.find((r) => r.id === id)!.label;
const cells = (id: string) => columns.map(([k]) => cell(m.results[k]?.find((r) => r.id === id)));
if (html) {
  for (const id of ids) {
    const tamper = m.results.stock!.find((r) => r.id === id)!.group === 'tamper';
    const good = (c: string) => (tamper ? c.startsWith('refused') : c.startsWith('paid') || c === 'verified');
    console.log(`<tr><td>${label(id)}</td>${cells(id).map((c) => `<td class="${good(c) ? 'yes' : 'no'}">${c.replace(/`([^`]+)`/g, '<code>$1</code>')}</td>`).join('')}</tr>`);
  }
} else {
  console.log(`| Payment | ${columns.map(([, t]) => t).join(' | ')} |`);
  console.log(`|---|${columns.map(() => '---').join('|')}|`);
  for (const id of ids) console.log(`| ${label(id)} | ${cells(id).join(' | ')} |`);
}
