// The long-term mode keeps its soil and its plants (decision 117: soil production, model/longterm.js).
// On grown hills seed 2 at 1024, YEARS of the long-term mode as the page runs it (each step of
// LT_DT_YEARS: the long-term step, the wetness index, the plants' growth over the same years):
// 1. the mean soil stays within SOIL_TOL of the production steady state, SOIL_STEADY_THICKNESS_M
//    (about 1.02 m, h* ln(P0 / E));
// 2. the mean tree cover stays above MIN_TREES.
// Without production (before decision 117) the soil fell to 0.007 m and the tree cover to 0.009 by
// 120,000 years, and the hills showed bare earth (the T2 still at 74082dd).
export const name = 'the long-term mode keeps its soil and plants over 120,000 years';

const YEARS = 120000;     // yr; the video's long run; chosen
const SOIL_TOL = 0.3;     // relative to the steady thickness; the hub's 30 %
const MIN_TREES = 0.8;    // mean tree cover; the hub's
const SAMPLES = [30000, 60000, 90000, 120000];   // yr reported; chosen

export async function run(page) {
  const r = await page.evaluate(async ({ YEARS, SAMPLES }) => {
    const w = window.watershed, C = w.constants, keep = w.state.gridCap, q = w.renderer.backend.device.queue;
    w.state.gridCap = 1024;
    try {
      await w.newLandscape({ kind: 'grown', seed: 2, size: 1024 });
      w.setGroundMode('longterm');
      const n = w.terrain.cellCount, rows = [];
      const sample = async (yr) => {
        const [{ a }, soil] = await Promise.all([w.ecology.readCover(), w.terrain.readSoil()]);
        let tree = 0, s = 0;
        for (let k = 0; k < n; k++) { tree += a[4 * k] + a[4 * k + 1] + a[4 * k + 3]; s += soil[k]; }
        rows.push({ yr, soil: s / n, tree: tree / n });
      };
      await sample(0);
      let yr = 0;
      for (const target of SAMPLES) {
        while (yr < Math.min(target, YEARS)) {
          for (let k = 0; k < 50 && yr < target; k++) { w.longTerm.step(1); w.renderer.compute(w.ecology.k.twi); w.ecology.grow(C.LT_DT_YEARS, C.ECO_LT_STEP_YR); yr += C.LT_DT_YEARS; }
          await q.onSubmittedWorkDone();
        }
        await sample(yr);
      }
      return { rows, steady: C.SOIL_STEADY_THICKNESS_M };
    } finally {
      w.setGroundMode('storm'); w.state.gridCap = keep;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
  }, { YEARS, SAMPLES });
  const last = r.rows[r.rows.length - 1];
  if (last.yr !== YEARS) throw new Error(`the run reached ${last.yr} years, not ${YEARS}`);
  const table = r.rows.map((x) => `${x.yr / 1000} kyr: soil ${x.soil.toFixed(3)} m, trees ${x.tree.toFixed(3)}`).join('; ');
  for (const x of r.rows) {
    if (Math.abs(x.soil - r.steady) / r.steady > SOIL_TOL) throw new Error(`at ${x.yr} years the mean soil is ${x.soil.toFixed(3)} m, over ${SOIL_TOL * 100} % from the steady ${r.steady.toFixed(2)} m (${table})`);
    if (!(x.tree > MIN_TREES)) throw new Error(`at ${x.yr} years the mean tree cover is ${x.tree.toFixed(3)}, under ${MIN_TREES} (${table})`);
  }
  return { steady_m: +r.steady.toFixed(3), byYears: table };
}
