// Every landscape button loads from what is in the repository (2026-12-03: Moormans and the
// Rivanna overview showed "build it with the script" on the public site, their grids untracked).
// 1. Every file a shipped scene names (heights, land cover) is tracked by git (or staged).
// 2. In the page, each button makes its landscape with no error shown.
// 3. The compact heights decode in the page to the float32 heights the scene was built from
//    (their SHA-256, written by tools/compact_scene.mjs).
// 4. Balanced power at 512: Moormans (2048) averaged to 512 and conditioned again; every cell drains.
// 5. Over a 10 Mbit/s connection: the time from the click to the landscape, and the bytes fetched.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const name = 'every landscape button loads from the repository';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCENES = ['rivanna-doyles', 'rivanna-moormans', 'rivanna-overview', 'grown-1', 'grown-2', 'grown-3', 'grown-4'];
const BUTTONS = ['generated', 'flat', 'doyles', 'moormans', 'overview'];
const SLOW_BYTES_PER_S = 1.25e6;   // 10 Mbit/s; chosen (a slow-ish home or campus connection)
const SLOW_LATENCY_MS = 40;        // chosen
const MAX_SLOW_LOAD_MS = 60000;    // ms for the Rivanna overview over that connection; chosen (about 12 MB to fetch)

export async function run(page) {
  // 1. Tracked.
  const missing = [];
  for (const s of SCENES) {
    const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'scenes', s, 'scene.json'), 'utf8'));
    for (const f of [meta.heights, meta.landcover?.file].filter(Boolean)) {
      if (/^[a-z]+:\/\//.test(f)) continue;   // a URL elsewhere (a data host): not in the repository by design
      const rel = `scenes/${s}/${f}`;
      const r = spawnSync('git', ['ls-files', '--error-unmatch', rel], { cwd: ROOT, encoding: 'utf8' });
      if (r.status !== 0) missing.push(rel);
    }
  }
  if (missing.length) throw new Error(`not in the repository: ${missing.join(', ')}`);

  const base = page.url().replace(/\/index\.html.*$/, '');
  const open = async (q) => {
    await page.goto(`${base}/index.html?start=noise&${q}`);
    await page.waitForFunction(() => window.watershedReady || window.watershedError, null, { timeout: 120000 });
    const err = await page.evaluate(() => window.watershedError);
    if (err) throw new Error(`the page did not start: ${err}`);
  };
  const press = async (v, timeout = 120000) => {
    await page.evaluate(() => { window.__before = window.watershed.state.landscape; });
    await page.click(`[data-group="start"] [data-value="${v}"]`);
    await page.waitForFunction(() => {
      const s = window.watershed.state, fatal = document.getElementById('fatal');
      return (fatal && !fatal.hidden) || (s.landscape !== window.__before && !s.filling && s.filled?.landscape === s.landscape);
    }, null, { timeout });
    return page.evaluate(() => {
      const w = window.watershed, s = w.state, fatal = document.getElementById('fatal');
      return { fatal: fatal && !fatal.hidden ? fatal.textContent : null, title: s.landscape.title, size: w.terrain.size, from: s.landscape.downsampled?.from ?? null, conditioned: s.landscape.downsampled?.conditionedCells ?? null };
    });
  };

  // 2. Each button, at full power.
  await open('power=full');
  const loaded = {};
  for (const v of BUTTONS) {
    const r = await press(v);
    if (r.fatal) throw new Error(`the ${v} button: ${r.fatal}`);
    loaded[v] = `${r.title} (${r.size})`;
  }

  // 3. The compact heights decode to what they were built from.
  const decoded = await page.evaluate(async (names) => {
    const { HEIGHTS_ENCODING, planesToHeights, inflateRaw } = await import('/interface/compact.js');
    const out = {};
    for (const s of names) {
      const meta = await (await fetch(`/scenes/${s}/scene.json`)).json();
      if (meta.heightsEncoding !== HEIGHTS_ENCODING) continue;
      const z = new Uint8Array(await (await fetch(`/scenes/${s}/${meta.heights}`)).arrayBuffer());
      const h = planesToHeights(await inflateRaw(z), meta.size);
      const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', h.buffer))].map((b) => b.toString(16).padStart(2, '0')).join('');
      out[s] = { ok: hex === meta.heightsSha256, bytes: z.length, sha: hex, want: meta.heightsSha256 };
    }
    return out;
  }, SCENES);
  for (const [s, d] of Object.entries(decoded)) if (!d.ok) throw new Error(`${s}: the compact heights decode to SHA-256 ${d.sha}, not ${d.want}`);
  if (!decoded['rivanna-moormans'] || !decoded['rivanna-overview']) throw new Error('Moormans and the Rivanna overview are not in the compact form');

  // 4. Balanced at 512: Moormans averaged down.
  await open('power=balanced&grid=512');
  const m = await press('moormans');
  if (m.fatal) throw new Error(`moormans at balanced 512: ${m.fatal}`);
  if (m.size !== 512 || m.from !== 2048) throw new Error(`moormans at balanced 512 made a ${m.size} grid from ${m.from} (want 512 from 2048)`);
  // Drains as loaded: conditioning it again changes nothing (as check 48 asks of the grown hills).
  const again = await page.evaluate(async () => {
    const { conditionDem } = await import('/model/fill.js');
    const w = window.watershed, C = w.constants, t = w.terrain, h = await t.readHeights();
    return conditionDem(h.slice(), t.size, t.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS }).changed;
  });
  if (again !== 0) throw new Error(`moormans at 512: conditioning again changes ${again} cells; it should drain as loaded`);

  // 5. Over a slow connection.
  const cdp = await page.context().newCDPSession(page);
  let bytes = 0;
  const onResp = async (r) => { try { if (r.url().includes('/scenes/rivanna-overview/')) bytes += (await r.body()).length; } catch { /* gone */ } };
  page.on('response', onResp);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: SLOW_LATENCY_MS, downloadThroughput: SLOW_BYTES_PER_S, uploadThroughput: SLOW_BYTES_PER_S / 4 });
  const t0 = Date.now();
  let o;
  try { o = await press('overview', MAX_SLOW_LOAD_MS + 60000); }
  finally { await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); page.off('response', onResp); }
  const slowMs = Date.now() - t0;
  if (o.fatal) throw new Error(`the overview over 10 Mbit/s: ${o.fatal}`);
  if (slowMs > MAX_SLOW_LOAD_MS) throw new Error(`the overview took ${(slowMs / 1000).toFixed(0)} s over 10 Mbit/s (at most ${MAX_SLOW_LOAD_MS / 1000})`);

  const mb = (b) => `${(b / 1e6).toFixed(2)} MB`;
  return {
    loaded,
    compactHeights: Object.fromEntries(Object.entries(decoded).map(([s, d]) => [s, `${mb(d.bytes)}, decodes bit for bit`])),
    moormans512: `averaged from 2048 to 512, ${m.conditioned ?? '?'} cells conditioned again, every cell drains`,
    slowOverview: `${(slowMs / 1000).toFixed(1)} s from the click to the landscape at balanced 512 over 10 Mbit/s, ${mb(bytes)} of scene files fetched`,
  };
}
