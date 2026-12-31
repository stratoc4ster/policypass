/**
 * The site's live demo (site/index.html, bundled to site/live.js by `npm run site`): `npm run demo:approve`, run in the
 * visitor's own browser on Stellar testnet with the repo's own code. Fresh Friendbot keys, OpenZeppelin's contracts
 * deployed from wasm/ (an upload is skipped when testnet already holds that code), the agent's spending_limit rule and
 * the approval rule whose second signer is the visitor's own passkey. The facilitator is PolicyPass's scheme, in the
 * page, with its own throwaway key. What the browser leaves out: the HTTP 402 round trip. The payment requirements are
 * built in the page and the payment goes straight to the facilitator's verify and settle, which the paywall would call.
 */
import { Keypair, Operation } from '@stellar/stellar-sdk';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme as StellarClient } from '@x402/stellar/exact/client';
import { type BrowserPasskey, browserPasskeySigner, derToLowS } from './passkey.ts';
import { PolicyAwareScheme, settleFailure } from './scheme.ts';
import { addAgentRule, addRule, clientSigner, contractLink, DAY, deployCode, txLink, UNIT } from './setup.ts';
import { addr, bytes, ed25519Signer, external, fund, i128, onSetupRetry, RPC_URL, server, struct, submit, sym, u32, vec, type RuleKey, type Wallet, XLM } from './stellar.ts';

const network = 'stellar:testnet';
const $ = (id: string) => document.getElementById(id)!;
const log = $('live-log');
const short = (s: string) => `${s.slice(0, 8)}…`;
const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;

/** Add a step to the page; returns a function that fills in its result. */
function step(text: string) {
  const li = document.createElement('li');
  li.innerHTML = `<span class="what">${text}</span> <span class="res pending">running…</span>`;
  log.append(li);
  li.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); // the log streams into view as it grows
  const res = li.querySelector('.res') as HTMLElement;
  return (html: string, cls: 'yes' | 'no' | 'info' = 'yes') => { res.className = `res ${cls}`; res.innerHTML = html; };
}

const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Register a passkey with the visitor's own authenticator (Touch ID, Windows Hello, a phone, a security key). */
async function createPasskey(): Promise<{ id: ArrayBuffer; publicKey: Buffer }> {
  const cred = (await navigator.credentials.create({ publicKey: {
    rp: { name: 'PolicyPass testnet demo' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name: `policypass-demo-${Date.now()}`, displayName: 'PolicyPass testnet demo owner' },
    // ES256 (P-256) only: OpenZeppelin's webauthn_verifier checks secp256r1 signatures and nothing else.
    challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    authenticatorSelection: { userVerification: 'required' },
  } })) as PublicKeyCredential | null;
  if (!cred) throw new Error('no passkey was created');
  const spki = (cred.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!spki) throw new Error('this browser does not expose the passkey\'s public key (getPublicKey)');
  // An EC P-256 SPKI ends with the 65-byte uncompressed point.
  const publicKey = Buffer.from(spki).subarray(-65);
  if (publicKey[0] !== 4) throw new Error('unexpected public key encoding');
  return { id: cred.rawId, publicKey };
}

/**
 * The owner's passkey as a smart-account signer. A `get` ceremony needs a click in some browsers, so when the account
 * asks for the owner's signature the page shows the approve button and the ceremony runs in its click handler, with the
 * digest the account must check as the challenge.
 */
