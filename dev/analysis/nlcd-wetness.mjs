// Plants' wetness from the water under the ground, scored against NLCD 2021 (decision 82; redoes
// decision 59's calibration). From bare ground, after YEARS of growth, each cell's dominant group
// against NLCD's natural classes, as check 44 groups them; with decision 59's scores: agreement,
// the woody hit rate (NLCD woody cells the model has woody), the cove share (natural cells with
// cove hardwoods dominant) and Cohen's kappa. Optionally the water under the ground first relaxes
// from its steady start (from the topographic index, D8) to its own steady state (its eight-way
// routing and caps) for relaxYears under the steady start's recharge. Not a check. Plan from
// WET_RUN, JSON: { scene: 'doyles' | 'moormans', label, relaxYears }, e.g.
//   WET_RUN='{"scene":"doyles","label":"d"}' node dev/harness.mjs "nlcd wetness" --dir=dev/analysis --gpu=nvidia --logon-guard=external
// Writes out/nlcd-runs/<scene>-<label>.json (git-ignored).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'nlcd wetness';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const YEARS = 100;              // years of growth from bare ground, as decision 59
const RELAX_CHUNK_YR = 0.25;    // years between convergence checks while relaxing; chosen

export async function run(page) {
  const plan = { label: 'run', relaxYears: 0, ...JSON.parse(process.env.WET_RUN || '{}') };
  if (!plan.scene) throw new Error('WET_RUN needs a scene');
  const r = await page.evaluate(async (P) => {
    const w = window.watershed, C = w.constants, dev = w.renderer.backend.device;
    await w.newLandscape({ kind: 'scene', scene: `/scenes/rivanna-${P.scene}/scene.json`, plants: 'bare' });
    const lc = w.state.landcover, e = w.ecology, sub = w.subsurface, n = lc.length;
    if (!lc) throw new Error('no land cover');
    const relax = [];
    if (P.relaxYears > 0) {
      const R = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / (365.25 * 86400), Y = 365.25 * 86400;
      sub.setRecharge(R); sub.setLeak(0);
      let prev = await sub.readDeficit();
      for (let y = 0; y < P.relaxYears; y += P.RELAX_CHUNK_YR) {
        sub.step(P.RELAX_CHUNK_YR * Y); await dev.queue.onSubmittedWorkDone();
        const d = await sub.readDeficit(); let ch = 0, mean = 0;
        for (let k = 0; k < n; k++) { ch = Math.max(ch, Math.abs(d[k] - prev[k])); mean += d[k]; }
        relax.push({ years: y + P.RELAX_CHUNK_YR, maxChangeMm: +(ch * 1000).toFixed(3), meanDeficitMm: +(mean / n * 1000).toFixed(2) });
        prev = d;
      }
      sub.setRecharge(0); sub.setLeak();
    }
    const d = await sub.readDeficit(); let sat = 0; for (let k = 0; k < n; k++) if (d[k] <= 0) sat++;
    e.grow(P.YEARS, C.ECO_LT_STEP_YR);
    const { a, w: wl } = await e.readCover();
    const landUse = new Set([21, 22, 23, 24, 81, 82]);
    const nlcdGroup = (c) => ([41, 42, 43, 52, 90].includes(c) ? 0 : [21, 71, 81, 82].includes(c) ? 1 : c === 95 ? 2 : 3);
    const pred = (i) => { const g = [a[4 * i] + a[4 * i + 1] + a[4 * i + 3], a[4 * i + 2], wl[i]]; g.push(1 - g[0] - g[1] - g[2]); return g.indexOf(Math.max(...g)); };
    const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let total = 0, cove = 0;
    for (let i = 0; i < n; i++) if (!landUse.has(lc[i])) {
      M[nlcdGroup(lc[i])][pred(i)]++; total++;
      const c = [a[4 * i], a[4 * i + 1], a[4 * i + 2], a[4 * i + 3], wl[i]];
      if (c[0] > 0 && c[0] === Math.max(...c)) cove++;
    }
    let agree = 0, pe = 0;
    for (let k = 0; k < 4; k++) { agree += M[k][k]; let row = 0, col = 0; for (let j = 0; j < 4; j++) { row += M[k][j]; col += M[j][k]; } pe += (row / total) * (col / total); }
    const po = agree / total, woodyRow = M[0].reduce((p, q) => p + q, 0);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { agreement: po, woodyHit: M[0][0] / woodyRow, coveShare: cove / total, kappa: (po - pe) / (1 - pe || 1), natural: total, M, saturatedShare: sat / n, relax };
  }, { ...plan, YEARS, RELAX_CHUNK_YR });
  const pct = (v) => +(v * 100).toFixed(1);
  const result = { plan, agreementPct: pct(r.agreement), woodyHitPct: pct(r.woodyHit), coveSharePct: pct(r.coveShare), kappa: +r.kappa.toFixed(3), saturatedPct: pct(r.saturatedShare), relaxLast: r.relax.at(-1), confusion: r.M };
  const out = path.join(ROOT, 'out', 'nlcd-runs'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${plan.scene}-${plan.label}.json`), JSON.stringify({ ...result, relax: r.relax }, null, 1));
  return result;
}
