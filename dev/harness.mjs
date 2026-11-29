// Runs the page headless in Microsoft Edge with WebGPU on the real GPU and
// runs every check in dev/checks/. Usage:
//
//   npm install            (once; installs playwright-core, no browser download)
//   node dev/harness.mjs [name-filter] [--headed] [--gpu=<adapter text>]
//
// Each check module exports { name, viewport?, run(page) }. run() throws to
// fail and may return measurements, which are printed and written to
// out/checks.json. Each check gets a fresh page, so checks cannot leak state
// into one another; they still put back what they change.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_DIR = path.join(ROOT, 'dev', 'checks');
const READY_TIMEOUT_MS = 60000;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream' };

const args = process.argv.slice(2);
const headed = args.includes('--headed');
const filter = args.find((a) => !a.startsWith('--'));
// --gpu=<text>: fail unless the adapter's description contains this text (e.g. the vendor of the
// discrete GPU), so timings are never taken on the wrong GPU by accident.
const requiredGpu = args.find((a) => a.startsWith('--gpu='))?.slice(6);

function serve() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      let file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
      // Refuse anything outside the project folder (a bare prefix test would let a sibling such as "<root>-x" through).
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
      if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html');
      const body = await fs.readFile(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function loadChecks() {
  const files = (await fs.readdir(CHECK_DIR)).filter((f) => f.endsWith('.mjs')).sort();
  const checks = [];
  for (const f of files) {
    const m = await import(pathToFileURL(path.join(CHECK_DIR, f)).href);
    if (typeof m.run !== 'function' || !m.name) throw new Error(`${f}: a check must export name and run()`);
    checks.push({ file: f, ...m });
  }
  return checks.filter((c) => !filter || c.file.includes(filter) || c.name.includes(filter));
}

async function openPage(browser, base, viewport) {
  const context = await browser.newContext({ viewport: viewport ?? { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console error: ${m.text()}`); });
  await page.goto(`${base}/index.html`);
  await page.waitForFunction(() => window.watershedReady || window.watershedError, null, { timeout: READY_TIMEOUT_MS });
  const err = await page.evaluate(() => window.watershedError);
  if (err) throw new Error(`page failed to start: ${err}`);
  await page.evaluate(() => window.watershed.pause());   // checks drive frames themselves
  return { context, page, problems };
}

const checks = await loadChecks();
if (checks.length === 0) {
  console.error(`No checks found in ${CHECK_DIR}${filter ? ` matching "${filter}"` : ''}. That is a failure.`);
  process.exit(1);
}

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
// On machines with two GPUs (integrated + discrete) the browser may pick either; ask for the fast one.
const browser = await chromium.launch({ channel: 'msedge', headless: !headed, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu'] });
process.env.WATERSHED_REQUIRED_GPU = requiredGpu ?? '';
const results = [];
let failed = 0;

for (const check of checks) {
  const t0 = Date.now();
  let ctx;
  try {
    ctx = await openPage(browser, base, check.viewport);
    const measured = (await check.run(ctx.page)) ?? {};
    if (ctx.problems.length) throw new Error(ctx.problems.join('\n'));
    results.push({ check: check.name, file: check.file, pass: true, ms: Date.now() - t0, measured });
    console.log(`PASS  ${check.name}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    for (const [k, v] of Object.entries(measured)) console.log(`        ${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  } catch (e) {
    failed++;
    const extra = ctx?.problems?.length ? `\n${ctx.problems.join('\n')}` : '';
    results.push({ check: check.name, file: check.file, pass: false, ms: Date.now() - t0, error: String(e?.message || e) + extra });
    console.log(`FAIL  ${check.name}\n        ${String(e?.message || e).split('\n').join('\n        ')}${extra}`);
  } finally {
    await ctx?.context.close();
  }
}

await browser.close();
server.close();
await fs.mkdir(path.join(ROOT, 'out'), { recursive: true });
await fs.writeFile(path.join(ROOT, 'out', 'checks.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
