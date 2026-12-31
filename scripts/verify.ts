/**
 * `npm run verify`: everything a judge can check from a clone, in one command, ending with a PASS/FAIL table.
 * Offline: typecheck, npm test, cargo test (skipped if cargo is not installed). Live on testnet: npm run demo, which
 * writes only to the gitignored .policypass/.
 */
import { spawnSync } from 'node:child_process';

const has = (cmd: string) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0;
const steps: { name: string; cmd: string; args: string[]; skip?: string }[] = [
  { name: 'typecheck', cmd: 'npm', args: ['run', 'typecheck'] },
  { name: 'npm test (offline)', cmd: 'npm', args: ['test'] },
  { name: 'cargo test (contracts)', cmd: 'cargo', args: ['test'], ...(has('cargo') ? {} : { skip: 'cargo not installed' }) },
  { name: 'npm run demo (live, testnet)', cmd: 'npm', args: ['run', 'demo'] },
];

const rows: [string, string, string][] = [];
for (const s of steps) {
  if (s.skip) { rows.push([s.name, 'SKIP', s.skip]); continue; }
  console.log(`\n=== ${s.name}: ${s.cmd} ${s.args.join(' ')}`);
  const t = Date.now();
  const r = spawnSync(s.cmd, s.args, { stdio: 'inherit' });
  rows.push([s.name, r.status === 0 ? 'PASS' : 'FAIL', `${((Date.now() - t) / 1000).toFixed(0)} s`]);
}
const w = Math.max(...rows.map(([n]) => n.length));
console.log(`\n${'step'.padEnd(w)}  result  detail\n${'-'.repeat(w)}  ------  ------`);
for (const [n, res, d] of rows) console.log(`${n.padEnd(w)}  ${res.padEnd(6)}  ${d}`);
const failed = rows.some(([, res]) => res === 'FAIL');
console.log(failed ? '\nFAIL' : '\nPASS');
process.exit(failed ? 1 : 0);
