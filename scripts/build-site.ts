/**
 * `npm run site`: bundle the live demo (src/live.ts) for the browser into site/live.js and copy the four OpenZeppelin
 * contracts it deploys into site/wasm/. site/ is then a static folder; GitHub Pages serves it (.github/workflows/site.yml).
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url);
await build({
  entryPoints: [new URL('src/live.ts', root).pathname],
  outfile: new URL('site/live.js', root).pathname,
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, sourcemap: true,
  inject: [new URL('scripts/buffer-shim.ts', root).pathname],
  // src/stellar.ts reads RPC_URL from the environment; the page uses the default public testnet RPC.
  define: { 'process.env.RPC_URL': 'undefined' },
  // setup.ts's deploy() loads node:fs lazily and the page never calls it (it deploys through deployCode).
  external: ['node:fs'],
  logLevel: 'warning',
});
mkdirSync(new URL('site/wasm/', root), { recursive: true });
for (const name of ['account', 'ed25519_verifier', 'webauthn_verifier', 'spending_limit']) {
  copyFileSync(new URL(`wasm/${name}.wasm`, root), new URL(`site/wasm/${name}.wasm`, root));
}
console.log('built site/live.js and site/wasm/');
