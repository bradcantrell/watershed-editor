// Sediment is conserved: what the bed lost is in the water or went out
// through the edges. With the morphological factor M the bed changes M
// times the exchange (Roelvink 2006), so the balance is
//   sum(bed change) + M x (sum(suspended) + sum(out through edges)) = 0.
// Slumping moves soil between cells and must add nothing. Checked at
// M = 1 and at the default M; every term must be measured (non-zero).
export const name = 'sediment is conserved';

const SPEEDUP = 1000;      // faster than nature, so every term of the balance is measurable in a short run; chosen
const TOLERANCE = 1e-3;   // fraction of the sediment moved; chosen (float32 sums over a million cells)

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { TOLERANCE } = P;
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, e = w.erosion, C = w.constants, area = t.cellSize ** 2;
    const out = {};
    for (const M of [1, C.MORPH_FACTOR_DEFAULT]) {
      await t.generate(1);
      W.quiet(water);
      e.reset(); e.setMorphFactor(M); e.setSpeedup(P.SPEEDUP); e.setEnabled(true);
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
      if (rel > TOLERANCE) fail(`M ${M}: sediment balance off by ${(rel * 100).toFixed(3)} % (${(residual * area).toFixed(1)} m3)`);
      let soilLost = 0; for (let k = 0; k < soil.length; k++) soilLost += soil0[k] - soil[k];
      out[`M${M}`] = `bed change ${Math.round(bed * area).toLocaleString('en')} m3 (gross ${Math.round(gross * area).toLocaleString('en')}), suspended ${Math.round(susp * area).toLocaleString('en')} m3, out ${Math.round(gone * area).toLocaleString('en')} m3, residual ${rel.toExponential(2)}; soil lost ${Math.round(soilLost * area).toLocaleString('en')} m3`;
    }
    W.restore(w);
    await t.generate(C.DEFAULT_SEED);
    return out;
  }, { TOLERANCE, SPEEDUP });
}