function clickToApprove(id: ArrayBuffer, publicKey: Buffer): BrowserPasskey {
  return {
    publicKey,
    assert: (challenge) => new Promise((resolve, reject) => {
      const button = $('live-approve') as HTMLButtonElement;
      $('live-approve-box').hidden = false;
      $('live-approve-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
      button.disabled = false;
      button.onclick = async () => {
        button.disabled = true;
        try {
          const cred = (await navigator.credentials.get({ publicKey: {
            challenge: new Uint8Array(challenge), userVerification: 'required', allowCredentials: [{ type: 'public-key', id }],
          } })) as PublicKeyCredential | null;
          if (!cred) throw new Error('no assertion');
          const r = cred.response as AuthenticatorAssertionResponse;
          $('live-approve-box').hidden = true;
          resolve({ authenticatorData: Buffer.from(r.authenticatorData), clientDataJSON: Buffer.from(r.clientDataJSON), signature: derToLowS(Buffer.from(r.signature)) });
        } catch (e) {
          button.disabled = false; // the visitor may cancel the prompt and try again
          if ((e as Error).name !== 'NotAllowedError') reject(e);
        }
      };
    }),
    async close() {},
  };
}

/** Fee the facilitator paid for a settled transaction, in stroops. */
async function feeOf(hash: string) {
  const done = await server.getTransaction(hash);
  // shortcut: the SDK's typings don't expose the decoded result's fee, though it is there (as in src/paywall.ts).
  return done.status === 'SUCCESS' ? Number((done.resultXdr as unknown as { feeCharged: bigint }).feeCharged) : null;
}

async function run() {
  // A setup request testnet dropped and retried shows up as a step of its own, as a settlement retry does.
  onSetupRetry((line) => step(line.replace(/&/g, '&amp;').replace(/</g, '&lt;'))('', 'info'));
  const [payer, owner, agent, payee, facilitatorKey] = [Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random()];

  let done = step('Register the owner\'s passkey with <em>your</em> authenticator');
  const pk = await createPasskey();
  done(`created; public key <code>${short(pk.publicKey.toString('hex'))}</code>. It never leaves your device; only its public key goes on chain.`);

  done = step('Fund fresh throwaway testnet keys with Friendbot (deployer, payee, facilitator)');
  await fund(payer, payee, facilitatorKey);
  done([['deployer', payer], ['payee', payee], ['facilitator', facilitatorKey]].map(([n, k]) => link(`https://stellar.expert/explorer/testnet/account/${(k as Keypair).publicKey()}`, `${n} ${short((k as Keypair).publicKey())}`)).join(', '));

  const wasm = async (name: string) => new Uint8Array(await (await fetch(`wasm/${name}.wasm`)).arrayBuffer());
  const deployed: Record<string, string> = {};
  for (const name of ['ed25519_verifier', 'webauthn_verifier', 'spending_limit']) {
    done = step(`Deploy OpenZeppelin <code>${name}</code> (stellar-accounts 0.8.0, unchanged)`);
    deployed[name] = await deployCode(payer, await wasm(name));
    done(link(contractLink(deployed[name]), short(deployed[name])));
  }
  const [ed, webauthn, spendingLimit] = [deployed.ed25519_verifier!, deployed.webauthn_verifier!, deployed.spending_limit!];

  done = step('Create the smart account (owner: an Ed25519 key) and move 5 XLM into it');
  const account = await deployCode(payer, await wasm('account'), [external(ed, owner)]);
  const funded = await submit(payer, Operation.invokeContractFunction({ contract: XLM, function: 'transfer', args: [addr(payer.publicKey()), addr(account), i128(5n * UNIT)] }));
  done(`${link(contractLink(account), short(account))}, ${link(txLink(funded.hash), '5 XLM in')}`);

  const ownerKey: RuleKey = { account, rule: 0, verifier: ed, key: owner };
  done = step('Rule 1: the agent\'s key alone, with OpenZeppelin\'s <code>spending_limit</code>, 2 XLM a day');
  const limited = await addAgentRule(ownerKey, payer, agent, 'agent: 2 XLM a day', spendingLimit, struct({ spending_limit: i128(2n * UNIT), period_ledgers: u32(DAY) }));
  done(link(txLink(limited.hash), `rule ${limited.key.rule} added`));

  done = step('Rule 2: the agent\'s key <em>and your passkey</em>, both required, no limit');
  const approval = await addRule(ownerKey, payer, 'owner approval', [external(ed, agent), vec([sym('External'), addr(webauthn), bytes(pk.publicKey)])], []);
  done(link(txLink(approval.hash), `rule ${approval.rule} added`));

  // The facilitator, in this page, with its own throwaway key. It sponsors fees up to 2,000,000 stroops a payment because
  // a new rule's first payment pays rent on the rule's state (the same setting as npm run demo:approve).
  const facilitator = new PolicyAwareScheme([createEd25519Signer(facilitatorKey.secret(), network)], {
    rpcConfig: { url: RPC_URL }, feePolicy: { maxFeeStroops: 2_000_000, xlmFeeShare: 1, dailyPayerBudgetStroops: 5_000_000 },
    // A retry after testnet drops a submission, or a failed settlement, shows up as a step of its own.
    log: (line) => step(line.replace(/&/g, '&amp;').replace(/</g, '&lt;'))('', 'info'),
  });
  const pay = async (tenths: bigint, k: RuleKey | Wallet) => {
    const requirements = { scheme: 'exact', network, asset: XLM, amount: String((tenths * UNIT) / 10n), payTo: payee.publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } } as const;
    const signed = await new StellarClient(clientSigner(k), { url: RPC_URL }).createPaymentPayload(2, requirements as never);
    const payload = { ...signed, accepted: requirements, resource: { url: location.href } } as never;
    const verified = await facilitator.verify(payload, requirements as never);
    if (!verified.isValid) throw new Error(`facilitator refused: ${verified.invalidReason} ${verified.invalidMessage ?? ''}`);
    const settled = await facilitator.settle(payload, requirements as never);
    if (!settled.success) throw new Error(`settlement failed: ${settleFailure(settled)}`);
    return settled.transaction;
  };
  const paid = async (hash: string) => `paid ${link(txLink(hash), short(hash))}, fee ${(await feeOf(hash))?.toLocaleString('en-US')} stroops (paid by the facilitator)`;

  done = step('Agent alone pays 0.5 XLM');
  const small = await pay(5n, limited.key);
  done(await paid(small));

  done = step('Agent alone tries 1.9 XLM (0.5 + 1.9 is over the 2 XLM limit)');
  let refusal: string | null = null;
  try { await pay(19n, limited.key); } catch (e) { refusal = (e as Error).message; }
  if (!refusal) throw new Error('the over-limit payment went through: unexpected');
  done(`not paid: the account's <code>spending_limit</code> refused to authorize it, so no payment could be built (<code>${refusal.match(/Error\([^)]*\)/)?.[0] ?? 'simulation failed'}</code>)`, 'no');

  done = step('You approve the same 1.9 XLM with your passkey (agent + owner, rule 2)');
  const approved: Wallet = { account, rule: approval.rule, signers: [ed25519Signer(ed, agent), browserPasskeySigner(webauthn, clickToApprove(pk.id, pk.publicKey))] };
  const big = await pay(19n, approved);
  done(`${await paid(big)}; two signatures: the agent's Ed25519 and your passkey's WebAuthn assertion`);
  return { account, small, refusal, big };
}

const start = $('live-start') as HTMLButtonElement;
if (!window.PublicKeyCredential) { start.disabled = true; $('live-status').textContent = 'This browser has no WebAuthn (passkeys), which the demo needs.'; }
start.onclick = async () => {
  start.disabled = true;
  log.innerHTML = '';
  $('live-status').textContent = 'Running on Stellar testnet; this takes about a minute. Steps appear below as they run.';
  $('live').scrollIntoView({ behavior: 'smooth', block: 'start' });
  const t = Date.now();
  try {
    const result = await run();
    $('live-status').innerHTML = `<strong class="yes">Done in ${Math.round((Date.now() - t) / 1000)} s.</strong> Every link in the steps below is a transaction or contract on testnet, made just now from this page.`;
    document.body.dataset.live = JSON.stringify(result);
  } catch (e) {
    $('live-status').innerHTML = `<strong class="no">Stopped:</strong> ${(e as Error).message}. Testnet or Friendbot may be busy; run it again.`;
    document.body.dataset.liveError = (e as Error).message;
    start.disabled = false;
  }
};
