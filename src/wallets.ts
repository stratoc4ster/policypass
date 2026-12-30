/**
 * The Stellar smart wallets PolicyPass is tested against, set up fresh on testnet: OpenZeppelin smart accounts with an
 * Ed25519 signer, a passkey (WebAuthn, secp256r1) signer, a 2-of-2 multisig rule, a spending limit, and an account whose
 * code is an external reference managed by another contract (CAP-85). Plus a classic G account as the baseline.
 */
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto';
import { Address, Keypair, Operation, rpc, xdr } from '@stellar/stellar-sdk';
import { addRule, createAccount, DAY, deploy, invokeAs } from './setup.ts';
import { type AccountSigner, addr, bytes, ed25519Signer, external, fund, i128, type RuleKey, server, struct, submit, u32, vec, type Wallet, XLM } from './stellar.ts';

const UNIT = 10_000_000n;
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/**
 * A passkey signer, made in software: a P-256 key that answers a WebAuthn `get` ceremony the way an authenticator does.
 * The challenge is the digest the account asks for; authenticatorData has the user-present and user-verified flags;
 * the signature covers authenticatorData || sha256(clientDataJSON). OpenZeppelin's webauthn verifier checks it on chain.
 */
export function passkeySigner(verifier: string, rpId = 'policypass.example'): AccountSigner & { privateKey: KeyObject } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const key = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]);
  return {
    verifier, key, privateKey,
    sign(digest) {
      const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(digest).toString('base64url'), origin: `https://${rpId}`, crossOrigin: false }));
      const authenticatorData = Buffer.concat([sha256(Buffer.from(rpId)), Buffer.from([0x05]), Buffer.alloc(4)]); // UP | UV, counter 0
      const rs = sign('sha256', Buffer.concat([authenticatorData, sha256(clientData)]), { key: privateKey, dsaEncoding: 'ieee-p1363' });
      // Soroban accepts only low-S secp256r1 signatures.
      const s = BigInt(`0x${rs.subarray(32).toString('hex')}`);
      if (s > P256_ORDER / 2n) Buffer.from((P256_ORDER - s).toString(16).padStart(64, '0'), 'hex').copy(rs, 32);
      // The account passes the signature to the verifier as bytes: the XDR of OpenZeppelin's WebAuthnSigData.
      return bytes(struct({ authenticator_data: bytes(authenticatorData), client_data: bytes(clientData), signature: bytes(rs) }).toXDR());
    },
  };
}

const signerVal = (s: AccountSigner) => vec([xdr.ScVal.scvSymbol('External'), addr(s.verifier), bytes(s.key)]);

export interface Wallets {
  payer: Keypair; payee: Keypair; classic: Keypair;
  /** Smart account, one Ed25519 signer, no policy. */ plain: Wallet;
  /** Smart account, Ed25519 signer, OpenZeppelin spending_limit (state already written). */ limited: Wallet;
  /** Smart account, passkey (WebAuthn) signer. */ passkey: Wallet;
  /** Smart account, two Ed25519 signers, OpenZeppelin simple_threshold 2-of-2. */ multisig: Wallet;
  /** Smart account whose code is a CAP-85 external reference, Ed25519 owner signer. */ cap85: Wallet;
  /** Test fixtures: a policy that emits a `transfer` event, and one that writes 32 KiB of state on every payment. */
  loud: Wallet; heavy: Wallet;
  contracts: Record<string, string>; txs: Record<string, string>;
}

