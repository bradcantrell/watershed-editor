// A shipped scene's spun-up start (open item 13, item 3; the average base flow, decision 138): from the
// relaxed steady start (SUB_RELAX_DAYS), water run until it is steady under the steady start's own mean
// recharge (SUB_START_RECHARGE_MM_PER_YR), supplied to the water under the ground, with no rain, the
// plants drawing nothing (potential evapotranspiration 0) and nothing evaporating from open water: the
// recharge is what the year's rain leaves after both. So the scene opens on its average flow, its soils at field capacity. Steady: the water on
// the land and the count of channel cells each change by less than SETTLED_SHARE a day for SETTLED_DAYS
// days in a row; if that has not come by SPIN_MAX_DAYS it is an error. The page's own coupling (the water, then the soil buckets, then
// the water under the ground every SUB_STEP_S), plants from the scene's land cover, erosion off.
// Saves the water's depth (float32), the deficit under the ground and the buckets' water (uint16
// over DEFICIT_MAX_M and BUCKET_MAX_M), with the groundwater zone (decision 127) its deficit too
// (uint16 over the largest, rounded up to ZONE_STEP_M), and the channel field as the spin leaves it
// (its smoothed flow float32, 0 under FLOW_KEEP_SHARE of CHANNEL_Q; its width uint16 over the widest
// rounded up to WIDTH_STEP_M, 0 off the channel cells; 2 x its direction + on uint8; open item 45), deflated, as scenes/<scene>/spun-<n>.bin.z, and its entry
// in scene.json's "spun" (one line, replaced if there), with the key of the water constants it was
// made under (spunKey in main.js; a stale file is refused) and the commit. Not a check. One scene and grid a run:
//   SPIN='{"scene":"rivanna-doyles","n":512}' node dev/harness.mjs "spin scene" --dir=dev/analysis --gpu=nvidia --logon-guard=external
// ("maxDays": n in SPIN for another limit; "measure": true opens the state already made and only
// measures its balance). The balance: over one more day of the same spin, where the water supplied
// goes (off the map in the streams, off it under the ground, into the air from open water, into the
// store still filling), written
// to the entry as "balance". At the start each channel is filled to its uniform-flow
// depth for its base flow R a (Channel.fillToBaseFlow; decision 113), so the days are not spent
// filling the channels' trenches.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

export const name = 'spin scene';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SPIN_MAX_DAYS = 60;      // days of water at most; chosen
const SETTLED_SHARE = 0.01;    // share a day; chosen
const SETTLED_DAYS = 3;        // days in a row; chosen
const BATCH = 240;             // water steps (60 s, SUB_STEP_S) between the buckets' and the ground's updates, as the page
const DEFICIT_MAX_M = 0.1;     // m; the deficit's uint16 scale: the power law's largest deficit mp (SUB_POWER_MAX_DEFICIT_M), which the steady start does not pass
const BALANCE_TOL = 0.02;      // of the water supplied; how well its day's balance must close; chosen
const BUCKET_MAX_M = 0.2;      // m; the buckets' uint16 scale: their size (ECO_BUCKET_M)
const WIDTH_STEP_M = 1;       // m; the channel width's uint16 scale is its widest rounded up to this; chosen
const FLOW_KEEP_SHARE = 0.1;  // of CHANNEL_Q_M3_PER_S: a smoothed flow under this is saved as 0; chosen (such a cell needs ten times its flow to become a channel cell, and the field follows the flow within CHANNEL_HOLD_S, so it moves the hysteresis' start by at most a tenth of CHANNEL_Q; on Doyles River at 512 it keeps 17,000 of 262,144 cells and the flow takes 78 kB, not 932)
const ZONE_STEP_M = 0.01;      // m; the zone's uint16 scale is its largest deficit rounded up to this; chosen (the zone, exponential, has no largest deficit of its own)

