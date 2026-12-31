import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { test } from 'node:test';
import { derToLowS } from '../src/browser-passkey.ts';

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const int = (n: bigint) => { let h = n.toString(16); if (h.length % 2) h = `0${h}`; if (parseInt(h.slice(0, 2), 16) >= 0x80) h = `00${h}`; return Buffer.concat([Buffer.from([2, h.length / 2]), Buffer.from(h, 'hex')]); };
const der = (r: bigint, s: bigint) => { const body = Buffer.concat([int(r), int(s)]); return Buffer.concat([Buffer.from([0x30, body.length]), body]); };

test('authenticator DER signatures, high or low S, become raw low-S signatures that still verify', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  for (let i = 0; i < 20; i++) {
    const msg = Buffer.from(`message ${i}`);
    const rs = sign('sha256', msg, { key: privateKey, dsaEncoding: 'ieee-p1363' });
    const r = BigInt(`0x${rs.subarray(0, 32).toString('hex')}`), s = BigInt(`0x${rs.subarray(32).toString('hex')}`);
    for (const variant of [s, N - s]) { // (r, s) and (r, N - s) are both valid; Soroban takes only the low one
      const raw = derToLowS(der(r, variant));
      assert.equal(raw.length, 64);
      assert.ok(BigInt(`0x${raw.subarray(32).toString('hex')}`) <= N / 2n, 'low-S');
      assert.ok(verify('sha256', msg, { key: publicKey, dsaEncoding: 'ieee-p1363' }, raw));
    }
  }
});
