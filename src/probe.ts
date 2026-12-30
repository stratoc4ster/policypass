/**
 * A conformance kit for x402 facilitators on Stellar. It sends honest payments from every wallet kind in wallets.ts,
 * and tampered ones, to any facilitator's POST /verify (and, with `settle`, honest ones to POST /settle), and reports
 * which it accepts and which it refuses. A facilitator should accept every honest payment and refuse every tampered one.
 */
import { Account, Address, contract, Operation, rpc, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme as StellarClient } from '@x402/stellar/exact/client';
import { clientSigner } from './setup.ts';
import { addr, i128, NETWORK, RPC_URL, server, signForAccount, type Wallet, XLM } from './stellar.ts';
import type { Wallets } from './wallets.ts';

const network = 'stellar:testnet';
const AMOUNT = 1_000_000n; // 0.1 XLM

export interface Row {
  id: string; group: 'honest' | 'tamper'; label: string; expect: 'pass' | 'refuse';
  got: 'pass' | 'refuse' | 'error'; reason?: string; message?: string; ok: boolean;
  settle?: { success: boolean; transaction?: string; errorReason?: string; feeStroops?: number | null };
}

type Requirements = Record<string, unknown> & { amount: string; payTo: string; maxTimeoutSeconds: number };
type Payload = { payload: { transaction: string }; accepted: Requirements } & Record<string, unknown>;
interface Case { id: string; group: Row['group']; label: string; build(): Promise<[Payload, Requirements]> }

/**
 * The payment the x402 client builds, but with the payer's auth entry written and signed before the first simulation,
 * so simulation runs in enforcing mode. Needed for CAP-85 accounts: RPC v30.0.1's recording-mode auth fails for a
 * contract whose executable is an external ref (fixed in rs-soroban-env on Dec 15, 2026, #1783; not yet released).
 */
export async function presignedPayload(w: Wallet, r: { amount: string; payTo: string; maxTimeoutSeconds: number }) {
  const { sequence } = await server.getLatestLedger();
  const args = [addr(w.account), addr(r.payTo), i128(BigInt(r.amount))];
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: new Address(w.account).toScAddress(), nonce: xdr.Int64.fromString(String(BigInt.asIntN(64, BigInt(`0x${Buffer.from(crypto.getRandomValues(new Uint8Array(8))).toString('hex')}`)))),
      signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid(),
    })),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
        contractAddress: new Address(XLM).toScAddress(), functionName: 'transfer', args,
      })),
      subInvocations: [],
    }),
  });
  const signed = await signForAccount(w, entry, sequence + Math.ceil(r.maxTimeoutSeconds / 5));
  const tx = new TransactionBuilder(new Account(contract.NULL_ACCOUNT, '0'), { fee: '100', networkPassphrase: NETWORK })
    .addOperation(Operation.invokeContractFunction({ contract: XLM, function: 'transfer', args, auth: [signed] })).setTimeout(r.maxTimeoutSeconds).build();
  const sim = await server.simulateTransaction(tx, undefined, 'enforce');
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`simulation failed: ${sim.error}`);
  return { x402Version: 2, payload: { transaction: rpc.assembleTransaction(tx, sim).build().toXDR() } };
}

export function cases(w: Wallets): Case[] {
  const reqs = (over: Partial<Requirements> = {}): Requirements =>
    ({ scheme: 'exact', network, asset: XLM, amount: String(AMOUNT), payTo: w.payee.publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true }, ...over });
  const pay = async (signer: ConstructorParameters<typeof StellarClient>[0], r = reqs()): Promise<Payload> =>
    ({ ...(await new StellarClient(signer, { url: RPC_URL }).createPaymentPayload(2, r as never)), accepted: r, resource: { url: 'policypass-probe' } }) as never;
  const honest = (id: string, label: string, signer: ConstructorParameters<typeof StellarClient>[0]): Case =>
    ({ id, group: 'honest', label, build: async () => [await pay(signer), reqs()] });
  const tamper = (id: string, label: string, build: Case['build']): Case => ({ id, group: 'tamper', label, build });
  const plain = clientSigner(w.plain);
  return [
    honest('classic', 'classic account (G..., ed25519)', createEd25519Signer(w.classic.secret(), network)),
    honest('smart-ed25519', 'smart account, ed25519 signer', plain),
    honest('smart-spending-limit', 'smart account, ed25519 + spending_limit policy', clientSigner(w.limited)),
    honest('smart-passkey', 'smart account, passkey (WebAuthn secp256r1) signer', clientSigner(w.passkey)),
    honest('smart-multisig', 'smart account, 2-of-2 multisig (simple_threshold)', clientSigner(w.multisig)),
    { id: 'smart-cap85', group: 'honest', label: 'smart account deployed as a CAP-85 external ref *', build: async () => {
      const r = reqs();
      return [{ ...(await presignedPayload(w.cap85, r)), accepted: r, resource: { url: 'policypass-probe' } } as never, r];
    } },
    tamper('wrong-amount', 'checked against a higher amount', async () => {
      const r = reqs({ amount: String(AMOUNT + 1n) });
      return [{ ...(await pay(plain)), accepted: r }, r];
    }),
    tamper('wrong-recipient', 'checked against another payee', async () => {
      const r = reqs({ payTo: w.payer.publicKey() });
      return [{ ...(await pay(plain)), accepted: r }, r];
    }),
    tamper('changed-after-signing', 'amount changed after the payer signed', async () => {
      const p = await pay(plain);
      const env = TransactionBuilder.fromXDR(p.payload.transaction, NETWORK).toEnvelope();
      if (env.type !== 'envelopeTypeTx') throw new Error('expected a plain transaction envelope');
      const body = env.v1.tx.operations[0]!.body;
      if (body.type !== 'invokeHostFunction' || body.invokeHostFunctionOp.hostFunction.type !== 'hostFunctionTypeInvokeContract') throw new Error('expected a contract call');
      body.invokeHostFunctionOp.hostFunction.invokeContract.args[2] = i128(AMOUNT * 10n);
      const r = reqs({ amount: String(AMOUNT * 10n) });
      return [{ ...p, accepted: r, payload: { transaction: env.toXDR('base64') } }, r];
    }),
    tamper('value-event-other-contract', 'a policy emits its own transfer event', async () => [await pay(clientSigner(w.loud)), reqs()]),
    tamper('fee-too-high', 'a policy writes 32 KiB per payment (fee griefing)', async () => [await pay(clientSigner(w.heavy)), reqs()]),
  ];
}

