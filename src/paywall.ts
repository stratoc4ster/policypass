/** A local x402 paywall for the demos: a PolicyPass facilitator and an Express app with paid routes, on local ports. */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { x402Client } from '@x402/core/client';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from '@x402/core/http';
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { paymentMiddleware } from '@x402/express';
import { wrapFetchWithPayment } from '@x402/fetch';
import { ExactStellarScheme as StellarClient } from '@x402/stellar/exact/client';
import { ExactStellarScheme as StellarServer } from '@x402/stellar/exact/server';
import express from 'express';
import { type FeePolicy, settleFailure } from './scheme.ts';
import { facilitatorServer } from './server.ts';
import { clientSigner, txLink, UNIT } from './setup.ts';
import { type RuleKey, RPC_URL, server, type Wallet, XLM } from './stellar.ts';

export const network = 'stellar:testnet' as const;

// Bind 127.0.0.1, the address the URLs use: with the default dual-stack bind, another process holding 127.0.0.1 on the
// same port number would get the requests.
const listen = async (s: { listen(p: number, host: string): Server }) => {
  const h = s.listen(0, '127.0.0.1');
  await new Promise((r) => h.once('listening', r));
  h.unref();
  return (h.address() as AddressInfo).port;
};

/** Serve `routes` (path -> price in tenths of an XLM) behind a PolicyPass facilitator; returns the app's base URL. */
export async function paywall(facilitatorSecret: string, payTo: string, routes: Record<string, bigint>, feePolicy: Partial<FeePolicy> = {}) {
  const facilitatorUrl = `http://127.0.0.1:${await listen(facilitatorServer(facilitatorSecret, feePolicy))}`;
  const app = express();
  const resources = new x402ResourceServer(new HTTPFacilitatorClient({ url: facilitatorUrl })).register(network, new StellarServer());
  app.use(paymentMiddleware(Object.fromEntries(Object.entries(routes).map(([path, tenths]) => [`GET ${path}`, {
    accepts: { scheme: 'exact', network, payTo, price: { amount: String((tenths * UNIT) / 10n), asset: XLM } },
    description: `A ${Number(tenths) / 10} XLM resource`,
  }])), resources));
  app.get(Object.keys(routes), (req, res) => { res.json({ resource: req.path, note: 'paid for over x402' }); });
  return `http://127.0.0.1:${await listen(app)}`;
}

/** One request through the unmodified x402 fetch client; returns the status, settlement and the fee it cost. */
export async function paidRequest(label: string, url: string, k: RuleKey | Wallet) {
  const client = x402Client.fromConfig({
    schemes: [{ network, client: new StellarClient(clientSigner(k), { url: RPC_URL }) }],
    // The client's own cap is loose (2 XLM a payment) so that the account's on-chain rule is what decides.
    spendControls: { allowedAssets: [{ network, asset: XLM, maxAmountPerPayment: String(2n * UNIT) }] },
  });
  const res = await wrapFetchWithPayment(fetch, client)(url);
  const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
  const settled = header ? decodePaymentResponseHeader(header) : null;
  let fee: number | null = null;
  const paid = settled?.success && settled.transaction ? settled.transaction : null;
  if (paid) {
    const done = await server.getTransaction(paid);
    // shortcut: the SDK's typings don't expose the decoded result's fee, though it is there.
    fee = done.status === 'SUCCESS' ? Number((done.resultXdr as unknown as { feeCharged: bigint }).feeCharged) : null;
  }
  const body = await res.text();
  // A payment refused at verification comes back as a new 402 whose PAYMENT-REQUIRED header carries the facilitator's
  // reason; one that failed at settlement carries it, with the network's result, in PAYMENT-RESPONSE.
  const required = res.status === 402 ? res.headers.get('PAYMENT-REQUIRED') : null;
  const reason = settled && !settled.success ? `settlement failed: ${settleFailure(settled)}`
    : required ? decodePaymentRequiredHeader(required).error ?? '(no reason given)' : '';
  console.log(`${label}: HTTP ${res.status} ${res.status === 200 ? body : reason}`);
  if (paid) console.log(`  paid from the smart account: ${txLink(paid)} (fee ${fee} stroops, paid by the facilitator)`);
  return { status: res.status, transaction: paid, feeStroops: fee };
}

/** paidRequest, but a client that can't build the payment (the account refused to authorize it) is a result, not a crash. */
export async function tryPaidRequest(label: string, url: string, k: RuleKey | Wallet) {
  try {
    const r = await paidRequest(label, url, k);
    return { ...r, refusal: r.status === 200 ? null : `HTTP ${r.status}` };
  } catch (e) {
    console.log(`${label}: not paid, the x402 client could not build the payment`);
    console.log(`  ${(e as Error).message}`);
    return { status: null, transaction: null, feeStroops: null, refusal: (e as Error).message };
  }
}
