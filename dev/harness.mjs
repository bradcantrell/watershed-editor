// Runs the page headless in Playwright's Chromium with WebGPU on the real GPU and
// runs every check in dev/checks/. Usage:
//
//   npm install                        (once; installs playwright-core)
//   npx playwright-core install chromium   (once; downloads Playwright's Chromium)
//   node dev/harness.mjs [name-filter] [--headed] [--gpu=<adapter text>] [--logon-guard=external] [--dir=dev/pictures]
//
// --dir runs the modules in another folder of the project the same way (dev/pictures: pictures
// for reports, not checks).
//
// Each check module exports { name, viewport?, timing?, run(page, env) }. run() throws to
// fail and may return measurements, which are printed and written to
// out/checks.json. Each check gets a fresh page, so checks cannot leak state
// into one another; they still put back what they change.
//
// Frame timing on a shared GPU: a check that times frames exports timing 'all' (it asserts frame
// time and nothing else) or 'part' (frame time among other things). Before it, with no page open,
// the harness asks nvidia-smi how busy the GPU is. Over GPU_SHARED_BUSY_PCT busy on average, or with
// over GPU_SHARED_MEM_MIB in use, something else is using it (on the workstation, a language model
// server when no GPU lease is held), so the timing cannot be judged. A 'timing all' check is then not run and reports "inconclusive: GPU shared (N% busy)"; a
// 'timing part' check runs with env.gpuShared set, leaves out its frame-time assertions, and says
// so in measured.inconclusive. Inconclusive checks are counted apart in the summary. With the GPU
// idle (a lease held, or nothing else running) they run as before.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const READY_TIMEOUT_MS = 60000;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream', '.f32': 'application/octet-stream' };

const args = process.argv.slice(2);
const dirArg = args.find((a) => a.startsWith('--dir='))?.slice(6);
const DEFAULT_CHECK_DIR = path.resolve(ROOT, 'dev', 'checks');
const CHECK_DIR = path.resolve(ROOT, dirArg ?? path.join('dev', 'checks'));
if (!CHECK_DIR.startsWith(ROOT + path.sep)) { console.error(`--dir must be inside the project: ${CHECK_DIR}`); process.exit(1); }
const headed = args.includes('--headed');
const filter = args.find((a) => !a.startsWith('--'));
// --gpu=<text>: fail unless the adapter's description contains this text (e.g. the vendor of the
// discrete GPU), so timings are never taken on the wrong GPU by accident.
const requiredGpu = args.find((a) => a.startsWith('--gpu='))?.slice(6);
const GPU_SHARED_BUSY_PCT = 15;     // % busy on average with no check running, over which frame timing is inconclusive; chosen (idle reads 0-5 %)
const GPU_SHARED_MEM_MIB = 16384;   // MiB in use with no check running, over which another program holds the GPU (a loaded language model works in bursts the busy readings can miss); chosen
const GPU_SAMPLES = 10, GPU_SAMPLE_MS = 200;  // nvidia-smi readings over 2 s; their mean is used; chosen

// How busy the GPU is with no page open: the mean of nvidia-smi's utilisation over 2 s (the
// busiest GPU if there are several), and the most memory in use. null where nvidia-smi is absent
// (then timing checks run as before).
async function gpuLoad() {
  const busy = [];
  let mem = null;
  for (let k = 0; k < GPU_SAMPLES; k++) {
    const r = spawnSync('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used', '--format=csv,noheader,nounits'], { encoding: 'utf8' });
    if (r.status !== 0 || !r.stdout) return null;
    const rows = r.stdout.trim().split(/\r?\n/).map((l) => l.split(',').map((v) => Number(v.trim())));
    busy.push(Math.max(...rows.map((x) => x[0]))); mem = Math.max(...rows.map((x) => x[1]));
    if (k < GPU_SAMPLES - 1) await new Promise((res) => setTimeout(res, GPU_SAMPLE_MS));
  }
  return { busyPct: Math.round(busy.reduce((a, b) => a + b, 0) / busy.length), memMiB: mem };
}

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
    // Outside dev/checks (--dir), plain Node scripts sit beside the page runs: skipped, and said so.
    if (CHECK_DIR !== DEFAULT_CHECK_DIR && typeof m.run !== 'function') { console.log(`(${f}: not a page run, skipped)`); continue; }
    if (typeof m.run !== 'function' || !m.name) throw new Error(`${f}: a check must export name and run()`);
    checks.push({ file: f, ...m });
  }
  return checks.filter((c) => !filter || c.file.includes(filter) || c.name.includes(filter));
}

