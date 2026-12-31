// No tracked file may carry a local machine path or a session scratch path.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Built from parts so this file doesn't match itself.
const LOCAL = new RegExp(['/Us' + 'ers/', '/ho' + 'me/[a-z]', '/priv' + 'ate/tmp', 'clau' + 'de-[0-9]'].join('|'));

test('no tracked file contains a local path', () => {
  const root = new URL('..', import.meta.url);
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean);
  assert.ok(files.length > 50, 'git ls-files listed the repo');
  const hits = files.filter((f) => !/\.(wasm|gif|png)$/.test(f)).filter((f) => LOCAL.test(readFileSync(new URL(f, root), 'latin1')));
  assert.deepEqual(hits, []);
});