/** Deploy everything and set up every wallet kind, with throwaway Friendbot keys. About three minutes on testnet. */
export async function setupWallets(log: (s: string) => void = () => {}): Promise<Wallets> {
  const [payer, payee, classic, owner] = [Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random()];
  log('funding throwaway keys with Friendbot');
  await fund(payer, payee, classic);
  log('deploying OpenZeppelin verifiers and policies, and the test fixtures');
  const ed = await deploy(payer, 'ed25519_verifier');
  const webauthn = await deploy(payer, 'webauthn_verifier');
  const spendingLimit = await deploy(payer, 'spending_limit');
  const threshold = await deploy(payer, 'simple_threshold');
  const loudPolicy = await deploy(payer, 'loud_policy');
  const heavyPolicy = await deploy(payer, 'heavy_policy');
  log('creating an OpenZeppelin smart account');
  const account = await createAccount(payer, owner, ed, 20n * UNIT);
  const ownerKey: RuleKey = { account, rule: 0, verifier: ed, key: owner };
  const txs: Record<string, string> = {};

  const rule = async (name: string, signers: AccountSigner[], policies: [string, xdr.ScVal][] = []): Promise<Wallet> => {
    log(`adding rule "${name}"`);
    const added = await addRule(ownerKey, payer, name, signers.map(signerVal), policies);
    txs[`rule:${name}`] = added.hash;
    return { account, rule: added.rule, signers };
  };
  const plain = await rule('ed25519', [ed25519Signer(ed, Keypair.random())]);
  const limited = await rule('spending limit', [ed25519Signer(ed, Keypair.random())], [[spendingLimit, struct({ spending_limit: i128(5n * UNIT), period_ledgers: u32(DAY) })]]);
  const passkey = await rule('passkey', [passkeySigner(webauthn)]);
  const multisig = await rule('2-of-2', [ed25519Signer(ed, Keypair.random()), ed25519Signer(ed, Keypair.random())], [[threshold, struct({ threshold: u32(2) })]]);
  const loud = await rule('loud fixture', [ed25519Signer(ed, Keypair.random())], [[loudPolicy, xdr.ScVal.scvVoid()]]);
  const heavy = await rule('heavy fixture', [ed25519Signer(ed, Keypair.random())], [[heavyPolicy, xdr.ScVal.scvVoid()]]);
  // A spending limit's first payment writes its state (about ten times the fee of later ones). Pay that once directly,
  // so the probe measures the ongoing payment an agent makes, not the one-off setup.
  log('first spending-limit payment, submitted directly, to write the policy state');
  txs['spending limit setup'] = (await invokeAs(limited, payer, XLM, 'transfer', [addr(account), addr(payee.publicKey()), i128(1n)])).hash;

  log('CAP-85: a fleet contract publishes the smart account code under a tag and deploys an account that runs it');
  const fleet = await deploy(payer, 'fleet', [addr(payer.publicKey())]);
  const accountWasm = (await import('node:fs')).readFileSync(new URL('../wasm/account.wasm', import.meta.url));
  const tag = xdr.ScVal.scvString('oz-smart-account');
  txs['cap85 publish'] = (await submit(payer, Operation.invokeContractFunction({ contract: fleet, function: 'publish', args: [tag, bytes(sha256(accountWasm))] }))).hash;
  const capOwner = Keypair.random();
  const deployed = await submit(payer, Operation.invokeContractFunction({ contract: fleet, function: 'deploy', args: [tag, bytes(randomBytes(32)), vec([external(ed, capOwner)])] }));
  txs['cap85 deploy'] = deployed.hash;
  const capAccount = Address.fromScVal(deployed.returnValue!).toString();
  await submit(payer, Operation.invokeContractFunction({ contract: XLM, function: 'transfer', args: [addr(payer.publicKey()), addr(capAccount), i128(5n * UNIT)] }));
  const cap85: Wallet = { account: capAccount, rule: 0, signers: [ed25519Signer(ed, capOwner)] };

  return {
    payer, payee, classic, plain, limited, passkey, multisig, cap85, loud, heavy, txs,
    contracts: { account, capAccount, fleet, ed25519Verifier: ed, webauthnVerifier: webauthn, spendingLimit, simpleThreshold: threshold, loudPolicy, heavyPolicy },
  };
}

/** The executable of a contract instance as the ledger has it: `wasm`, or an external reference (CAP-85). */
export async function executableKind(contract: string): Promise<string> {
  const entry = await server.getContractData(contract, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent);
  // shortcut: read through the entry's JSON form, which the SDK's typings don't describe; fine for a report.
  const json = JSON.parse(JSON.stringify((entry.val as unknown as { contractData: unknown }).contractData, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
  return Object.keys(json.val.contract_instance.executable)[0] ?? 'unknown';
}
