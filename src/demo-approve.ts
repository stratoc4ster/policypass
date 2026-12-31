/**
 * Human in the loop over the limit, end to end on testnet through PolicyPass. An OpenZeppelin smart account gives an
 * agent key a rule with OpenZeppelin's spending_limit (2 XLM a day), and an approval rule whose signers are the agent
 * and the owner's passkey, with no policy, so both must sign. The passkey is a real WebAuthn credential: headless
 * Chromium's virtual authenticator answers navigator.credentials.get, and OpenZeppelin's webauthn verifier checks it
 * on chain. The agent pays 0.5 XLM alone; a 1.9 XLM purchase is over its limit and refused; the owner approves it with
 * the passkey and the same purchase is paid. Every payment goes through the unmodified x402 client and middleware.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { browserPasskey, browserPasskeySigner } from './browser-passkey.ts';
import { network, paidRequest, paywall, tryPaidRequest } from './paywall.ts';
import { addAgentRule, addRule, contractLink, createAccount, DAY, deploy, txLink, UNIT } from './setup.ts';
import { addr, bytes, ed25519Signer, external, fund, i128, RPC_URL, struct, sym, u32, vec, type Wallet } from './stellar.ts';

const run: Record<string, unknown> = { network, rpc: RPC_URL, at: new Date().toISOString() };
const [payer, owner, agent, payee, facilitatorKey] = [Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random()];
console.log('Starting headless Chromium with a virtual WebAuthn authenticator; registering the owner\'s passkey...');
const passkey = await browserPasskey();
try {
  console.log('Funding throwaway testnet keys with Friendbot...');
  await fund(payer, payee, facilitatorKey);
  console.log('Deploying OpenZeppelin contracts (stellar-accounts 0.8.0, unchanged)...');
  const [ed, webauthn, spendingLimit] = [await deploy(payer, 'ed25519_verifier'), await deploy(payer, 'webauthn_verifier'), await deploy(payer, 'spending_limit')];
  const account = await createAccount(payer, owner, ed, 5n * UNIT);
  const ownerKey = { account, rule: 0, verifier: ed, key: owner };
  console.log(`  smart account ${contractLink(account)}`);
  const limited = await addAgentRule(ownerKey, payer, agent, 'agent: 2 XLM a day', spendingLimit, struct({ spending_limit: i128(2n * UNIT), period_ledgers: u32(DAY) }));
  console.log(`  rule ${limited.key.rule}: the agent alone, spending_limit 2 XLM a day: ${txLink(limited.hash)}`);
  const approval = await addRule(ownerKey, payer, 'owner approval', [external(ed, agent), vec([sym('External'), addr(webauthn), bytes(passkey.publicKey)])], []);
  console.log(`  rule ${approval.rule}: the agent and the owner's passkey, both required, no limit: ${txLink(approval.hash)}`);
  const approved: Wallet = { account, rule: approval.rule, signers: [ed25519Signer(ed, agent), browserPasskeySigner(webauthn, passkey)] };
  Object.assign(run, { account, passkeyPublicKey: passkey.publicKey.toString('hex'), agentRule: limited.key.rule, agentRuleTx: limited.hash, approvalRule: approval.rule, approvalRuleTx: approval.hash, payee: payee.publicKey() });

  // A new rule's first payment pays rent on its state, so this facilitator sponsors up to 2,000,000 stroops a payment.
  const shop = await paywall(facilitatorKey.secret(), payee.publicKey(), { '/item-0.5': 5n, '/item-1.9': 19n }, { maxFeeStroops: 2_000_000, xlmFeeShare: 1, dailyPayerBudgetStroops: 5_000_000 });
  console.log('\nPaywall behind PolicyPass (fee bound 2,000,000 stroops, setup sponsored)');
  const small = await tryPaidRequest('1. agent alone, 0.5 XLM', `${shop}/item-0.5`, limited.key);
  const overLimit = await tryPaidRequest('2. agent alone, 1.9 XLM (0.5 + 1.9 is over the 2 XLM limit)', `${shop}/item-1.9`, limited.key);
  console.log('3. the owner approves the 1.9 XLM purchase with the passkey (a WebAuthn get in Chromium)');
  const withApproval = await paidRequest('   agent + owner passkey, 1.9 XLM', `${shop}/item-1.9`, approved);
  run.payments = { small, overLimit, withApproval };

  const ok = small.status === 200 && overLimit.status === null && withApproval.status === 200;
  const record = process.argv.includes('--record');
  const out = new URL(record ? '../docs/evidence/approve-run.json' : '../.policypass/approve-run.json', import.meta.url);
  mkdirSync(new URL('.', out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(run, null, 1)}\n`);
  console.log(ok ? `\nEverything as expected. Wrote ${record ? 'docs/evidence/approve-run.json' : '.policypass/approve-run.json (--record writes docs/evidence/)'}.` : '\nUnexpected result: see above.');
  process.exitCode = ok ? 0 : 1;
} finally {
  await passkey.close();
}
