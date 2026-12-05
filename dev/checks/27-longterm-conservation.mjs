// Long-term mode conserves sediment. With no uplift and no wash load, over every cell
//   (1 - porosity) x soil change + bedrock change + porosity x rock weathered = - (sediment that left through the open edges) / cell area,
// and creep moves soil without making or losing any. Soil production (decision 117) weathers rock
// into soil in place with no change in the ground's height, so the solid of the new soil's pores,
// porosity x the rock weathered, leaves in solution: its own term (longTerm.readWeathered). On the
// generated hills, 20 steps of 500 years.
export const name = 'long-term mode conserves sediment';

const STEPS = 20, DT = 500;       // chosen
const TOLERANCE = 1e-4;           // fraction of the ground moved; chosen (float32 over a million cells)

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const t = w.terrain, lt = w.longTerm, e = w.erosion, N = t.size, A = t.cellSize ** 2;
    W.quiet(w.water);
    const soil0 = await t.readSoil();
    lt.reset(); lt.setStepYears(P.DT); lt.setUplift(0);
    for (let s = 0; s < P.STEPS; s += 5) { lt.step(5); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
    e.creep(0, { flushAll: true });
    const [z, soil, lg, wd] = await Promise.all([t.readChange(), t.readSoil(), lt.readLedger(), lt.readWeathered()]);
    let bal = 0, gross = 0, out = 0, bad = 0, negSoil = 0, weathered = 0;
    for (let k = 0; k < N * N; k++) {
      if (!Number.isFinite(z[k]) || !Number.isFinite(soil[k])) bad++;
      if (soil[k] < 0) negSoil++;
      const dT = soil[k] - soil0[k], dBr = z[k] - dT;
      bal += (1 - C.LT_PHI) * dT + dBr + C.LT_PHI * wd[k]; gross += Math.abs(z[k]); out += lg[k] / A; weathered += wd[k];
    }
    lt.reset();
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    if (bad) fail(`${bad} cells have no number`);
    if (negSoil) fail(`${negSoil} cells have less than no soil`);
    if (!(gross > 0) || !(out > 0)) fail(`nothing moved (ground ${gross}, out ${out})`);
    if (!(weathered > 0)) fail('no rock weathered into soil: soil production did not run');
    const resid = (bal + out) / gross;
    if (Math.abs(resid) > P.TOLERANCE) fail(`sediment balance off by ${(resid * 100).toFixed(4)} % of the ground moved`);
    return { years: P.STEPS * P.DT, groundMoved_m3: Math.round(gross * A), leftTheMap_m3: Math.round(out * A), weathered_m3: Math.round(weathered * A), residual: +resid.toExponential(2) };
  }, { STEPS, DT, TOLERANCE });
}
