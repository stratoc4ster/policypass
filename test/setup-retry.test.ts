// Setup steps (Friendbot, deploys, rule installs, moving XLM) retry once when testnet drops or delays a request, and
// never retry a real failure. Offline: the RPC calls are canned on rpc.Server's prototype.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Account, Keypair, Operation, rpc, xdr } from '@stellar/stellar-sdk';
import { fund, onSetupRetry, submit, transientSetupError, XLM } from '../src/stellar.ts';

const P = rpc.Server.prototype as unknown as Record<string, unknown>;
const names = ['getAccount', 'prepareTransaction', 'sendTransaction', 'pollTransaction', 'getTransaction', 'fundAddress'];
const real = Object.fromEntries(names.map((n) => [n, P[n]]));
afterEach(() => Object.assign(P, real));
let lines: string[] = [];
beforeEach(() => { lines = []; onSetupRetry((l) => lines.push(l)); });

const failed = (code: 'txBadSeq' | 'txInsufficientBalance') => new xdr.TransactionResult({
  feeCharged: xdr.Int64.fromString('0'), result: code === 'txBadSeq' ? xdr.TransactionResultResult.txBadSeq() : xdr.TransactionResultResult.txInsufficientBalance(), ext: xdr.TransactionResultExt.v0(),
});

/** Run one submit against canned sends and polls; counts the calls. */
async function submitWith(o: { sends: (object | (() => never))[]; polls?: string[]; lateStatus?: string; prepare?: () => never }) {
  const key = Keypair.random();
  const n = { accounts: 0, sends: 0, polls: 0, gets: 0 };
  Object.assign(P, {
    getAccount: async () => new Account(key.publicKey(), String(++n.accounts * 100)),
    prepareTransaction: async (tx: unknown) => { if (o.prepare) o.prepare(); return tx; },
    sendTransaction: async () => { const s = o.sends[n.sends++]; if (typeof s === 'function') s(); return { hash: `h${n.sends}`, latestLedger: 1, ...(s as object) }; },
    pollTransaction: async () => ({ status: o.polls?.[n.polls++] ?? 'SUCCESS' }),
    getTransaction: async () => { n.gets++; return { status: o.lateStatus ?? 'NOT_FOUND' }; },
  });
  const op = Operation.invokeContractFunction({ contract: XLM, function: 'decimals', args: [] });
  const r = await submit(key, op).then((v) => ({ ok: v }), (e: unknown) => ({ err: e }));
  return { ...r, n, log: lines.join('\n') };
}

test('submit: try again later is resubmitted once, visibly, and succeeds', async () => {
  const r = await submitWith({ sends: [{ status: 'TRY_AGAIN_LATER' }, { status: 'PENDING' }] });
  assert.ok('ok' in r);
  assert.equal(r.n.sends, 2);
  assert.match(r.log, /TRY_AGAIN_LATER.*retrying once/);
});
test('submit: a bad sequence number is resubmitted with a refreshed sequence', async () => {
  const r = await submitWith({ sends: [{ status: 'ERROR', errorResult: failed('txBadSeq') }, { status: 'PENDING' }] });
  assert.ok('ok' in r);
  assert.equal(r.n.sends, 2);
  assert.equal(r.n.accounts, 2);
  assert.match(r.log, /txBadSeq/);
});
test('submit: not on chain after polling is resubmitted once', async () => {
  const r = await submitWith({ sends: [{ status: 'PENDING' }, { status: 'PENDING' }], polls: ['NOT_FOUND', 'SUCCESS'] });
  assert.ok('ok' in r);
  assert.equal(r.n.sends, 2);
});
test('submit: a first submission that landed late is kept, not done twice', async () => {
  const r = await submitWith({ sends: [{ status: 'PENDING' }, { status: 'PENDING' }], polls: ['NOT_FOUND'], lateStatus: 'SUCCESS' });
  assert.ok('ok' in r);
  assert.equal(r.n.sends, 1);
  assert.match(r.log, /landed/);
});
test('submit: an RPC error such as -32004 is retried', async () => {
  const r = await submitWith({ sends: [() => { throw { code: -32004, message: 'transaction submission timed out' }; }, { status: 'PENDING' }] });
  assert.ok('ok' in r);
  assert.equal(r.n.sends, 2);
  assert.match(r.log, /-32004/);
});
test('submit: a real failure is not retried', async () => {
  const r = await submitWith({ sends: [{ status: 'ERROR', errorResult: failed('txInsufficientBalance') }, { status: 'PENDING' }] });
  assert.ok('err' in r);
  assert.match(String((r.err as Error).message), /txInsufficientBalance/);
  assert.equal(r.n.sends, 1);
  assert.equal(r.log, '');
});
test('submit: a simulation (contract) error is not retried', async () => {
  const r = await submitWith({ sends: [{ status: 'PENDING' }], prepare: () => { throw new Error('HostError: Error(Contract, #3)'); } });
  assert.ok('err' in r);
  assert.equal(r.n.accounts, 1);
});
test('submit: a retry that fails too throws; no third try', async () => {
  const r = await submitWith({ sends: [{ status: 'TRY_AGAIN_LATER' }, { status: 'TRY_AGAIN_LATER' }, { status: 'PENDING' }] });
  assert.ok('err' in r);
  assert.equal(r.n.sends, 2);
});

test('fund: a Friendbot 5xx is retried once; an account Friendbot already funded is not funded twice', async () => {
  let calls = 0;
  Object.assign(P, {
    fundAddress: async () => { if (calls++ === 0) throw Object.assign(new Error('Request failed with status code 503'), { response: { status: 503 } }); return { status: 'SUCCESS' }; },
    getAccount: async () => { throw new Error('Account not found'); },
  });
  await fund(Keypair.random());
  assert.equal(calls, 2);
  assert.match(lines.join('\n'), /Friendbot.*503.*retrying once/);

  calls = 0; lines = [];
  Object.assign(P, {
    fundAddress: async () => { calls++; throw new Error('timeout of 30000ms exceeded'); },
    getAccount: async (a: string) => new Account(a, '1'), // the first request did fund it
  });
  await fund(Keypair.random());
  assert.equal(calls, 1);
});
test('fund: Friendbot refusing (400) is not retried', async () => {
  let calls = 0;
  Object.assign(P, { fundAddress: async () => { calls++; throw new Error('createAccountAlreadyExist'); } });
  await assert.rejects(fund(Keypair.random()));
  assert.equal(calls, 1);
});

test('transientSetupError: which failures are testnet glitches', () => {
  for (const e of [new Error('send TRY_AGAIN_LATER'), new Error('send ERROR (txBadSeq)'), new Error('transaction ab NOT_FOUND'), { code: -32004, message: 'x' },
    { code: -32603, message: 'internal' }, new Error('fetch failed'), Object.assign(new Error('x'), { code: 'ECONNRESET' }), new Error('Request failed with status code 502')]) {
    assert.equal(transientSetupError(e), true, JSON.stringify(e) + String(e));
  }
  for (const e of [new Error('send ERROR (txInsufficientBalance)'), new Error('HostError: Error(Contract, #3)'), new Error('Account not found: G...'), { code: -32602, message: 'invalid params' },
    new Error('Request failed with status code 400')]) {
    assert.equal(transientSetupError(e), false, String(e));
  }
});
