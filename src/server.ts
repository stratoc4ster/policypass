import { createServer, type Server } from 'node:http';
import { x402Facilitator } from '@x402/core/facilitator';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme as StockScheme } from '@x402/stellar/exact/facilitator';
import { type FeePolicy, PolicyAwareScheme } from './scheme.ts';
import { RPC_URL } from './stellar.ts';

/**
 * The x402 facilitator HTTP interface (GET /supported, POST /verify, POST /settle) around the policy-aware scheme, or,
 * with `stock`, around the unmodified @x402/stellar scheme (for side-by-side comparisons).
 */
export function facilitatorServer(secret: string, feePolicy: Partial<FeePolicy> = {}, { stock = false } = {}): Server {
  const signers = [createEd25519Signer(secret, 'stellar:testnet')];
  const scheme = stock ? new StockScheme(signers, { rpcConfig: { url: RPC_URL } }) : new PolicyAwareScheme(signers, { rpcConfig: { url: RPC_URL }, feePolicy });
  const facilitator = new x402Facilitator().register('stellar:testnet', scheme);
  return createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    };
    try {
      if (req.method === 'GET' && req.url === '/supported') return reply(200, facilitator.getSupported());
      if (req.method === 'POST' && (req.url === '/verify' || req.url === '/settle')) {
        let raw = '';
        for await (const chunk of req) { raw += chunk; if (raw.length > 1_000_000) return reply(413, { error: 'body too large' }); }
        const { paymentPayload, paymentRequirements } = JSON.parse(raw);
        if (!paymentPayload || !paymentRequirements) return reply(400, { error: 'paymentPayload and paymentRequirements are required' });
        return reply(200, req.url === '/verify'
          ? await facilitator.verify(paymentPayload, paymentRequirements)
          : await facilitator.settle(paymentPayload, paymentRequirements));
      }
      reply(404, { error: 'not found' });
    } catch (e) {
      reply(400, { error: e instanceof Error ? e.message : String(e) });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const secret = process.env.FACILITATOR_SECRET;
  if (!secret) throw new Error('set FACILITATOR_SECRET to a funded testnet key (S...)');
  const port = Number(process.env.PORT ?? 4021);
  const num = (name: string) => (process.env[name] ? Number(process.env[name]) : undefined);
  const policy: Record<string, number> = {};
  for (const [key, env] of [['maxFeeStroops', 'MAX_FEE_STROOPS'], ['xlmFeeShare', 'XLM_FEE_SHARE'], ['dailyPayerBudgetStroops', 'DAILY_PAYER_BUDGET_STROOPS']] as const) {
    const v = num(env);
    if (v === undefined) continue;
    if (!Number.isFinite(v) || v < 0) throw new Error(`${env} must be a non-negative number`);
    policy[key] = v;
  }
  const stock = process.argv.includes('--stock');
  facilitatorServer(secret, policy, { stock }).listen(port, () => console.log(`${stock ? 'stock @x402/stellar' : 'PolicyPass'} facilitator on http://localhost:${port}`));
}
