/**
 * The passkey pieces that run anywhere, Node or a browser page: the DER-to-raw signature conversion and the smart-account
 * signer around any WebAuthn `get` ceremony. src/browser-passkey.ts drives them from headless Chromium; site/live.ts
 * from the visitor's own browser.
 */
import { type AccountSigner, bytes, struct } from './stellar.ts';

const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

export interface Assertion { authenticatorData: Buffer; clientDataJSON: Buffer; signature: Buffer }
export interface BrowserPasskey {
  /** The credential's public key, uncompressed SEC1 (65 bytes), as OpenZeppelin's webauthn verifier takes it. */
  publicKey: Buffer;
  /** A `get` ceremony with `challenge` as the challenge; the signature comes back raw (r || s, low S). */
  assert(challenge: Uint8Array): Promise<Assertion>;
  close(): Promise<void>;
}

/** DER ECDSA signature to 64-byte r || s with S normalized to the low half. */
export function derToLowS(der: Buffer): Buffer {
  let i = 2; // SEQUENCE, length
  const int = () => { const len = der[i + 1]!; const v = der.subarray(i + 2, i + 2 + len); i += 2 + len; return BigInt(`0x${v.toString('hex')}`); };
  const r = int();
  let s = int();
  if (s > P256_ORDER / 2n) s = P256_ORDER - s;
  return Buffer.from(r.toString(16).padStart(64, '0') + s.toString(16).padStart(64, '0'), 'hex');
}

/** An OpenZeppelin smart-account signer backed by the browser passkey, checked on chain by the webauthn verifier. */
export function browserPasskeySigner(verifier: string, passkey: BrowserPasskey): AccountSigner {
  return {
    verifier, key: passkey.publicKey,
    async sign(digest) {
      const a = await passkey.assert(digest);
      // The account passes the signature to the verifier as bytes: the XDR of OpenZeppelin's WebAuthnSigData.
      return bytes(struct({ authenticator_data: bytes(a.authenticatorData), client_data: bytes(a.clientDataJSON), signature: bytes(a.signature) }).toXDR());
    },
  };
}
