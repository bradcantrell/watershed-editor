// A shipped scene's spun-up start (open item 13, item 3): from the relaxed steady start (SUB_RELAX_DAYS),
// SPIN_DAYS of water with no rain, the page's own coupling (the water, then the soil buckets, then
// the water under the ground every SUB_STEP_S), plants from the scene's land cover, erosion off.
// Saves the water's depth (float32), the deficit under the ground and the buckets' water (uint16
// over DEFICIT_MAX_M and BUCKET_MAX_M), with the groundwater zone (decision 127) its deficit too
// (uint16 over the largest, rounded up to ZONE_STEP_M), deflated, as scenes/<scene>/spun-<n>.bin.z, and its entry
// in scene.json's "spun" (one line, replaced if there), with the key of the water constants it was
// made under (spunKey in main.js; a stale file is refused) and the commit. Not a check. One scene and grid a run:
//   SPIN='{"scene":"rivanna-doyles","n":512}' node dev/harness.mjs "spin scene" --dir=dev/analysis --gpu=nvidia --logon-guard=external
// ("days": n in SPIN for another length). At the start each channel is filled to its uniform-flow
// depth for its base flow R a (Channel.fillToBaseFlow; decision 113), so the days are not spent
// filling the channels' trenches.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

export const name = 'spin scene';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SPIN_DAYS = 14;          // days of water without rain; chosen: on Doyles at 1024 the water on the land rose 3 % from day 10 to 14 and what left the map stayed at 0.10 m^3/s (2026-12-03)
const BATCH = 240;             // water steps (60 s, SUB_STEP_S) between the buckets' and the ground's updates, as the page
const DEFICIT_MAX_M = 0.1;     // m; the deficit's uint16 scale: the power law's largest deficit mp (SUB_POWER_MAX_DEFICIT_M), which the steady start does not pass
const BUCKET_MAX_M = 0.2;      // m; the buckets' uint16 scale: their size (ECO_BUCKET_M)
const ZONE_STEP_M = 0.01;      // m; the zone's uint16 scale is its largest deficit rounded up to this; chosen (the zone, exponential, has no largest deficit of its own)