// One browser and one persistent profile for the whole run (see the launch below); each check
// gets a fresh page. The page keeps no browser storage, so pages cannot leak state through it.
async function openPage(context, base, viewport) {
  await context.clearCookies();
  const page = await context.newPage();
  await page.setViewportSize(viewport ?? { width: 1600, height: 1000 });
  const problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const warnings = [];   // reported only if the page fails to start
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console error: ${m.text()}`); else if (m.type() === 'warning') warnings.push(`console warning: ${m.text().slice(0, 300)}`); });
  // The checks start on the noise generator's hills (the app itself opens on a grown landscape; check
  // 48 covers that), in the editor's own colours, which most checks measure. The page opens in the
  // cyanotype (decision 125, stage C2): the checks that load it plain (the opening, power, phone
  // and grown-hills checks) and checks 104 and 106 are the cyanotype's smoke set.
  await page.goto(`${base}/index.html?start=noise&look=colour`);
  try {
    await page.waitForFunction(() => window.watershedReady || window.watershedError, null, { timeout: READY_TIMEOUT_MS });
  } catch (e) {
    throw new Error(`page did not start within ${READY_TIMEOUT_MS / 1000} s${problems.length + warnings.length ? `:${String.fromCharCode(10)}${[...problems, ...warnings].join(String.fromCharCode(10))}` : ' (no console errors)'}`);
  }
  const err = await page.evaluate(() => window.watershedError);
  if (err) throw new Error(`page failed to start: ${err}`);
  await page.evaluate(() => window.watershed.pause());   // checks drive frames themselves
  return { page, problems };
}

// Chromium on Windows checks whether the account's password is blank by calling LogonUser with
// an empty password, which Windows logs as a failed logon (event 4625); enough of them lock the
// account. It caches the answer in Local State, and skips the call while the cached
// os_password_last_changed is not older than the account's last password change
// (CheckBlankPasswordWithPrefs in chrome/browser/password_manager/password_manager_util_win.cc;
// pref names in components/password_manager/core/common/password_manager_pref_names.h).
// So: a fixed profile folder reused on every run, with that cache filled in before the first
// launch ("not blank", changed now), so the check never calls LogonUser.
// Never launch a browser here with a fresh or temporary profile: one failed logon per launch
// locked the account after a few runs.
const PROFILE_DIR = path.join(ROOT, 'out', 'chromium-profile');
const WINDOWS_EPOCH_OFFSET_US = 11644473600000000n;   // microseconds from 1601-01-01 to 1970-01-01 (base::Time internal value)
async function prepareProfile() {
  await fs.mkdir(PROFILE_DIR, { recursive: true });
  const file = path.join(PROFILE_DIR, 'Local State');
  let state = {};
  try { state = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* new profile */ }
  const pm = (state.password_manager ??= {});
  if (pm.os_password_last_changed === undefined) {
    pm.os_password_blank = false;
    pm.os_password_last_changed = String(BigInt(Date.now()) * 1000n + WINDOWS_EPOCH_OFFSET_US);
    await fs.writeFile(file, JSON.stringify(state));
  }
}

const checks = await loadChecks();
if (checks.length === 0) {
  console.error(`No checks found in ${CHECK_DIR}${filter ? ` matching "${filter}"` : ''}. That is a failure.`);
  process.exit(1);
}

// Failed-logon guard (Windows only). Count Security event 4625 before the run and after every
// check; any new one stops the run with a failure. Reading the Security log needs admin rights
// or the Event Log Readers group. If it cannot be read the run refuses to start, unless
// --logon-guard=external says someone else is counting before and after.
const externalGuard = args.includes('--logon-guard=external');
function failedLogons() {
  if (process.platform !== 'win32') return 0;
  const ps = "try { (Get-WinEvent -LogName Security -FilterXPath '*[System[EventID=4625]]' -ErrorAction Stop | Measure-Object).Count } " +
    "catch { if ($_.FullyQualifiedErrorId -like 'NoMatchingEventsFound*') { 0 } else { 'UNREADABLE' } }";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' });
  const n = Number(r.stdout.trim());
  return Number.isFinite(n) && r.stdout.trim() !== '' ? n : null;
}
const logonsBefore = failedLogons();
if (logonsBefore === null) {
  if (!externalGuard) {
    console.error('Cannot read the Windows Security log to count failed logons (event 4625), so the run will not start.\n' +
      'Run from an elevated shell, join Event Log Readers, or pass --logon-guard=external when someone else counts before and after.');
    process.exit(1);
  }
  console.log('WARNING: failed-logon guard is external; this run does not count event 4625 itself.');
} else console.log(`failed logons (4625) before the run: ${logonsBefore}`);
function newFailedLogons() {
  if (logonsBefore === null) return 0;
  const now = failedLogons();
  if (now === null) throw new Error('failed-logon guard: the Security log became unreadable');
  return now - logonsBefore;
}

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
// Playwright's own Chromium (not an installed browser), launched once per run with the fixed
// profile above. channel 'chromium' is the full browser in new headless mode, which has WebGPU.
// On machines with two GPUs (integrated + discrete) the browser may pick either; ask for the fast one.
await prepareProfile();
const browser = await chromium.launchPersistentContext(PROFILE_DIR, {
  channel: 'chromium', headless: !headed, viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu'],
});
for (const p of browser.pages()) await p.close();
process.env.WATERSHED_REQUIRED_GPU = requiredGpu ?? '';
const results = [];
let failed = 0, inconclusive = 0;
let logonAlarm = 0;

for (const check of checks) {
  logonAlarm = newFailedLogons();
  if (logonAlarm > 0) break;
  const t0 = Date.now();
  const load = check.timing ? await gpuLoad() : null;
  const gpuShared = load && (load.busyPct > GPU_SHARED_BUSY_PCT || load.memMiB > GPU_SHARED_MEM_MIB) ? load : null;
  if (gpuShared && check.timing === 'all') {
    inconclusive++;
    const why = `inconclusive: GPU shared (${gpuShared.busyPct}% busy, ${gpuShared.memMiB} MiB in use, with no check running)`;
    results.push({ check: check.name, file: check.file, pass: null, inconclusive: why });
    console.log(`SKIP  ${check.name}\n        ${why}`);
    continue;
  }
  let ctx;
  try {
    ctx = await openPage(browser, base, check.viewport);
    const measured = (await check.run(ctx.page, { gpuShared })) ?? {};
    // A check that makes console errors on purpose names them (expectedConsoleErrors, a RegExp);
    // every other console error still fails it.
    if (check.expectedConsoleErrors) ctx.problems = ctx.problems.filter((p) => !check.expectedConsoleErrors.test(p));
    if (ctx.problems.length) throw new Error(ctx.problems.join('\n'));
    if (gpuShared && check.timing === 'part') {
      inconclusive++;
      measured.inconclusive = `frame time not judged: GPU shared (${gpuShared.busyPct}% busy, ${gpuShared.memMiB} MiB in use, with no check running)`;
    }
    results.push({ check: check.name, file: check.file, pass: true, ms: Date.now() - t0, measured });
    console.log(`PASS  ${check.name}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    for (const [k, v] of Object.entries(measured)) console.log(`        ${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  } catch (e) {
    failed++;
    const extra = ctx?.problems?.length ? `\n${ctx.problems.join('\n')}` : '';
    results.push({ check: check.name, file: check.file, pass: false, ms: Date.now() - t0, error: String(e?.message || e) + extra });
    console.log(`FAIL  ${check.name}\n        ${String(e?.message || e).split('\n').join('\n        ')}${extra}`);
  } finally {
    await ctx?.page.close();
  }
}

await browser.close();
server.close();
if (!logonAlarm) logonAlarm = newFailedLogons();
if (logonAlarm > 0) {
  console.error(`STOPPED: ${logonAlarm} new failed logon(s) (event 4625) appeared during the run. Do not run again until this is understood.`);
  failed++;
} else if (logonsBefore !== null) console.log('failed logons (4625): none new during the run');
await fs.mkdir(path.join(ROOT, 'out'), { recursive: true });
await fs.writeFile(path.join(ROOT, 'out', 'checks.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
const skipped = results.filter((r) => r.pass === null).length;
console.log(`\n${results.length - failed - skipped} passed, ${failed} failed${inconclusive ? `, ${inconclusive} inconclusive (GPU shared: ${skipped} not run, ${inconclusive - skipped} with frame time not judged)` : ''}`);
process.exit(failed ? 1 : 0);
