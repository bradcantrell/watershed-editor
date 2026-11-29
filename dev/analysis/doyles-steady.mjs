// Steady-state flow on the Doyles River scene under uniform rain, for the comparison with
// Landlab's flow routing (tools/compare_drainage.py). Not a check: run with
//   node dev/harness.mjs steady --dir=dev/analysis --gpu=nvidia --logon-guard=external
// Writes out/analysis/doyles-steady-q.f32 (m^3/s leaving each cell, the sum of its 8 pipes),
// doyles-steady-depth.f32 and doyles-steady.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'steady flow on Doyles River for the drainage comparison';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'out', 'analysis');
const RAIN_MM_PER_H = 50;      // chosen: high enough that hillslopes reach steady flow quickly
const WATER_S = 40000;         // s; chosen: 3x the travel time down the longest flow path (about 14 km at 1 m/s)
const STEADY_TOLERANCE = 0.01; // outflow within 1 % of the rain; chosen

export async function run(page) {
  const r = await page.evaluate(async (P) => {
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, water = w.water;
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
    const t = w.terrain, N = t.size, dx = t.cellSize;
    W.quiet(water);
    water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
    const t0 = performance.now();
    const steps = Math.round(P.WATER_S / water.dt);
    const history = [];
    for (let done = 0; done < steps; done += 4000) {
      await W.run(water, Math.min(4000, steps - done), 1000);
      const ro = await water.readout();
      history.push(+(ro.discharge.total / (P.RAIN_MM_PER_H * 1e-3 / 3600 * (N * dx) ** 2)).toFixed(4));
    }
    const ro = await water.readout();
    const F = new Float32Array(await w.renderer.getArrayBufferAsync(water.flux.value));
    const q = new Float32Array(N * N);
    for (let k = 0; k < N * N; k++) { let s = 0; for (let c = 0; c < 8; c++) s += F[8 * k + c]; q[k] = s; }
    const d = await water.readDepth();
    const b64 = (a) => { const u = new Uint8Array(a.buffer); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
    const out = { q: b64(q), d: b64(d), N, dx, discharge: ro.discharge, history, ms: performance.now() - t0 };
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    return out;
  }, { RAIN_MM_PER_H, WATER_S });
  const rainQ = RAIN_MM_PER_H * 1e-3 / 3600 * (r.N * r.dx) ** 2;
  const steady = r.discharge.total / rainQ;
  if (Math.abs(steady - 1) > STEADY_TOLERANCE) throw new Error(`not steady: outflow ${(steady * 100).toFixed(1)} % of the rain (history ${r.history.join(', ')})`);
  await fs.mkdir(OUT, { recursive: true });
  await fs.writeFile(path.join(OUT, 'doyles-steady-q.f32'), Buffer.from(r.q, 'base64'));
  await fs.writeFile(path.join(OUT, 'doyles-steady-depth.f32'), Buffer.from(r.d, 'base64'));
  const meta = { scene: 'rivanna-doyles', rain_mm_per_h: RAIN_MM_PER_H, water_s: WATER_S, N: r.N, dx: r.dx, discharge_m3_per_s: r.discharge, rain_m3_per_s: rainQ, outflowOverRain: steady, history: r.history };
  await fs.writeFile(path.join(OUT, 'doyles-steady.json'), JSON.stringify(meta, null, 2));
  return { outflowOverRain: +steady.toFixed(4), history: r.history.join(' '), edges: `S ${r.discharge.south.toFixed(2)} E ${r.discharge.east.toFixed(2)} W ${r.discharge.west.toFixed(2)} N ${r.discharge.north.toFixed(2)} (rain ${rainQ.toFixed(2)})`, gpuWall_s: +(r.ms / 1000).toFixed(1) };
}
