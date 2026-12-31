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

export async function fund(...keys: Keypair[]) {
  await Promise.all(keys.map((k) => server.fundAddress(k.publicKey())));
}

/** Simulate, sign and submit one operation; waits for the result. */
export async function submit(source: Keypair, op: xdr.Operation) {
  const account = await server.getAccount(source.publicKey());
  const tx = await server.prepareTransaction(new TransactionBuilder(account, { fee: '1000000', networkPassphrase: NETWORK }).addOperation(op).setTimeout(60).build());
  tx.sign(source);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== 'PENDING') throw new Error(`send ${sent.status}: ${JSON.stringify(sent.errorResult)}`);
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== 'SUCCESS') throw new Error(`transaction ${sent.hash} ${done.status}`);
  return { hash: sent.hash, returnValue: done.returnValue };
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
