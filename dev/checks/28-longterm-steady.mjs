// Long-term mode reaches a steady state where erosion balances uplift, with the slope-area law of
// stream power: S = (U / K)^(1/n) Q^(-m/n), so along channels log S falls with log A at the
// concavity m/n (0.5 here; e.g. Whipple and Tucker 1999, J. Geophys. Res. 104). Bare rock on a
// small grid (256 x 256 at 10 m), all edges open, no creep; erodibility raised and uplift fast so
// the steady state comes within the run (both chosen).
export const name = 'long-term mode: steady state and slope-area concavity';

const SIZE = 256;
const UPLIFT = 1e-3;          // m/yr; chosen
const K_BR = 1e-4;            // chosen (Courant number dt K Q^m / dx about 0.7 at the largest Q)
const DT = 18;                // yr; chosen, inside the Courant limit (model/longterm.js stableStepYears), so no sub-steps
const STEPS = 22000;          // 396,000 yr; chosen
const STEADY_TOLERANCE = 0.05;    // mean lowering within 5 % of uplift; chosen
const CONCAVITY_TOLERANCE = 0.1;  // chosen
const MIN_AREA_M2 = 2e4;      // channels: draining at least this (200 cells); chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'flat', size: P.SIZE });
    const t = w.terrain, lt = w.longTerm, e = w.erosion, N = t.size, dx = t.cellSize;
    W.quiet(w.water);
    // A low random surface so the drainage can organise itself (deterministic).
    const { rng } = await import('/dev/lib/helpers.js');
    const r = rng(3), h = new Float32Array(N * N);
    for (let k = 0; k < N * N; k++) h[k] = 100 + r() * 0.5;
    t.setHeights(h);
    t.setSoil(new Float32Array(N * N));
    e.setCreepDiffusivity(0);
    lt.reset(); lt.setStepYears(P.DT); lt.setUplift(P.UPLIFT); lt.setErodibility({ kBr: P.K_BR, kSed: P.K_BR });   // bare rock: the soil's erodibility does not matter here
    const chunk = 500;   // steps per batch (a very long batch can make the GPU driver reset)
    let prev = null, rate = 0;
    for (let s = 0; s < P.STEPS; s += chunk) {
      lt.step(chunk);
      await w.renderer.backend.device.queue.onSubmittedWorkDone();
      if (s + 2 * chunk >= P.STEPS) {
        const z = await t.readChange();
        let m = 0; for (let k = 0; k < z.length; k++) m += z[k]; m /= z.length;
        if (prev !== null) rate = (m - prev) / (chunk * P.DT);   // net rise per year over the last chunk
        prev = m;
      }
    }
    const [q, sl] = await Promise.all([lt.readDischarge(), lt._read(lt.slope)]);
    // Fit log S = a - theta log A on interior channel cells.
    const xs = [], ys = [];
    for (let j = 2; j < N - 2; j++) for (let i = 2; i < N - 2; i++) {
      const k = j * N + i, A = q[k] / (C.ANNUAL_RAINFALL_DEFAULT_MM * 1e-3);
      if (A >= P.MIN_AREA_M2 && sl[k] > 0) { xs.push(Math.log(A)); ys.push(Math.log(sl[k])); }
    }
    const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    let sxy = 0, sxx = 0, syy = 0; for (let k = 0; k < n; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; syy += (ys[k] - my) ** 2; }
    const theta = -sxy / sxx, r2 = sxy * sxy / (sxx * syy);
    lt.reset(); W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    if (n < 200) fail(`only ${n} channel cells to fit`);
    // At steady state the mean surface no longer rises: erosion balances uplift.
    if (Math.abs(rate) > P.STEADY_TOLERANCE * P.UPLIFT) fail(`not steady: the mean surface still rises ${(rate / P.UPLIFT * 100).toFixed(1)} % of uplift`);
    const want = C.LT_M / C.LT_N;
    if (Math.abs(theta - want) > P.CONCAVITY_TOLERANCE) fail(`concavity ${theta.toFixed(3)}, stream power gives ${want}`);
    return { years: P.STEPS * P.DT, netRiseOverUplift: +(rate / P.UPLIFT).toFixed(4), concavity: +theta.toFixed(3), expected: want, r2: +r2.toFixed(3), channelCells: n };
  }, { SIZE, UPLIFT, K_BR, DT, STEPS, STEADY_TOLERANCE, CONCAVITY_TOLERANCE, MIN_AREA_M2 });
}