export async function run(page) {
  const plan = JSON.parse(process.env.SPIN || '{}');
  if (!plan.scene || !plan.n) throw new Error('SPIN needs {"scene", "n"}');
  const file = path.join(ROOT, 'scenes', plan.scene, 'scene.json');
  if (!fs.existsSync(file)) throw new Error(`no ${file}`);
  const r = await page.evaluate(async (P) => {
    const w = window.watershed, C = w.constants;
    if (C.SUB_POWER_MAX_DEFICIT_M > P.DEFICIT_MAX_M || C.ECO_BUCKET_M > P.BUCKET_MAX_M) return { error: 'the uint16 scales no longer cover the deficit or the buckets' };
    const keepCap = w.state.gridCap, keepPet = w.ecology.u.pet.value, keepEv = w.water.u.evaporation.value;
    w.state.gridCap = P.n;
    try {
      await w.newLandscape({ kind: 'scene', scene: `scenes/${P.scene}/scene.json`, spun: !!P.measure });
      if (P.measure && !w.spun) return { error: 'the scene did not open on its spun-up state' };
      const water = w.water, eco = w.ecology, sub = w.subsurface, T = w.terrain, N = T.size, dx = T.cellSize;
      if (N !== P.n) return { error: `the scene opened at ${N}, not ${P.n}` };
      w.erosion.setEnabled(false); water.setRain({ on: false });
      const fill = P.measure ? null : await w.channel.fillToBaseFlow(), R = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / C.SECONDS_PER_YEAR;
      sub.setRecharge(R); eco.u.pet.value = 0; water.setEvaporation(0);
      let calm = 0, lastCells = null;
      const q = w.renderer.backend.device.queue, per = Math.round(86400 / water.dt / P.BATCH), t0 = performance.now(), days = [];
      const oneDay = async () => { for (let b = 0; b < per; b++) { water.step(P.BATCH); eco.afterWater(P.BATCH * water.dt, 0); sub.afterWater(P.BATCH * water.dt); if (b % 64 === 63) await q.onSubmittedWorkDone(); } await q.onSubmittedWorkDone(); };
      // Where a day's supply goes, m3/s: every store and every way out read before and after it.
      const balance = async () => {
        const read = async () => { const [a, b, k] = [await water.readout(), await sub.readout(), await eco.readBucket()]; let soil = 0; for (let i = 0; i < k.length; i += 2) soil += k[i]; return { t: water.time, land: a.out, under: b.outUnder, air: a.evaporated, stored: a.stored, soil: soil * dx * dx, ground: -b.deficit - (b.deepDeficit ?? 0) }; };
        const a = await read(); await oneDay(); const b = await read(), d = {}; for (const k in a) d[k] = (b[k] - a[k]) / (k === 't' ? 1 : b.t - a.t); d.supplied = R * N * N * dx * dx;
        const filling = d.stored + d.soil + d.ground, miss = d.supplied - d.land - d.under - d.air - filling;
        const r = (v) => +v.toFixed(3), out = { suppliedM3PerS: r(d.supplied), leavesInStreamsM3PerS: r(d.land), leavesUnderGroundM3PerS: r(d.under), evaporatesM3PerS: r(d.air), stillFillingM3PerS: r(filling), unaccountedM3PerS: r(miss) };
        return Math.abs(miss) > P.BALANCE_TOL * d.supplied || !(d.supplied > 0) ? { error: `the day's balance does not close: ${JSON.stringify(out)}` } : out;
      };
      if (P.measure) { const B = await balance(); return B.error ? B : { balance: B }; }
      for (let d = 1; d <= (P.maxDays ?? P.SPIN_MAX_DAYS) && calm < P.SETTLED_DAYS; d++) {
        await oneDay();
        const [ro, fd] = await Promise.all([water.readout(), w.channel.readField()]), cells = fd.on.reduce((a, v) => a + v, 0), was = days.at(-1);
        days.push({ day: d, storedM3: Math.round(ro.stored), outM3PerS: +ro.discharge.total.toFixed(4), cells });
        calm = was && Math.abs(ro.stored - was.storedM3) < P.SETTLED_SHARE * was.storedM3 && Math.abs(cells - lastCells) < P.SETTLED_SHARE * lastCells ? calm + 1 : 0;
        lastCells = cells;
      }
      if (calm < P.SETTLED_DAYS) return { error: `not steady after ${days.length} days: ${JSON.stringify(days.slice(-4))}` };
      const Z = sub.below, bedsId = w.state.scene.meta.nhdBeds && C.CHANNEL_NHD_BEDS ? w.state.scene.meta.nhdBeds[String(N)]?.id ?? null : null;
      if (!!bedsId !== !!w.channel.savedBeds()) return { error: 'the beds in the channel are not the scene\'s' };
      if (!!Z !== C.GROUNDWATER_ON) return { error: `the groundwater zone is ${Z ? 'built' : 'not built'} with GROUNDWATER_ON ${C.GROUNDWATER_ON}` };
      const [depth, deficit, bucket, zd, ch] = await Promise.all([water.readDepthExact(), sub.readDeficit(), eco.readBucket(), Z ? Z.readDeficit() : null, w.channel.readField()]);
      const c = N * N, at = (zd ? 10 : 8) * c, buf = new ArrayBuffer(at + 7 * c), f = new Float32Array(buf, 0, c), u = new Uint16Array(buf, 4 * c, (zd ? 3 : 2) * c);
      // The channel field (format 2, open item 45): its smoothed flow, its width, its direction and channel cells, as the spin leaves them.
      let wideM = 0; for (let k = 0; k < c; k++) { if (!(ch.width[k] >= 0) || !(ch.flow[k] >= 0) || !Number.isFinite(ch.flow[k])) return { error: `the channel field at a cell: flow ${ch.flow[k]}, width ${ch.width[k]}` }; wideM = Math.max(wideM, ch.width[k]); }
      const widthMax = Math.max(P.WIDTH_STEP_M, Math.ceil(wideM / P.WIDTH_STEP_M) * P.WIDTH_STEP_M);
      const cf = new Float32Array(buf, at, c), cw = new Uint16Array(buf, at + 4 * c, c), cc = new Uint8Array(buf, at + 6 * c, c);
      // Off the channel cells the width is not read (water, erosion, the reading and the leaf take it only in a channel cell) and the field sets it again at its next update: saved as 0.
      const keepQ = P.FLOW_KEEP_SHARE * C.CHANNEL_Q_M3_PER_S;
      for (let k = 0; k < c; k++) { cf[k] = ch.flow[k] >= keepQ ? ch.flow[k] : 0; cw[k] = ch.on[k] ? Math.round(ch.width[k] / widthMax * 65535) : 0; cc[k] = 2 * ch.dir[k] + ch.on[k]; }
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
      const B = await balance(); if (B.error) return B;
      return { balance: B, key: w.spunKey(), beds: bedsId, rA: R * N * N * dx * dx, N, dx, days, fill, clipped, zoneMax, zoneMeanMm, widthMax, flowKeep: keepQ, wallS: Math.round((performance.now() - t0) / 1000), b64: btoa(s) };
    } finally {
      w.subsurface.setRecharge(0); w.ecology.u.pet.value = keepPet; w.water.u.evaporation.value = keepEv; w.state.gridCap = keepCap;
    }
  }, { ...plan, SPIN_MAX_DAYS, SETTLED_SHARE, SETTLED_DAYS, BATCH, DEFICIT_MAX_M, BUCKET_MAX_M, ZONE_STEP_M, WIDTH_STEP_M, FLOW_KEEP_SHARE, BALANCE_TOL });
  if (r.error) throw new Error(r.error);
  if (plan.measure) {   // the entry's "balance" alone, the rest of the line as it is
    const text = fs.readFileSync(file, 'utf8'), lines = text.split('\n'), at = lines.findIndex((l) => l.startsWith('  "spun": ')), comma = lines[at].trimEnd().endsWith(',');
    const spun = JSON.parse(lines[at].trimEnd().replace(/,$/, '').slice('  "spun": '.length)); spun[String(plan.n)].balance = r.balance;
    lines[at] = `  "spun": ${JSON.stringify(spun)}${comma ? ',' : ''}`; const out = lines.join('\n'); JSON.parse(out); fs.writeFileSync(file, out);
    return { scene: plan.scene, n: plan.n, balance: JSON.stringify(r.balance) };
  }
  if (r.clipped) throw new Error(`${r.clipped} cells outside the uint16 scales`);
  const name = `spun-${plan.n}.bin.z`, z = zlib.deflateRawSync(Buffer.from(r.b64, 'base64'), { level: 9 });
  fs.writeFileSync(path.join(ROOT, 'scenes', plan.scene, name), z);
  // The entry, as one line of scene.json's "spun", so nothing else in the file changes.
  const commit = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim() + (execSync('git status --porcelain --untracked-files=no -- model main.js', { cwd: ROOT }).toString().trim() ? ' with uncommitted model changes' : '');
  const text = fs.readFileSync(file, 'utf8'), meta = JSON.parse(text), last = r.days.at(-1), before = r.days.at(-2);
  const spun = { ...(meta.spun ?? {}), [String(plan.n)]: { file: name, encoding: 'deflate-raw', layout: `float32 depth (m), uint16 deficit (x deficitMax_m / 65535), uint16 bucket water (x bucketMax_m / 65535)${r.zoneMax ? ", uint16 the groundwater zone's deficit (x zoneDeficitMax_m / 65535)" : ''}, float32 the channel field's smoothed flow (m3/s; 0 under channelFlowKeep_m3s), uint16 its width (0 off the channel cells) (x channelWidthMax_m / 65535), uint8 2 x its direction + 1 in a channel cell, n x n each`, deficitMax_m: DEFICIT_MAX_M, bucketMax_m: BUCKET_MAX_M, channelWidthMax_m: r.widthMax, channelFlowKeep_m3s: +r.flowKeep.toPrecision(4), ...(r.zoneMax ? { zoneDeficitMax_m: +r.zoneMax.toFixed(2), zoneDeficitMeanMm: +r.zoneMeanMm.toFixed(2) } : {}), days: r.days.length, meaning: 'average flow: what the streams carry when the ground is fed at its yearly mean, soils at field capacity', from: 'the relaxed steady start, its channels filled to their uniform-flow depth for R a, then steady under the mean recharge, no rain, plants drawing nothing and nothing evaporating, erosion off, plants from the land cover', ...(r.beds ? { beds: r.beds } : {}), rechargeM3PerS: +r.rA.toFixed(3), channelFillM3: Math.round(r.fill.addedM3), balance: r.balance, storedM3: last.storedM3, outM3PerS: last.outM3PerS, lastDayStoredChange: +((last.storedM3 - before.storedM3) / Math.max(before.storedM3, 1)).toFixed(4), key: r.key, commit, by: 'dev/analysis/spin-scenes.mjs' } };
  const line = `  "spun": ${JSON.stringify(spun)}`;
  const lines = text.replace(/\s+$/, '').split('\n'), at = lines.findIndex((l) => l.startsWith('  "spun": '));
  if (at >= 0) lines[at] = line + (lines[at].trimEnd().endsWith(',') ? ',' : '');
  else { if (lines.at(-1) !== '}') throw new Error('scene.json does not end with a closing brace on its own line'); lines[lines.length - 2] += ','; lines.splice(lines.length - 1, 0, line); }
  const out = lines.join('\n') + '\n';
  JSON.parse(out);
  fs.writeFileSync(file, out);
  return { scene: plan.scene, n: r.N, file: name, kB: Math.round(z.length / 1024), wallS: r.wallS, fill: `${Math.round(r.fill.addedM3)} m3 into ${r.fill.cells} channel cells`, days: r.days.filter((d) => [1, 3, 7, 14, 21, 28].includes(d.day) || d.day === r.days.length).map((d) => `day ${d.day} ${d.storedM3} m3, ${d.outM3PerS} m3/s out, ${d.cells} channel cells`).join('; '), recharge: `${r.rA.toFixed(2)} m3/s over the map` };
}