export async function run(page) {
  const plan = JSON.parse(process.env.SPIN || '{}');
  if (!plan.scene || !plan.n) throw new Error('SPIN needs {"scene", "n"}');
  const file = path.join(ROOT, 'scenes', plan.scene, 'scene.json');
  if (!fs.existsSync(file)) throw new Error(`no ${file}`);
  const r = await page.evaluate(async (P) => {
    const w = window.watershed, C = w.constants;
    if (C.SUB_POWER_MAX_DEFICIT_M > P.DEFICIT_MAX_M || C.ECO_BUCKET_M > P.BUCKET_MAX_M) return { error: 'the uint16 scales no longer cover the deficit or the buckets' };
    const keepCap = w.state.gridCap;
    w.state.gridCap = P.n;
    try {
      await w.newLandscape({ kind: 'scene', scene: `scenes/${P.scene}/scene.json`, spun: false });
      const water = w.water, eco = w.ecology, sub = w.subsurface, T = w.terrain, N = T.size, dx = T.cellSize;
      if (N !== P.n) return { error: `the scene opened at ${N}, not ${P.n}` };
      w.erosion.setEnabled(false); water.setRain({ on: false });
      const fill = await w.channel.fillToBaseFlow();
      const q = w.renderer.backend.device.queue, per = Math.round(86400 / water.dt / P.BATCH), t0 = performance.now(), days = [];
      for (let d = 1; d <= (P.days ?? P.SPIN_DAYS); d++) {
        for (let b = 0; b < per; b++) { water.step(P.BATCH); eco.afterWater(P.BATCH * water.dt, 0); sub.afterWater(P.BATCH * water.dt); if (b % 64 === 63) await q.onSubmittedWorkDone(); }
        await q.onSubmittedWorkDone();
        const ro = await water.readout();
        days.push({ day: d, storedM3: Math.round(ro.stored), outM3PerS: +ro.discharge.total.toFixed(4) });
      }
      const Z = sub.below;
      if (!!Z !== C.GROUNDWATER_ON) return { error: `the groundwater zone is ${Z ? 'built' : 'not built'} with GROUNDWATER_ON ${C.GROUNDWATER_ON}` };
      const [depth, deficit, bucket, zd] = await Promise.all([water.readDepthExact(), sub.readDeficit(), eco.readBucket(), Z ? Z.readDeficit() : null]);
      const c = N * N, buf = new ArrayBuffer((zd ? 10 : 8) * c), f = new Float32Array(buf, 0, c), u = new Uint16Array(buf, 4 * c, (zd ? 3 : 2) * c);
      let zoneMax, zoneMeanMm;
      if (zd) {
        let hi = 0; for (const v of zd) { if (!(v >= 0)) return { error: `the zone's deficit is ${v} at a cell` }; hi = Math.max(hi, v); }
        zoneMax = Math.max(P.ZONE_STEP_M, Math.ceil(hi / P.ZONE_STEP_M) * P.ZONE_STEP_M);
        for (let k = 0; k < c; k++) u[2 * c + k] = Math.round(zd[k] / zoneMax * 65535);
        zoneMeanMm = zd.reduce((x, v) => x + v, 0) / c * 1000;
      }
      let clipped = 0;
      for (let k = 0; k < c; k++) {
        f[k] = depth[k];
        const dq = deficit[k] / P.DEFICIT_MAX_M, bq = bucket[2 * k] / P.BUCKET_MAX_M;
        if (dq > 1 || bq > 1 || dq < 0 || bq < 0) clipped++;
        u[k] = Math.round(Math.min(1, Math.max(0, dq)) * 65535); u[c + k] = Math.round(Math.min(1, Math.max(0, bq)) * 65535);
      }
      const bytes = new Uint8Array(buf); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { key: w.spunKey(), N, dx, days, fill, clipped, zoneMax, zoneMeanMm, wallS: Math.round((performance.now() - t0) / 1000), b64: btoa(s) };
    } finally {
      w.state.gridCap = keepCap;
    }
  }, { ...plan, SPIN_DAYS, BATCH, DEFICIT_MAX_M, BUCKET_MAX_M, ZONE_STEP_M });
  if (r.error) throw new Error(r.error);
  if (r.clipped) throw new Error(`${r.clipped} cells outside the uint16 scales`);
  const name = `spun-${plan.n}.bin.z`, z = zlib.deflateRawSync(Buffer.from(r.b64, 'base64'), { level: 9 });
  fs.writeFileSync(path.join(ROOT, 'scenes', plan.scene, name), z);
  // The entry, as one line of scene.json's "spun", so nothing else in the file changes.
  const commit = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim() + (execSync('git status --porcelain --untracked-files=no -- model main.js', { cwd: ROOT }).toString().trim() ? ' with uncommitted model changes' : '');
  const text = fs.readFileSync(file, 'utf8'), meta = JSON.parse(text), last = r.days.at(-1), before = r.days.at(-2);
  const spun = { ...(meta.spun ?? {}), [String(plan.n)]: { file: name, encoding: 'deflate-raw', layout: `float32 depth (m), uint16 deficit (x deficitMax_m / 65535), uint16 bucket water (x bucketMax_m / 65535)${r.zoneMax ? ", uint16 the groundwater zone's deficit (x zoneDeficitMax_m / 65535)" : ''}, n x n each`, deficitMax_m: DEFICIT_MAX_M, bucketMax_m: BUCKET_MAX_M, ...(r.zoneMax ? { zoneDeficitMax_m: +r.zoneMax.toFixed(2), zoneDeficitMeanMm: +r.zoneMeanMm.toFixed(2) } : {}), days: r.days.length, from: 'the relaxed steady start, its channels filled to their uniform-flow depth for R a, no rain, erosion off, plants from the land cover', channelFillM3: Math.round(r.fill.addedM3), storedM3: last.storedM3, outM3PerS: last.outM3PerS, lastDayStoredChange: +((last.storedM3 - before.storedM3) / Math.max(before.storedM3, 1)).toFixed(4), key: r.key, commit, by: 'dev/analysis/spin-scenes.mjs' } };
  const line = `  "spun": ${JSON.stringify(spun)}`;
  const lines = text.replace(/\s+$/, '').split('\n'), at = lines.findIndex((l) => l.startsWith('  "spun": '));
  if (at >= 0) lines[at] = line + (lines[at].trimEnd().endsWith(',') ? ',' : '');
  else { if (lines.at(-1) !== '}') throw new Error('scene.json does not end with a closing brace on its own line'); lines[lines.length - 2] += ','; lines.splice(lines.length - 1, 0, line); }
  const out = lines.join('\n') + '\n';
  JSON.parse(out);
  fs.writeFileSync(file, out);
  return { scene: plan.scene, n: r.N, file: name, kB: Math.round(z.length / 1024), wallS: r.wallS, fill: `${Math.round(r.fill.addedM3)} m3 into ${r.fill.cells} channel cells`, days: r.days.filter((d) => [1, 3, 7, 10, 14, 21, 28].includes(d.day)).map((d) => `day ${d.day} ${d.storedM3} m3, ${d.outM3PerS} m3/s out`).join('; ') };
}
