/**
 * `npm run verify`: everything a judge can check from a clone, in one command, ending with a PASS/FAIL table.
 * Offline: typecheck, npm test, cargo test (skipped if cargo is not installed). Live on testnet: npm run demo, which
 * writes only to the gitignored .policypass/.
 */
import { spawnSync } from 'node:child_process';

const ok = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
// cargo on PATH, else the toolchain pinned in rust-toolchain.toml through rustup (rustup's proxies are not always on PATH).
const cargo: { cmd: string; args: string[] } | null = ok('cargo', ['--version']) ? { cmd: 'cargo', args: ['test'] }
  : ok('rustup', ['run', '1.100.1', 'cargo', '--version']) ? { cmd: 'rustup', args: ['run', '1.100.1', 'cargo', 'test'] }
  : null;
const steps: { name: string; cmd: string; args: string[]; skip?: string }[] = [
  { name: 'typecheck', cmd: 'npm', args: ['run', 'typecheck'] },
  { name: 'npm test (offline)', cmd: 'npm', args: ['test'] },
  cargo ? { name: 'cargo test (contracts)', ...cargo } : { name: 'cargo test (contracts)', cmd: '', args: [], skip: 'no cargo and no rustup toolchain 1.100.1' },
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
const skipped = rows.some(([, res]) => res === 'SKIP');
console.log(failed ? '\nFAIL' : skipped ? '\nPASS (contract tests skipped: install Rust, or use the dev container)' : '\nPASS');
process.exit(failed ? 1 : 0);
