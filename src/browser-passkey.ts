/**
 * A passkey made by a real WebAuthn authenticator: headless Chromium's virtual authenticator (CDP `WebAuthn`), driven
 * through the browser's own `navigator.credentials.create` and `.get`. The browser builds authenticatorData and
 * clientDataJSON and the authenticator signs them, so nothing in the assertion is assembled by this code; it only
 * converts the DER signature to the raw low-S form Soroban's secp256r1 check takes.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type Page } from 'playwright-core';
import { type BrowserPasskey, derToLowS } from './passkey.ts';

export { browserPasskeySigner, derToLowS, type Assertion, type BrowserPasskey } from './passkey.ts';

/** Launch headless Chromium with a virtual platform authenticator and register one ES256 passkey on localhost. */
export async function browserPasskey(): Promise<BrowserPasskey> {
  // WebAuthn needs a secure context; http://localhost is one. The page is empty: the ceremonies run in page.evaluate.
  const http = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>owner approval</title>'); }).listen(0, '127.0.0.1');
  await new Promise((r) => http.once('listening', r));
  const origin = `http://localhost:${(http.address() as AddressInfo).port}`;
  const browser: Browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const page: Page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto(origin);
  const spki = await page.evaluate(async () => {
    const cred = (await navigator.credentials.create({ publicKey: {
      rp: { name: 'PolicyPass owner', id: 'localhost' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'owner', displayName: 'owner' },
      challenge: crypto.getRandomValues(new Uint8Array(32)), pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { userVerification: 'required', residentKey: 'required' },
    } })) as PublicKeyCredential;
    const r = cred.response as AuthenticatorAttestationResponse;
    return { id: cred.id, spki: Array.from(new Uint8Array(r.getPublicKey()!)) };
  });
  // An EC P-256 SPKI ends with the 65-byte uncompressed point.
  const publicKey = Buffer.from(spki.spki).subarray(-65);
  if (publicKey[0] !== 4) throw new Error('unexpected public key encoding');
  return {
    publicKey,
    async assert(challenge) {
      const a = await page.evaluate(async ({ challenge, id }) => {
        const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        const cred = (await navigator.credentials.get({ publicKey: {
          challenge: new Uint8Array(challenge), rpId: 'localhost', userVerification: 'required', allowCredentials: [{ type: 'public-key', id: b64(id) }],
        } })) as PublicKeyCredential;
        const r = cred.response as AuthenticatorAssertionResponse;
        return { ad: Array.from(new Uint8Array(r.authenticatorData)), cd: Array.from(new Uint8Array(r.clientDataJSON)), sig: Array.from(new Uint8Array(r.signature)) };
      }, { challenge: Array.from(challenge), id: spki.id });
      return { authenticatorData: Buffer.from(a.ad), clientDataJSON: Buffer.from(a.cd), signature: derToLowS(Buffer.from(a.sig)) };
    },
    async close() { await browser.close(); http.close(); },
  };
}
