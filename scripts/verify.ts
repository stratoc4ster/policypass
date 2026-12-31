/**
 * `npm run verify`: everything a judge can check from a clone, in one command, ending with a PASS/FAIL table.
 * Offline: typecheck, npm test, cargo test (skipped if cargo is not installed). Live on testnet: npm run demo, which
 * writes only to the gitignored .policypass/.
 */
import { spawnSync } from 'node:child_process';
import { delimiter, dirname } from 'node:path';

const ok = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
// cargo on PATH, else the toolchain pinned in rust-toolchain.toml, found through rustup and put first on PATH (its
// proxies are not always on PATH, and cargo needs rustc next to it).
const pinned = spawnSync('rustup', ['which', 'cargo', '--toolchain', '1.100.1'], { encoding: 'utf8' });
const toolchainBin = pinned.status === 0 ? dirname(pinned.stdout.trim()) : null;
const cargo: { cmd: string; args: string[]; env?: NodeJS.ProcessEnv } | null = ok('cargo', ['--version']) ? { cmd: 'cargo', args: ['test'] }
  : toolchainBin ? { cmd: `${toolchainBin}/cargo`, args: ['test'], env: { ...process.env, PATH: `${toolchainBin}${delimiter}${process.env.PATH}` } }
  : null;
const steps: { name: string; cmd: string; args: string[]; env?: NodeJS.ProcessEnv; skip?: string; live?: boolean }[] = [
  { name: 'typecheck', cmd: 'npm', args: ['run', 'typecheck'] },
  { name: 'npm test (offline)', cmd: 'npm', args: ['test'] },
  cargo ? { name: 'cargo test (contracts)', ...cargo } : { name: 'cargo test (contracts)', cmd: '', args: [], skip: 'no cargo and no rustup toolchain 1.100.1' },
  { name: 'npm run demo (live, testnet)', cmd: 'npm', args: ['run', 'demo'], live: true },
];

const rows: [string, string, string][] = [];
for (const s of steps) {
  if (s.skip) { rows.push([s.name, 'SKIP', s.skip]); continue; }
  console.log(`\n=== ${s.name}: ${s.cmd} ${s.args.join(' ')}`);
  const t = Date.now();
  const run = () => spawnSync(s.cmd, s.args, { stdio: 'inherit', env: s.env ?? process.env }).status === 0;
  let passed = run();
  let note = '';
  if (!passed && s.live) {
    // Testnet can drop a submission or run out of a resource for a moment: a live step gets one more run, and says so.
    console.log(`\n=== ${s.name} failed (reason above); testnet can be flaky, so running it once more`);
    passed = run();
    note = passed ? ', passed on the second run (the first failed, see above)' : ', failed twice';
  }
  rows.push([s.name, passed ? 'PASS' : 'FAIL', `${((Date.now() - t) / 1000).toFixed(0)} s${note}`]);
}
const w = Math.max(...rows.map(([n]) => n.length));
console.log(`\n${'step'.padEnd(w)}  result  detail\n${'-'.repeat(w)}  ------  ------`);
for (const [n, res, d] of rows) console.log(`${n.padEnd(w)}  ${res.padEnd(6)}  ${d}`);
const failed = rows.some(([, res]) => res === 'FAIL');
const skipped = rows.some(([, res]) => res === 'SKIP');
console.log(failed ? '\nFAIL' : skipped ? '\nPASS (contract tests skipped: install Rust, or use the dev container)' : '\nPASS');
process.exit(failed ? 1 : 0);
