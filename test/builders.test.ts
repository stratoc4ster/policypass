// The snippets in docs/WALLET_BUILDERS.md, run offline: the facilitator's HTTP interface, a paywall in front of it,
// and the x402 client signer for an OpenZeppelin smart account.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { Address, Keypair, nativeToScVal, scValToNative, StrKey, xdr } from '@stellar/stellar-sdk';
import { paywall } from '../src/paywall.ts';
import { facilitatorServer } from '../src/server.ts';
import { clientSigner } from '../src/setup.ts';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

test('the facilitator serves the x402 HTTP interface: GET /supported lists exact on stellar:testnet', async () => {
  const srv = facilitatorServer(Keypair.random().secret()).listen(0, '127.0.0.1');
  servers.push(srv);
  await new Promise((r) => srv.once('listening', r));
  const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/supported`);
  const body = await res.json() as { kinds: { scheme: string; network: string }[] };
  assert.equal(res.status, 200);
  assert.ok(body.kinds.some((k) => k.scheme === 'exact' && k.network === 'stellar:testnet'), JSON.stringify(body));
});

test('a paywall behind it answers 402 with the price, asset and payee', async () => {
  const payTo = Keypair.random().publicKey();
  const base = await paywall(Keypair.random().secret(), payTo, { '/item-0.5': 5n });
  const res = await fetch(`${base}/item-0.5`);
  assert.equal(res.status, 402);
  const header = res.headers.get('PAYMENT-REQUIRED');
  assert.ok(header, 'PAYMENT-REQUIRED header');
  const required = JSON.parse(Buffer.from(header, 'base64').toString()) as { accepts: { amount: string; asset: string; payTo: string; network: string }[] };
  const [req] = required.accepts;
  assert.deepEqual([req!.amount, req!.asset, req!.payTo, req!.network], ['5000000', 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', payTo, 'stellar:testnet']);
});

test('clientSigner signs an auth entry for the smart account through one rule', async () => {
  const account = StrKey.encodeContract(Keypair.random().rawPublicKey());
  const verifier = StrKey.encodeContract(Keypair.random().rawPublicKey());
  const agent = Keypair.random();
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: new Address(account).toScAddress(), nonce: xdr.Int64.fromString('7'), signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid(),
    })),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
        contractAddress: new Address('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC').toScAddress(), functionName: 'transfer',
        args: [nativeToScVal(Address.fromString(account)), nativeToScVal(Address.fromString(agent.publicKey())), nativeToScVal(1n, { type: 'i128' })],
      })),
      subInvocations: [],
    }),
  });
  const signed = await clientSigner({ account, rule: 3, verifier, key: agent }).authorizeEntry(entry, undefined, 1234);
  // shortcut: this SDK's XDR objects expose fields as properties; typed loosely here.
  const creds = (signed as unknown as { credentials: { address: { signatureExpirationLedger: number; signature: xdr.ScVal } } }).credentials.address;
  assert.equal(creds.signatureExpirationLedger, 1234);
  const payload = scValToNative(creds.signature) as { context_rule_ids: number[]; signers: Record<string, Uint8Array> };
  assert.deepEqual(payload.context_rule_ids, [3]);
  const sigs = Object.values(payload.signers);
  assert.equal(sigs.length, 1);
  assert.equal(sigs[0]!.length, 64); // one Ed25519 signature, for the agent's External signer on the rule
});
