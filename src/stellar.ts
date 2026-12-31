import { Address, authorizeEntry, hash, Keypair, nativeToScVal, Networks, rpc, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

export const RPC_URL = process.env.RPC_URL ?? 'https://soroban-testnet.stellar.org';
export const NETWORK = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);
/** The native XLM Stellar Asset Contract on testnet. */
export const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

export const sym = (s: string) => xdr.ScVal.scvSymbol(s);
export const addr = (a: string) => new Address(a).toScVal();
export const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
export const u32 = (n: number) => xdr.ScVal.scvU32(n);
export const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
export const vec = (v: xdr.ScVal[]) => xdr.ScVal.scvVec(v);
/** A Soroban #[contracttype] struct: a map keyed by field name, in sorted order. */
export const struct = (o: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: o[k]! })));

let retryLog: (line: string) => void = console.log;
/** Where a setup retry is reported (default: console.log); the browser demo shows each as a step. */
export const onSetupRetry = (log: (line: string) => void) => { retryLog = log; };

/**
 * Whether a setup request failed because testnet dropped, delayed or briefly refused it, worth one more try: the same
 * cases settlement retries (transientSettleFailure in scheme.ts). Try again later, a stale sequence number, not on
 * chain after polling, an RPC error (JSON-RPC server error such as -32004, timeout, dropped connection), Friendbot's 5xx.
 * Anything else (a simulation or contract error, another result code, a 4xx) is a real failure.
 */
export function transientSetupError(e: unknown) {
  const { code, message, response } = (e ?? {}) as { code?: unknown; message?: unknown; response?: { status?: number } };
  if (typeof code === 'number') return code === -32603 || (code <= -32000 && code >= -32099);
  if (typeof code === 'string' && /^(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|EPIPE|ERR_NETWORK|UND_ERR)/.test(code)) return true;
  if ((response?.status ?? 0) >= 500) return true;
  const m = String(message ?? e);
  return /TRY_AGAIN_LATER|\btxBadSeq\b|\bNOT_FOUND\b/.test(m) || /status code 5\d\d|timeout|timed out|fetch failed|socket hang up|network error/i.test(m);
}

const describe = (e: unknown) => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  return typeof code === 'number' ? `RPC error ${code}: ${String(message)}` : String(message ?? e);
};

/**
 * Run a setup request; when testnet drops or delays it, run it once more, and say so. `landed` checks first whether
 * the failed attempt took effect after all (a late transaction, an account Friendbot did fund): then it isn't redone.
 */
async function retryOnce<T>(what: string, attempt: () => Promise<T>, landed?: () => Promise<T | undefined>): Promise<T> {
  try {
    return await attempt();
  } catch (e) {
    if (!transientSetupError(e)) throw e;
    const already = await landed?.().catch(() => undefined);
    if (already !== undefined) { retryLog(`setup: ${what}: ${describe(e)}, but it landed after all; not redone`); return already; }
    retryLog(`setup: ${what}: ${describe(e)}; testnet can drop a request, so retrying once`);
    const result = await attempt();
    retryLog(`setup: the retry of ${what} succeeded`);
    return result;
  }
}

export async function fund(...keys: Keypair[]) {
  await Promise.all(keys.map((k) => retryOnce(`Friendbot funding ${k.publicKey().slice(0, 8)}…`,
    () => server.fundAddress(k.publicKey()).then(() => true),
    () => server.getAccount(k.publicKey()).then(() => true))));
}

/** One RPC read setup depends on (a simulation, a ledger lookup), retried once on a testnet glitch. */
export const read = <T>(what: string, call: () => Promise<T>) => retryOnce(what, call);

