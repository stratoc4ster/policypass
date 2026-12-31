import assert from 'node:assert/strict';
import { createHash, verify } from 'node:crypto';
import { test } from 'node:test';
import { Keypair, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import { format, summary, type Row } from '../src/probe.ts';
import { passkeySigner } from '../src/wallets.ts';

const verifier = StrKey.encodeContract(Keypair.random().rawPublicKey());
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

test('the passkey signer answers a WebAuthn get the way OpenZeppelin\'s verifier checks it', () => {
  const signer = passkeySigner(verifier);
  assert.equal(signer.key.length, 65);
  assert.equal(signer.key[0], 4);
  for (let i = 0; i < 20; i++) {
    const digest = sha256(Buffer.from(`payload ${i}`));
    const decoded = scValToNative(xdr.ScVal.fromXDR(Buffer.from(scValToNative(signer.sign(digest) as xdr.ScVal) as Uint8Array))) as Record<string, Uint8Array>;
    const sig = Object.fromEntries(Object.entries(decoded).map(([k, v]) => [k, Buffer.from(v)]));
    const client = JSON.parse(sig.client_data!.toString());
    assert.equal(client.type, 'webauthn.get');
    assert.equal(client.challenge, digest.toString('base64url'));
    assert.equal(sig.authenticator_data!.length, 37);
    assert.equal(sig.authenticator_data![32]! & 0x05, 0x05); // user present and verified
    assert.ok(BigInt(`0x${sig.signature!.subarray(32).toString('hex')}`) <= N / 2n, 'low-S');
    const message = Buffer.concat([sig.authenticator_data!, sha256(sig.client_data!)]);
    assert.ok(verify('sha256', message, { key: signer.privateKey, dsaEncoding: 'ieee-p1363' }, sig.signature!));
  }
});

test('the probe summary counts honest payments accepted and tampered ones refused', () => {
  const rows: Row[] = [
    { id: 'a', group: 'honest', label: 'a', expect: 'pass', got: 'pass', ok: true },
    { id: 'b', group: 'honest', label: 'b', expect: 'pass', got: 'refuse', reason: 'invalid_exact_stellar_payload_fee_exceeds_maximum', ok: false },
    { id: 'c', group: 'tamper', label: 'c', expect: 'refuse', got: 'refuse', reason: 'x', ok: true },
  ];
  assert.equal(summary(rows), 'compatibility: 1/2 honest payments accepted · safety: 1/1 tampered payments refused');
  assert.match(format(rows), /FAIL  honest  b .*REFUSE fee_exceeds_maximum/);
});
