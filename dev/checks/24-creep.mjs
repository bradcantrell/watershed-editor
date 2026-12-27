// Hillslope creep, dz/dt = D laplacian(z), on loose soil.
// 1. It moves soil without making or losing any, and never more soil than a cell has.
// 2. A straight step in deep soil relaxes to the error-function profile
//    z = z0 + H/2 erfc(s / (2 sqrt(D t))), whether the step runs along the grid or diagonally.
// 3. On the rain-cut tilted plane of check 20, creep smooths the small rills between channels,
//    so channels end up further apart. With D from the literature (0.002 m^2/yr) creep moves
//    about a millimetre in the 25 years of rain that run stands for, so the run is repeated with a
//    much larger D to show the effect; both spacings are reported.
export const name = 'soil creeps downhill';

const STEP_M = 10;               // m; height of the test step; chosen
const DIFFUSION_LENGTH_M = 100;  // m; 2 sqrt(D t) for the step test; chosen
const PROFILE_TOLERANCE = 0.02;  // fraction of the step height; chosen
const PLANE = { SLOPE: 0.02, ROUGHNESS_M: 0.05, RAIN_MM_PER_H: 50, MORPH: 200, STEPS: 40000, SEED: 5, CHANNEL_DEPTH_M: 0.3 };   // as check 20
const BOOSTED_D = 20;            // m^2/yr; chosen, 10,000 x the literature value: over 25 years it spreads about 2 sqrt(D t) = 45 m, half the spacing

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail, rng } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, e = w.erosion, N = t.size, dx = t.cellSize, L = t.extent, C = w.constants;
    const D = C.CREEP_DIFFUSIVITY_M2_PER_YR;
    W.quiet(water);

    // 1. Conservation on the generated landscape, 2 m of soil, 100,000 years.
    await t.generate(C.DEFAULT_SEED);
    e.creep(1e5, { flushAll: true });
    const z1 = await t.readChange(), soil1 = await t.readSoil();
    let sum = 0, gross = 0, negSoil = 0, minSoil = Infinity;
    for (const v of z1) { sum += v; gross += Math.abs(v); }
    for (const v of soil1) { if (v < 0) negSoil++; minSoil = Math.min(minSoil, v); }
    if (!(gross > 0)) fail('creep moved nothing in 100,000 years');
    if (Math.abs(sum) / gross > 1e-4) fail(`creep made or lost ground: net ${(sum * dx * dx).toFixed(0)} m3 of ${(gross * dx * dx).toFixed(0)} m3 moved`);
    if (negSoil) fail(`${negSoil} cells have less than no soil`);
    let deepest = 0; for (const v of z1) deepest = Math.min(deepest, v);
    if (deepest < -C.SOIL_DEFAULT_THICKNESS_M - 1e-3) fail(`creep dug ${(-deepest).toFixed(2)} m, deeper than the soil (${C.SOIL_DEFAULT_THICKNESS_M} m)`);

    // 2. Step relaxation, along an axis and along a diagonal.
    const years = (P.DIFFUSION_LENGTH_M / 2) ** 2 / D;
    const erfc = (x) => {   // Abramowitz and Stegun 7.1.26, error below 1.5e-7
      const s = Math.sign(x), a = Math.abs(x), q = 1 / (1 + 0.3275911 * a);
      const y = 1 - (((((1.061405429 * q - 1.453152027) * q) + 1.421413741) * q - 0.284496736) * q + 0.254829592) * q * Math.exp(-a * a);
      return 1 - s * y;
    };
    const stepTest = async (diagonal) => {
      // s: distance across the step (m), positive on the low side.
      const across = (i, j) => diagonal ? (((i + 0.5) + (j + 0.5)) * dx - L) / Math.SQRT2 : (i + 0.5) * dx - L / 2;
      const bed = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const s = across(i, j); bed[j * N + i] = 100 + (Math.abs(s) < 1e-6 ? P.STEP_M / 2 : s < 0 ? P.STEP_M : 0); }   // cells on the line: half
      t.setHeights(bed);
      t.setSoil(new Float32Array(N * N).fill(1000));
      e.reset();
      e.creep(years, { flushAll: true });
      const g = await t.readGround();
      let worst = 0, n = 0;
      // Cells near the middle of the map, within 4 diffusion lengths of the step.
      for (let j = N / 4; j < 3 * N / 4; j++) for (let i = N / 4; i < 3 * N / 4; i++) {
        const s = across(i, j);
        if (Math.abs(s) > 2 * P.DIFFUSION_LENGTH_M) continue;
        const want = 100 + P.STEP_M / 2 * erfc(s / P.DIFFUSION_LENGTH_M);
        worst = Math.max(worst, Math.abs(g[j * N + i] - want)); n++;
      }
      if (n < 1000) fail(`step test found only ${n} cells to compare`);
      return { worst, n };
    };
    const axis = await stepTest(false), diag = await stepTest(true);
    for (const [k, r] of [['along the grid', axis], ['diagonal', diag]]) {
      if (r.worst > P.PROFILE_TOLERANCE * P.STEP_M) fail(`step ${k}: off the erf profile by ${r.worst.toFixed(3)} m (allowed ${(P.PROFILE_TOLERANCE * P.STEP_M).toFixed(2)})`);
    }

    // 3. Channel spacing on the rain-cut plane, without much creep (literature D) and with a lot.
    const Q = P.PLANE;
    const plane = async (creepD) => {
      const r = rng(Q.SEED), bed = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) bed[j * N + i] = 100 + Q.SLOPE * (L - (j + 0.5) * dx) + (r() - 0.5) * 2 * Q.ROUGHNESS_M;
      t.setHeights(bed);
      W.quiet(water);
      e.reset(); e.setMorphFactor(Q.MORPH); e.setCreepDiffusivity(creepD * Q.MORPH / C.LIFE_YEARS_PER_YEAR_OF_RAIN);   // creep over the same years as the cutting, which run at the ground speed
      W.classicErosion(e); e.setEnabled(true);
      water.setRain({ on: true, mmPerH: Q.RAIN_MM_PER_H });
      await W.run(water, Q.STEPS, 500);
      const z = await t.readChange(), yrs = e.years;
      // Channels per row as in check 20: local minima at least CHANNEL_DEPTH_M below both banks.
      const count = (j) => {
        let n = 0;
        for (let i = 10; i < N - 10; i++) {
          const k = j * N + i, c = z[k];
          let isMin = true;
          for (let o = -4; o <= 4 && isMin; o++) if (o && z[k + o] < c) isMin = false;
          if (!isMin) continue;
          let lb = -Infinity, rb = -Infinity;
          for (let q = 1; q <= 10; q++) { lb = Math.max(lb, z[k - q]); rb = Math.max(rb, z[k + q]); }
          if (Math.min(lb, rb) - c >= Q.CHANNEL_DEPTH_M) n++;
        }
        return n;
      };
      const rows = [N - 60, N - 200, N / 2].map(count);
      const n = rows.reduce((a, b) => a + b, 0) / rows.length;
      return { years: yrs, rows, spacing: (N - 20) * dx / n };
    };
    const lit = await plane(D), boosted = await plane(P.BOOSTED_D);
    if (!(lit.years > 0)) fail('the ground clock did not run while it rained');
    if (!(boosted.spacing > lit.spacing * 1.1)) fail(`with strong creep the channels are not further apart: ${boosted.spacing.toFixed(0)} m against ${lit.spacing.toFixed(0)} m`);

    W.restore(w);
    await t.generate(C.DEFAULT_SEED);
    return {
      conservation: `100,000 years on the hills: ${(gross * dx * dx / 1e6).toFixed(2)} million m3 moved, net ${(sum / gross).toExponential(2)}; thinnest soil ${minSoil.toFixed(3)} m`,
      stepYears: Math.round(years),
      stepAlongGrid_worst_m: +axis.worst.toFixed(4), stepDiagonal_worst_m: +diag.worst.toFixed(4),
      planeGroundYears: +lit.years.toFixed(1),
      spacingLiteratureD_m: `${Math.round(lit.spacing)} (channels per row ${lit.rows.join(', ')}; D ${D} m2/yr)`,
      spacingBoostedD_m: `${Math.round(boosted.spacing)} (channels per row ${boosted.rows.join(', ')}; D ${P.BOOSTED_D} m2/yr)`,
    };
  }, { STEP_M, DIFFUSION_LENGTH_M, PROFILE_TOLERANCE, PLANE, BOOSTED_D });
}
