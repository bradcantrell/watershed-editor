// Long-term mode on Doyles River for 20,000 years, as the Landlab SPACE reference
// (tools/space_reference.py: 2 m soil everywhere, 500-year steps, no uplift). Not a check:
//   node dev/harness.mjs longterm --dir=dev/analysis --gpu=nvidia --logon-guard=external
// Writes out/analysis/lt-lowering-<routing>.f32 (m, positive = lowered) and lt-<routing>.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'long-term mode on Doyles River, 20 kyr';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const YEARS = 20000, DT = 500;

export async function run(page) {
  const summary = {};
  for (const routing of (process.env.WATERSHED_ROUTING ?? 'd8,mfd').split(',')) {
    const r = await page.evaluate(async (P) => {
      const W = await import('/dev/lib/water-helpers.js');
      const w = window.watershed, water = w.water, C = w.constants;
      await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
      const t = w.terrain, lt = w.longTerm, e = w.erosion, N = t.size, A = t.cellSize ** 2;
      W.quiet(water);
      t.setSoil(new Float32Array(N * N).fill(2));
      lt.reset(); lt.setRouting(P.routing); lt.setStepYears(P.DT); lt.setProduction(false);   // as the Landlab reference, which has no weatherer (decision 117)
      const t0 = performance.now();
      lt.step(1);
      await w.renderer.backend.device.queue.onSubmittedWorkDone();
      const cold = performance.now() - t0;
      const t1 = performance.now();
      for (let s = 1; s < P.YEARS / P.DT; s += 5) { lt.step(Math.min(5, P.YEARS / P.DT - s)); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
      const warm = (performance.now() - t1) / (P.YEARS / P.DT - 1);
      e.creep(0, { flushAll: true });
      const [z, soil, lg, q] = await Promise.all([t.readChange(), t.readSoil(), lt.readLedger(), lt.readDischarge()]);
      // Balance: sum over cells of (1 - phi) x soil change + bedrock change, against what left the map.
      let bal = 0, gross = 0, out = 0, low = 0, nan = 0;
      const lowering = new Float32Array(N * N);
      for (let k = 0; k < N * N; k++) {
        if (!Number.isFinite(z[k])) nan++;
        const dT = soil[k] - 2, dBr = z[k] - dT;
        bal += (1 - C.LT_PHI) * dT + dBr; gross += Math.abs(z[k]); out += lg[k] / A; low += z[k]; lowering[k] = -z[k];
      }
      const u = new Uint8Array(lowering.buffer); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      let qmax = 0; for (const v of q) qmax = Math.max(qmax, v);
      lt.setProduction(true);
      W.restore(w);
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      return { years: lt.years, rate: -low / (N * N) / P.YEARS, balance: (bal + out) / gross, nan, coldMs: cold, warmMsPerStep: warm, qmaxKm2: qmax / (C.ANNUAL_RAINFALL_DEFAULT_MM * 1e-3) / 1e6, low: btoa(s) };
    }, { routing, YEARS, DT });
    await fs.mkdir(path.join(ROOT, 'out', 'analysis'), { recursive: true });
    await fs.writeFile(path.join(ROOT, 'out', 'analysis', `lt-lowering-${routing}.f32`), Buffer.from(r.low, 'base64'));
    delete r.low;
    await fs.writeFile(path.join(ROOT, 'out', 'analysis', `lt-${routing}.json`), JSON.stringify(r, null, 2));
    summary[routing] = `${r.years} yr: ${(r.rate * 1e6).toFixed(2)} m/Myr, balance ${r.balance.toExponential(2)}, NaN ${r.nan}, largest drainage ${r.qmaxKm2.toFixed(1)} km2, cold step ${(r.coldMs / 1000).toFixed(1)} s, warm ${r.warmMsPerStep.toFixed(1)} ms/step`;
  }
  return summary;
}
