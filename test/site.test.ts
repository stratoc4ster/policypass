/**
 * The site's live demo. Offline: `npm run site` bundles src/live.ts for the browser and the page has what the bundle
 * drives. Live (LIVE=1, as `npm run test:site`): the whole demo in headless Chromium against Stellar testnet, at desktop
 * and mobile widths, with a virtual WebAuthn authenticator standing in for the visitor's passkey; SCREENSHOT_DIR saves
 * pp-live-*.png there.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname } from 'node:path';
import { test } from 'node:test';
import { server } from '../src/stellar.ts';

const site = new URL('../site/', import.meta.url);

test('npm run site bundles the live demo for the browser', () => {
  execFileSync('node', [new URL('../scripts/build-site.ts', import.meta.url).pathname], { stdio: 'pipe' });
  const js = readFileSync(new URL('live.js', site), 'utf8');
  // No Node built-in reaches the page (setup.ts's lazy node:fs goes with deploy(), which the page doesn't use).
  assert.doesNotMatch(js, /node:[a-z_]+/);
  for (const name of ['account', 'ed25519_verifier', 'webauthn_verifier', 'spending_limit']) {
    assert.deepEqual(readFileSync(new URL(`wasm/${name}.wasm`, site)), readFileSync(new URL(`../wasm/${name}.wasm`, import.meta.url)));
  }
  // The results charts read the committed matrix run, unchanged.
  assert.deepEqual(readFileSync(new URL('matrix.json', site)), readFileSync(new URL('../docs/evidence/matrix.json', import.meta.url)));
  const html = readFileSync(new URL('index.html', site), 'utf8');
  for (const id of ['live-start', 'live-status', 'live-log', 'live-approve', 'live-approve-box']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /<script type="module" src="live.js">/);
});

const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.map': 'application/json' };

test('the live demo runs end to end in Chromium on testnet, desktop and mobile', { skip: !process.env.LIVE && 'set LIVE=1 (npm run test:site)', timeout: 600_000 }, async () => {
  const { chromium } = await import('playwright-core');
  const http = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname.replace(/\/$/, '/index.html');
    try {
      const body = readFileSync(new URL(`.${path}`, site));
      res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  }).listen(0, '127.0.0.1');
  await new Promise((r) => http.once('listening', r));
  // http://localhost is a secure context, which WebAuthn needs.
  const origin = `http://localhost:${(http.address() as AddressInfo).port}`;
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const shots = process.env.SCREENSHOT_DIR;
  try {
    await Promise.all(([['desktop', { width: 1280, height: 900 }], ['mobile', { width: 390, height: 844 }]] as const).map(async ([name, viewport]) => {
      const page = await browser.newPage({ viewport, ...(name === 'mobile' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
      });
      await page.goto(origin);
      if (shots) await page.screenshot({ path: `${shots}/pp-live-${name}-1-start.png` });
      await page.click('#live-start');
      await page.locator('#live-approve').waitFor({ state: 'visible', timeout: 300_000 });
      if (shots) await page.locator('#live').screenshot({ path: `${shots}/pp-live-${name}-2-approve.png` });
      await page.click('#live-approve');
      await page.waitForFunction(() => document.body.dataset.live || document.body.dataset.liveError, null, { timeout: 300_000 });
      if (shots) await page.locator('#live').screenshot({ path: `${shots}/pp-live-${name}-3-done.png` });
      const error = await page.evaluate(() => document.body.dataset.liveError);
      assert.equal(error, undefined, `${name}: ${error}`);
      const result = JSON.parse((await page.evaluate(() => document.body.dataset.live))!) as { small: string; big: string; refusal: string };
      assert.match(result.refusal, /Error\(Auth, InvalidAction\)/, 'the spending_limit refused the over-limit payment');
      for (const hash of [result.small, result.big]) assert.equal((await server.getTransaction(hash)).status, 'SUCCESS');
      assert.deepEqual(errors, []);
      console.log(`${name}: paid ${result.small}, refused over the limit, approved and paid ${result.big}`);
    }));
  } finally {
    await browser.close();
    http.close();
  }
});
