// Plants' wetness follows the water under the ground (decision 82). 1. At a new landscape's steady
// start's formula (before its relaxation, SUB_RELAX_DAYS) the wetness index the deficit implies
// (Subsurface.impliedIndex) is the topographic index that seeded it, wherever the ground is not saturated, and at least ln(T0 / R) where it is. 2. The
// plants feel the deficit: with the ground full everywhere, wetland and streamside woods suit more
// of the land than at the steady start, and with it empty, less.
export const name = "plants' wetness follows the water under the ground";

const INDEX_TOL = 1e-3;      // wetness-index units, float32 round trip of the steady start; chosen
const MIN_CELLS = 1000;      // unsaturated and saturated cells needed for part 1 to mean anything; chosen

export async function run(page) {
  try {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    w.setGroundwater(false);   // the layer's own formula (decision 82): without the groundwater zone under it (decision 127; the plants with the zone are check 101)
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const e = w.ecology, sub = w.subsurface, n = w.terrain.cellCount;
    if (C.SUB_FORM !== 1) fail('the check is written for the power-law form (SUB_FORM 1)');
    const R = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / (365.25 * 86400), cap = Math.log(C.SUB_T0_M2_PER_S / R);
    const mp = C.SUB_POWER_MAX_DEFICIT_M, nn = C.SUB_POWER_N;
    sub.startSteady(e.env, undefined, { relaxDays: 0 });   // the formula alone (the page's start then relaxes it)
    const [, env0] = await e.readSuitability(), d0 = await sub.readDeficit();
    let worst = 0, at = -1, unsat = 0, sat = 0, badSat = 0;
    for (let k = 0; k < n; k++) {
      const twi = env0[4 * k + 3];
      if (d0[k] > 0) {
        unsat++;
        const idx = nn * Math.log(Math.max(1 - d0[k] / mp, 1e-6)) + cap;
        if (d0[k] < mp * 0.999) { const err = Math.abs(idx - twi); if (err > worst) { worst = err; at = k; } }
      } else { sat++; if (twi < cap - P.INDEX_TOL) badSat++; }
    }
    if (unsat < P.MIN_CELLS || sat < P.MIN_CELLS) fail(`too few cells to test: ${unsat} unsaturated, ${sat} saturated`);
    if (worst > P.INDEX_TOL) fail(`the implied index is off the topographic index by ${worst.toExponential(2)} at cell ${at}`);
    if (badSat) fail(`${badSat} saturated cells have a topographic index below ln(T0 / R) = ${cap.toFixed(2)}`);
    // 2. Suitability under three deficits: the steady start, full ground, empty ground.
    const wetSuit = async () => {
      e.start({ bare: true });
      const [s, env] = await e.readSuitability(); let wl = 0, rip = 0;
      for (let k = 0; k < n; k++) { wl += env[4 * k + 2]; rip += s[4 * k + 3]; }
      return { wetland: wl / n, riparian: rip / n };
    };
    const steady = await wetSuit();
    sub.setDeficit(new Float32Array(n).fill(0)); const full = await wetSuit();
    sub.setDeficit(new Float32Array(n).fill(mp)); const empty = await wetSuit();
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    if (!(full.wetland > steady.wetland && full.riparian > steady.riparian)) fail(`full ground did not suit wet communities more: wetland ${steady.wetland.toFixed(3)} -> ${full.wetland.toFixed(3)}, streamside ${steady.riparian.toFixed(3)} -> ${full.riparian.toFixed(3)}`);
    if (!(empty.wetland < steady.wetland && empty.riparian < steady.riparian)) fail(`empty ground did not suit wet communities less: wetland ${steady.wetland.toFixed(3)} -> ${empty.wetland.toFixed(3)}, streamside ${steady.riparian.toFixed(3)} -> ${empty.riparian.toFixed(3)}`);
    const f = (s) => `wetland ${s.wetland.toFixed(3)}, streamside ${s.riparian.toFixed(3)}`;
    return {
      steadyStart: `implied index within ${worst.toExponential(1)} of the topographic index on ${unsat} unsaturated cells; ${sat} saturated (index at least ${cap.toFixed(2)})`,
      meanSuitability: `steady start: ${f(steady)}; ground full: ${f(full)}; ground empty: ${f(empty)}`,
    };
  }, { INDEX_TOL, MIN_CELLS });
  } finally {
    await page.evaluate(async () => { const w = window.watershed; if (w.state.groundwater !== w.constants.GROUNDWATER_ON) { w.setGroundwater(w.constants.GROUNDWATER_ON); await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED }); } });
  }
}
