import { Address, hash, Keypair, Operation, scValToNative, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { addr, external, i128, NETWORK, read, type RuleKey, server, signForAccount, submit, sym, u32, vec, type Wallet, XLM } from './stellar.ts';

export const UNIT = 10_000_000n;
export const DAY = 17_280; // ledgers at 5 s
export const txLink = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const contractLink = (c: string) => `https://stellar.expert/explorer/testnet/contract/${c}`;

/** Upload a contract from wasm/ and deploy a fresh instance of it. */
export async function deploy(payer: Keypair, name: string, args: xdr.ScVal[] = []) {
  // node:fs is loaded only here, so the browser bundle (site/live.ts), which deploys through deployCode, can import this file.
  const { readFileSync } = await import('node:fs');
  return deployCode(payer, readFileSync(new URL(`../wasm/${name}.wasm`, import.meta.url)), args);
}

/** Upload `code` unless testnet already holds it live, then deploy a fresh instance of it. */
export async function deployCode(payer: Keypair, code: Uint8Array, args: xdr.ScVal[] = []) {
  const wasmHash = hash(Buffer.from(code));
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }));
  const [{ entries }, { sequence }] = await read('code lookup', () => Promise.all([server.getLedgerEntries(key), server.getLatestLedger()]));
  if (!entries[0] || (entries[0].liveUntilLedgerSeq ?? 0) < sequence + 100) await submit(payer, Operation.uploadContractWasm({ wasm: Buffer.from(code) }));
  const { returnValue } = await submit(payer, Operation.createCustomContract({ address: new Address(payer.publicKey()), wasmHash, constructorArgs: args }));
  return Address.fromScVal(returnValue!).toString();
}

/** Call a contract as the smart account, authorized by `k` through its rule. */
export async function invokeAs(k: RuleKey | Wallet, payer: Keypair, target: string, fn: string, args: xdr.ScVal[]) {
  const op = Operation.invokeContractFunction({ contract: target, function: fn, args });
  const sim = await read('simulation', async () => server.simulateTransaction(
    new TransactionBuilder(await server.getAccount(payer.publicKey()), { fee: '100', networkPassphrase: NETWORK }).addOperation(op).setTimeout(60).build()));
  if ('error' in sim) throw new Error(sim.error);
  const auth = await Promise.all((sim.result?.auth ?? []).map((a) => signForAccount(k, a, sim.latestLedger + 60)));
  return submit(payer, Operation.invokeContractFunction({ contract: target, function: fn, args, auth }));
}

/** A new OpenZeppelin smart account owned by `owner`, holding `xlm` stroops of XLM sent by `payer`. */
export async function createAccount(payer: Keypair, owner: Keypair, verifier: string, xlm: bigint) {
  const account = await deploy(payer, 'account', [external(verifier, owner)]);
  await submit(payer, Operation.invokeContractFunction({ contract: XLM, function: 'transfer', args: [addr(payer.publicKey()), addr(account), i128(xlm)] }));
  return account;
}

/** The owner adds a 30-day rule on XLM for these signers (External signer ScVals) and policies; returns its id. */
export async function addRule(owner: RuleKey, payer: Keypair, name: string, signers: xdr.ScVal[], policies: [string, xdr.ScVal][]) {
  const { sequence } = await read('ledger lookup', () => server.getLatestLedger());
  const added = await invokeAs(owner, payer, owner.account, 'add_context_rule', [
    vec([sym('CallContract'), addr(XLM)]), xdr.ScVal.scvString(name), u32(sequence + 30 * DAY), vec(signers),
    // A Soroban map's keys must be sorted: policies by contract id.
    xdr.ScVal.scvMap([...policies].sort(([a], [b]) => Buffer.compare(StrKey.decodeContract(a), StrKey.decodeContract(b)))
      .map(([policy, params]) => new xdr.ScMapEntry({ key: addr(policy), val: params }))),
  ]);
  return { rule: scValToNative(added.returnValue!).id as number, hash: added.hash };
}

/** The owner gives `agent` a 30-day rule on XLM with one policy; returns the agent's key for that rule. */
export async function addAgentRule(owner: RuleKey, payer: Keypair, agent: Keypair, name: string, policy: string, params: xdr.ScVal) {
  const { rule, hash } = await addRule(owner, payer, name, [external(owner.verifier, agent)], [[policy, params]]);
  return { key: { account: owner.account, rule, verifier: owner.verifier, key: agent } satisfies RuleKey, hash };
}

/** The x402 client signer for a smart account: auth entries are signed for the agent's rule. */
export const clientSigner = (k: RuleKey | Wallet) => ({
  address: k.account,
  signAuthEntry: async (): Promise<never> => { throw new Error('a contract account signs through authorizeEntry'); },
  authorizeEntry: (entry: xdr.SorobanAuthorizationEntry, _signer: unknown, validUntil: number) => signForAccount(k, entry, validUntil),
});
