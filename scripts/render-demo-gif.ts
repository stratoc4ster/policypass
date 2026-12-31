/**
 * Renders docs/media/demo-approve.gif from the recorded transcript of `npm run demo:approve`
 * (docs/evidence/approve-run.log). Every line shown is a line of that log; long explorer URLs are shortened to the
 * transaction hash's first 8 characters and setup lines are left out. Needs ffmpeg and Chromium (playwright-core).
 * Run: node scripts/render-demo-gif.ts
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { chromium } from 'playwright-core';

const log = readFileSync(new URL('../docs/evidence/approve-run.log', import.meta.url), 'utf8').split('\n');
const from = log.findIndex((l) => l.startsWith('Paywall behind PolicyPass'));
const to = log.findIndex((l) => l.startsWith('Everything as expected'));
if (from < 0 || to < 0) throw new Error('approve-run.log does not look like a demo:approve transcript');
const short = (l: string) => l.replace(/https:\/\/stellar\.expert\/explorer\/testnet\/tx\/([0-9a-f]{8})[0-9a-f]{56}/g, 'tx $1…');
const lines = ['$ npm run demo:approve', ...log.slice(from, to + 1).filter(Boolean).map(short).map((l) => l.replace(' Wrote docs/evidence/approve-run.json.', ''))]
  // Break the long simulation error after its prefix, so it wraps cleanly.
  .flatMap((l) => (l.includes('error message: ') ? l.split(/(?<=error message:) /).map((p, i) => (i ? `    ${p}` : p)) : [l]));

const FPS = 10; // output lines appear one by one; results hold a little longer
const schedule: number[] = []; // frame at which line i appears
let f = 0;
for (const [i, l] of lines.entries()) {
  schedule.push(f);
  f += i === 0 ? 6 : /HTTP 200|not paid|Everything/.test(l) ? 8 : 4;
}
const total = f + 25; // hold the final frame 2.5 s

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const paint = (l: string) => esc(l)
  .replace(/(HTTP 200|Everything as expected\.)/, '<b class="ok">$1</b>')
  .replace(/(not paid)/, '<b class="no">$1</b>')
  .replace(/^(\d\. )/, '<b>$1</b>');
const html = (frame: number) => {
  const shown = lines.map((l, i) => {
    if (frame < schedule[i]!) return '';
    if (i === 0) return `<div class="cmd">${esc(l)}</div>`; // shown from the first frame, so a static preview isn't empty
    return `<div>${paint(l)}</div>`;
  }).join('');
  return `<!doctype html><style>
    body{margin:0;background:#fcfaf8;font:17px/1.5 ui-monospace,Menlo,monospace;color:#190f0b}
    .win{margin:18px;border:1px solid #eee8e3;border-radius:10px;background:#fff;padding:14px 18px;height:394px;box-sizing:border-box}
    .bar{font:600 12px ui-sans-serif,-apple-system,sans-serif;color:#7a6f69;margin-bottom:10px;letter-spacing:.04em}
    .cmd{color:#7a6f69} b{font-weight:700} .ok{color:#ff4f00} .no{color:#190f0b;text-decoration:underline}
    div{white-space:pre-wrap;overflow-wrap:anywhere}
  </style><div class="win"><div class="bar">POLICYPASS · npm run demo:approve · Stellar testnet (recorded run)</div>${shown}</div>`;
};

const dir = new URL('../.policypass/gif-frames/', import.meta.url);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 430 } });
for (let i = 0; i < total; i++) {
  await page.setContent(html(i));
  await page.screenshot({ path: new URL(`f${String(i).padStart(4, '0')}.png`, dir).pathname });
}
await browser.close();
const out = new URL('../docs/media/demo-approve.gif', import.meta.url).pathname;
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', new URL('f%04d.png', dir).pathname,
  '-vf', 'split[a][b];[a]palettegen=max_colors=32:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', out]);
console.log(`wrote docs/media/demo-approve.gif: ${total} frames, ${(total / FPS).toFixed(1)} s`);