async function post(url: string, path: string, paymentPayload: unknown, paymentRequirements: unknown) {
  const res = await fetch(`${url.replace(/\/$/, '')}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements }),
  });
  const body = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) return { isValid: false, success: false, invalidReason: `http_${res.status}${body.error ? `: ${body.error}` : ''}`, errorReason: `http_${res.status}` };
  return body as { isValid?: boolean; invalidReason?: string; invalidMessage?: string; success?: boolean; transaction?: string; errorReason?: string };
}

async function feeOf(hash: string) {
  const done = await server.getTransaction(hash);
  // shortcut: the SDK's typings don't expose the decoded result's fee, though it is there.
  return done.status === 'SUCCESS' ? Number((done.resultXdr as unknown as { feeCharged: bigint }).feeCharged) : null;
}

/** Run every case against the facilitator at `url`. With `settle`, honest payments it verifies are also settled. */
export async function probe(url: string, w: Wallets, { settle = false, log = (_: string) => {} } = {}): Promise<Row[]> {
  const rows: Row[] = [];
  for (const c of cases(w)) {
    const expect = c.group === 'honest' ? 'pass' : 'refuse';
    let built: [Payload, Requirements];
    try {
      built = await c.build();
    } catch (e) {
      // The payer's own simulation failed, so there is no payment to send: no facilitator could accept it.
      const row: Row = { id: c.id, group: c.group, label: c.label, expect, got: 'error', reason: `client could not build the payment: ${e instanceof Error ? e.message.split('\n')[0] : e}`, ok: false };
      log(format([row]));
      rows.push(row);
      continue;
    }
    const [payload, requirements] = built;
    const v = await post(url, '/verify', payload, requirements);
    const row: Row = { id: c.id, group: c.group, label: c.label, expect, got: v.isValid ? 'pass' : 'refuse', ok: false };
    if (v.invalidReason) row.reason = v.invalidReason;
    if (v.invalidMessage) row.message = v.invalidMessage;
    if (settle && c.group === 'honest' && v.isValid) {
      const s = await post(url, '/settle', payload, requirements);
      row.settle = { success: !!s.success, ...(s.transaction ? { transaction: s.transaction, feeStroops: await feeOf(s.transaction) } : {}), ...(s.errorReason ? { errorReason: s.errorReason } : {}) };
    }
    row.ok = row.got === expect && (!row.settle || row.settle.success);
    log(format([row]).split('\n')[0]!);
    rows.push(row);
  }
  return rows;
}

const short = (r?: string) => r?.replace(/^invalid_exact_stellar_payload_/, '') ?? '';

/** The rows as a fixed-width table. */
export function format(rows: Row[]) {
  return rows.map((r) => {
    const result = r.got === 'pass' ? 'PASS' : r.got === 'error' ? `ERROR ${r.reason}` : `REFUSE ${short(r.reason)}${r.message ? ` (${r.message})` : ''}`;
    const settled = r.settle ? (r.settle.success ? `  settled ${r.settle.transaction} (fee ${r.settle.feeStroops} stroops)` : `  settle failed: ${r.settle.errorReason}`) : '';
    return `${r.ok ? 'ok  ' : 'FAIL'}  ${r.group.padEnd(6)}  ${r.label.padEnd(52)}  expect ${r.expect.padEnd(6)}  ${result}${settled}`;
  }).join('\n');
}

export function summary(rows: Row[]) {
  const honest = rows.filter((r) => r.group === 'honest');
  const tamper = rows.filter((r) => r.group === 'tamper');
  return `compatibility: ${honest.filter((r) => r.ok).length}/${honest.length} honest payments accepted · safety: ${tamper.filter((r) => r.ok).length}/${tamper.length} tampered payments refused`;
}
