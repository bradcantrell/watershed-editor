// Long-term mode with plants holding the soil (decision 51): K_sed times a cover multiplier
// (ECO_LT_KSED_MULT; forest 1, meadow 3, bare 10). On Doyles River started from NLCD (pasture on
// the valley floors), 10,000 years with the plants acting and without: sediment is still conserved,
// the run stays stable (no cell out of step with its neighbours: the knickpoint Courant number is
// set by the largest K, see LongTerm.stableStepYears), and the pasture loses more ground relative to
// the forest when the plants act. Reported: that ratio with and without.
export const name = 'plants: long-term mode with cover-dependent soil erodibility';

const STEPS = 20, DT = 500;
const TOLERANCE = 1e-4;   // as check 27
const SPIKE_M = 5;        // m a cell may stand out from the mean of its four neighbours beyond the plants-off run's largest; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants;
    const once = async (act) => {
      await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
      const t = w.terrain, lt = w.longTerm, e = w.erosion, N = t.size, A = t.cellSize ** 2;
      W.quiet(w.water);
      w.ecology.setFeedbacks(act);
      const soil0 = await t.readSoil();
      lt.reset(); lt.setStepYears(P.DT); lt.setUplift(0);
      for (let s = 0; s < P.STEPS; s += 5) { lt.step(5); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
      e.creep(0, { flushAll: true });
      const [z, soil, lg, wd] = await Promise.all([t.readChange(), t.readSoil(), lt.readLedger(), lt.readWeathered()]);   // wd: rock weathered into soil, its solid in pores leaving in solution (decision 117, as check 27)
      let bal = 0, gross = 0, out = 0, bad = 0, negSoil = 0, spike = 0;
      for (let k = 0; k < N * N; k++) {
        if (!Number.isFinite(z[k]) || !Number.isFinite(soil[k])) bad++;
        if (soil[k] < 0) negSoil++;
        const dT = soil[k] - soil0[k], dBr = z[k] - dT;
        bal += (1 - C.LT_PHI) * dT + dBr + C.LT_PHI * wd[k]; gross += Math.abs(z[k]); out += lg[k] / A;
        const x = k % N, y = (k - x) / N;
        if (x > 0 && y > 0 && x < N - 1 && y < N - 1) spike = Math.max(spike, Math.abs(z[k] - (z[k - 1] + z[k + 1] + z[k - N] + z[k + N]) / 4));
      }
      const lc = w.state.landcover;
      let pz = 0, pn = 0, fz = 0, fn = 0;
      for (let k = 0; k < N * N; k++) { if (lc[k] === 81) { pz += z[k]; pn++; } else if (lc[k] === 41) { fz += z[k]; fn++; } }
      lt.reset();
      return { bad, negSoil, gross, out, resid: (bal + out) / gross, spike, pastureOverForest: (pz / pn) / (fz / fn), pasture: pz / pn, forest: fz / fn, A };
    };
    const on = await once(true), off = await once(false);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    for (const [k, r] of [['plants acting', on], ['plants off', off]]) {
      if (r.bad) fail(`${k}: ${r.bad} cells have no number`);
      if (r.negSoil) fail(`${k}: ${r.negSoil} cells have less than no soil`);
      if (!(r.gross > 0) || !(r.out > 0)) fail(`${k}: nothing moved`);
      if (Math.abs(r.resid) > P.TOLERANCE) fail(`${k}: sediment balance off by ${(r.resid * 100).toFixed(4)} % of the ground moved`);
    }
    if (on.spike > off.spike + P.SPIKE_M) fail(`with plants acting a cell stands ${on.spike.toFixed(1)} m out from its neighbours (plants off: ${off.spike.toFixed(1)} m): unstable`);
    if (!(on.pastureOverForest > off.pastureOverForest)) fail(`pasture should lose more ground relative to forest when plants act: ${on.pastureOverForest.toFixed(2)} vs ${off.pastureOverForest.toFixed(2)}`);
    const cm = (v) => `${(v * 100).toFixed(1)} cm`;
    return {
      years: P.STEPS * P.DT,
      residual: `plants acting ${on.resid.toExponential(2)}, off ${off.resid.toExponential(2)}`,
      meanChange: `pasture ${cm(on.pasture)} (off ${cm(off.pasture)}), deciduous forest ${cm(on.forest)} (off ${cm(off.forest)})`,
      pastureOverForest: `${on.pastureOverForest.toFixed(2)} with plants acting, ${off.pastureOverForest.toFixed(2)} without`,
      largestStandOut: `${on.spike.toFixed(2)} m acting, ${off.spike.toFixed(2)} m off`,
      leftTheMap_m3: `${Math.round(on.out * on.A).toLocaleString('en')} acting, ${Math.round(off.out * off.A).toLocaleString('en')} off`,
    };
  }, { STEPS, DT, TOLERANCE, SPIKE_M });
}
