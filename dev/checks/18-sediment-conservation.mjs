// Sediment is conserved: what the bed lost is in the water or went out
// through the edges. With the morphological factor M the bed changes M
// times the exchange (Roelvink 2006), so the balance is
//   sum(bed change) + M x (sum(suspended) + sum(out through edges)) = 0.
// Slumping moves soil between cells and must add nothing. Checked at
// M = 1 and at the default M; every term must be measured (non-zero). In these runs the critical shear
// is 0, so that enough sediment moves to measure: under the shear law of decision 141 the default storm
// picks up so little here at M = 1 that rounding alone is 1 % of it. A third run keeps the normal critical
// shear and holds the error in m^3 instead, to what it was under the law before.
// Measured 2026-12-26: at M = 1 with critical shear 0 the balance is off by 0.085 %, near the 0.1 %
// allowed. That is rounding, not a leak: with 17 times the sediment of the normal run (13,867 m^3
// against 799) the error is 1.6 times as large (11.7 m^3 against 7.4). A leak would grow with the sediment.
export const name = 'sediment is conserved';

const SPEEDUP = 1000;      // faster than nature, so every term of the balance is measurable in a short run; chosen
const MAX_ERROR_M3 = 12.2;  // m^3, normal critical shear, M = 1: the error of the law before on the same run (2026-12-26); that of rounding, in 1.6 million m^3 of ground moved
const TOLERANCE = 1e-3;   // fraction of the sediment moved; chosen (float32 sums over a million cells)

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { TOLERANCE } = P;
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, e = w.erosion, C = w.constants, area = t.cellSize ** 2;
    const out = {};
    for (const [M, tauC] of [[1, 0], [C.MORPH_FACTOR_SLIDER_MAX, 0], [1, C.CRITICAL_SHEAR_PA]]) {
      await t.generate(1);
      W.quiet(water);
      e.reset(); e.setMorphFactor(M); e.setSpeedup(P.SPEEDUP); e.setCapacityLaw({ tauC }); e.setEnabled(true);
      water.setRain({ on: true, mmPerH: 50 });
      water.setInfiltration(6.8);
      const soil0 = await t.readSoil();
      await W.run(water, 8000);
      e.creep(0, { flushAll: true });   // creep collected but not yet moved into the ground (CREEP_FLUSH_M) belongs in the balance
      const [z, s, lg, soil] = await Promise.all([t.readChange(), e.readSuspended(), e.readLedger(), t.readSoil()]);
      let bed = 0, gross = 0, susp = 0, gone = 0, neg = 0, bad = 0;
      for (let k = 0; k < z.length; k++) {
        if (!Number.isFinite(z[k]) || !Number.isFinite(s[k])) bad++;
        bed += z[k]; gross += Math.abs(z[k]); susp += s[k]; gone += lg[k];
        if (soil[k] < 0) neg++;
      }
      if (bad) fail(`M ${M}: ${bad} cells have no number`);
      if (neg) fail(`M ${M}: ${neg} cells have negative soil`);
      if (!(bed < 0) || !(susp > 0) || !(gone > 0)) fail(`M ${M}: a term is not measured (bed ${bed}, suspended ${susp}, out ${gone})`);
      const residual = bed + M * (susp + gone);
      const rel = Math.abs(residual) / (M * (susp + gone));
      if (tauC > 0 && Math.abs(residual * area) > P.MAX_ERROR_M3) fail(`normal critical shear: sediment balance off by ${(residual * area).toFixed(1)} m3 (allowed ${P.MAX_ERROR_M3})`);
      if (tauC === 0 && rel > TOLERANCE) fail(`M ${M}: sediment balance off by ${(rel * 100).toFixed(3)} % (${(residual * area).toFixed(1)} m3)`);
      let soilLost = 0; for (let k = 0; k < soil.length; k++) soilLost += soil0[k] - soil[k];
      out[`M${M}${tauC ? ', normal critical shear' : ', critical shear 0'}`] = `bed change ${Math.round(bed * area).toLocaleString('en')} m3 (gross ${Math.round(gross * area).toLocaleString('en')}), suspended ${Math.round(susp * area).toLocaleString('en')} m3, out ${Math.round(gone * area).toLocaleString('en')} m3, residual ${rel.toExponential(2)} (${(residual * area).toFixed(2)} m3); soil lost ${Math.round(soilLost * area).toLocaleString('en')} m3`;
    }
    W.restore(w);
    await t.generate(C.DEFAULT_SEED);
    return out;
  }, { TOLERANCE, SPEEDUP, MAX_ERROR_M3 });
}