/** Simulate, sign and submit one operation; waits for the result. Retried once, on a fresh sequence, on a testnet glitch. */
export async function submit(source: Keypair, op: xdr.Operation) {
  let hash: string | undefined;
  return retryOnce('transaction', async () => {
    const account = await server.getAccount(source.publicKey());
    const tx = await server.prepareTransaction(new TransactionBuilder(account, { fee: '1000000', networkPassphrase: NETWORK }).addOperation(op).setTimeout(60).build());
    tx.sign(source);
    hash = Buffer.from(tx.hash()).toString('hex');
    const sent = await server.sendTransaction(tx);
    if (sent.status !== 'PENDING') throw new Error(`send ${sent.status}${sent.errorResult ? ` (${sent.errorResult.result.type}): ${Buffer.from(sent.errorResult.toXDR()).toString('base64')}` : ''}`);
    const done = await server.pollTransaction(sent.hash, { attempts: 30 });
    if (done.status !== 'SUCCESS') throw new Error(`transaction ${sent.hash} ${done.status}`);
    return { hash: sent.hash, returnValue: done.returnValue };
  }, async () => {
    if (!hash) return undefined;
    const t = await server.getTransaction(hash);
    return t.status === 'SUCCESS' ? { hash, returnValue: t.returnValue } : undefined;
  });
}

/** OpenZeppelin smart account signer kinds: a key checked by a verifier contract. */
export const external = (verifier: string, key: Keypair) => vec([sym('External'), addr(verifier), bytes(key.rawPublicKey())]);

/** One signer of an OpenZeppelin smart account: a key checked by a verifier contract, and how it signs a digest. */
/** `sign` may be async: a browser passkey answers a WebAuthn ceremony. */
export interface AccountSigner { verifier: string; key: Uint8Array; sign(digest: Uint8Array): xdr.ScVal | Promise<xdr.ScVal> }

/** The signers that together authorize payments from an OpenZeppelin smart account through one context rule. */
export interface Wallet { account: string; rule: number; signers: AccountSigner[] }

/** One Ed25519 key that signs for an OpenZeppelin smart account through one context rule. */
export interface RuleKey { account: string; rule: number; verifier: string; key: Keypair }

export const ed25519Signer = (verifier: string, key: Keypair): AccountSigner =>
  ({ verifier, key: key.rawPublicKey(), sign: (digest) => bytes(key.sign(Buffer.from(digest))) });
export const asWallet = (k: RuleKey | Wallet): Wallet => ('signers' in k ? k : { account: k.account, rule: k.rule, signers: [ed25519Signer(k.verifier, k.key)] });
const signerId = (s: AccountSigner) => vec([sym('External'), addr(s.verifier), bytes(s.key)]);
// A Soroban map's keys must be sorted; External signers compare by verifier, then by key bytes.
const bySignerId = (a: AccountSigner, b: AccountSigner) =>
  Buffer.compare(StrKey.decodeContract(a.verifier), StrKey.decodeContract(b.verifier)) || Buffer.compare(Buffer.from(a.key), Buffer.from(b.key));

/**
 * Sign a Soroban auth entry for an OpenZeppelin smart account: each signer signs sha256 of the XDR of
 * AuthDigestPreimage { account, context_rule_ids, signature_payload }, and the credential carries
 * AuthPayload { context_rule_ids, signers: { signer: signature } }.
 */
export function signForAccount(k: RuleKey | Wallet, entry: xdr.SorobanAuthorizationEntry, validUntil: number) {
  const w = asWallet(k);
  const rules = vec([u32(w.rule)]);
  return authorizeEntry(entry, async (_preimage: unknown, payload: Uint8Array) => {
    const digest = hash(struct({ account: addr(w.account), context_rule_ids: rules, signature_payload: bytes(payload) }).toXDR());
    const sorted = [...w.signers].sort(bySignerId);
    const sigs = await Promise.all(sorted.map((s) => s.sign(digest)));
    const signers = xdr.ScVal.scvMap(sorted.map((s, i) => new xdr.ScMapEntry({ key: signerId(s), val: sigs[i]! })));
    return { signatureScVal: struct({ context_rule_ids: rules, signers }) };
  }, validUntil, NETWORK);
}
