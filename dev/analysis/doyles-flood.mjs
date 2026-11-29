// A design storm on the Doyles River scene, for the flood-shape comparison with Landlab's
// OverlandFlow (tools/compare_flood.py). Not a check: run with
//   node dev/harness.mjs flood --dir=dev/analysis --gpu=nvidia --logon-guard=external
// Storm: NOAA Atlas 14 Volume 2 (version 3), 2-year 60-minute depth at the scene centre
// (38.18 N, 78.69 W), 36 mm, falling evenly over one hour on the whole map (a block storm;
// chosen), then 7 hours dry. No infiltration or evaporation (Landlab's OverlandFlow has none).
// The outlet hydrograph is the water leaving through the south edge cells 720-751 (the Doyles
// River leaves at cell 739), every 60 s, for theta 0.6 (the model's setting), 0.7 and 0.8.
// Writes out/analysis/doyles-flood-ours.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'design storm on Doyles River for the flood-shape comparison';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STORM_MM = 36, STORM_S = 3600, TOTAL_S = 8 * 3600, SAMPLE_S = 60;
const THETAS = [0.6, 0.7, 0.8];
const GAUGE_PARTS = [45, 46];   // south-edge gauge parts (16 cells each at 1024): cells 720-751

export async function run(page) {
  const runs = {};
  for (const theta of THETAS) {
    runs[theta] = await page.evaluate(async (P) => {
      const W = await import('/dev/lib/water-helpers.js');
      const w = window.watershed, water = w.water, C = w.constants;
      await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
      W.quiet(water);
      water.u.theta.value = P.theta;
      const per = Math.round(P.SAMPLE_S / water.dt), parts = C.GAUGE_PARTS;
      const q = [], t0 = performance.now();
      let raining = true;
      water.setRain({ on: true, mmPerH: P.STORM_MM * 3600 / P.STORM_S });
      for (let s = 0; s < P.TOTAL_S; s += P.SAMPLE_S) {
        if (raining && s >= P.STORM_S) { water.setRain({ on: false }); raining = false; }
        await W.run(water, per, per);
        w.renderer.compute(water.k.gauge);
        const g = new Float32Array(await w.renderer.getArrayBufferAsync(water.gauge.value));
        q.push(P.GAUGE_PARTS.reduce((a, p) => a + g[3 * parts + p], 0));   // edge 3 = south
      }
      const ro = await water.readout();
      water.u.theta.value = C.WATER_THETA;
      W.restore(w);
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      return { q, stored_m3: ro.stored, ms: performance.now() - t0 };
    }, { theta, STORM_MM, STORM_S, TOTAL_S, SAMPLE_S, GAUGE_PARTS });
  }
  const summary = {};
  for (const [th, r] of Object.entries(runs)) {
    let peak = 0, at = 0, vol = 0, flick = 0;
    r.q.forEach((v, k) => { if (v > peak) { peak = v; at = (k + 1) * SAMPLE_S; } vol += v * SAMPLE_S; if (k > 1) flick += Math.abs(r.q[k] - 2 * r.q[k - 1] + r.q[k - 2]); });
    summary[`theta${th}`] = `peak ${peak.toFixed(1)} m3/s at ${(at / 60).toFixed(0)} min, volume ${(vol / 1e3).toFixed(0)} thousand m3, wobble ${(flick / peak).toFixed(3)}, gpu ${(r.ms / 1000).toFixed(0)} s`;
  }
  await fs.mkdir(path.join(ROOT, 'out', 'analysis'), { recursive: true });
  await fs.writeFile(path.join(ROOT, 'out', 'analysis', 'doyles-flood-ours.json'), JSON.stringify({
    storm: { depth_mm: STORM_MM, duration_s: STORM_S, source: 'NOAA Atlas 14 Vol. 2 v3, PDS 2-yr 60-min at 38.1835 N, 78.6866 W' },
    total_s: TOTAL_S, sample_s: SAMPLE_S, outletCells: [720, 751], runs,
  }, null, 1));
  return summary;
}
