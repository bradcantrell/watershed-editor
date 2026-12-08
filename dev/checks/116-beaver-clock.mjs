// The beavers' own clock (decision 126, amending 94; Brad 2026-12-08): on the beaver checks' test
// valley fed by a spring, with no rain (so no ground years), a family released through the page and
// the page's frames run with the "beaver years" control at PACE a minute:
// - no rain fell and the ground clock stood still, yet beaver years passed, about PACE a minute of
//   frames (within PACE_TOL);
// - at 0 a minute (the rain's years alone) none pass;
// - a pond forms behind the dams; the family leaves, its dams fall apart and the pond drains to
//   meadow, all within MAX_YEARS; then, nothing left on the land, the clock rests;
// - the control's default reads 15 a minute; the page, beavers and pace put back.
export const name = "the beavers' own clock: years pass with no rain, ponds form and drain to meadow";
const PACE = 60;                 // beaver years a minute of frames; chosen (1 s of frames a year)
const STEPS = 32;                // water steps a frame for the check; chosen (60 frames x 32 = 1,920 water steps a year, about check 75's)
const PACE_TOL = 0.1;            // share; chosen
const PACE_YEARS = 5;            // years over which the pace is measured; chosen (the seed's story ends in under 10)
const FPS = 60;                  // frames a second the page's frame(dt) is told; chosen (the page's own)
const MAX_YEARS = 45;            // the colony stays 20 years at most and its dams last about 5 more; chosen
const RELEASE_X = 150, SPRING_X = 30, SPRING_M3_PER_S = 5, SEED = 11;   // as check 75

export async function run(page) {
  const r = await page.evaluate(async (P) => {
    const W2 = await import('/dev/lib/water-helpers.js'), Bh = await import('/dev/lib/beaver-helpers.js');
    const w = window.watershed, sb = w.sidebar, st = w.state, q = w.renderer.backend.device.queue;
    let b = w.beaver;
    const out = { defaultPace: sb.param('beaverPace') };
    const keep = { pace: st.beaverPace, running: st.waterRunning, steps: st.waterSteps };
    const N = Bh.SIZE;
    const settle = async () => { for (let k = 0; k < 200 && st.beaverBusy; k++) await new Promise((res) => setTimeout(res, 10)); };
    const frames = async (n) => { for (let k = 0; k < n; k++) { w.frame(1 / P.FPS); await q.onSubmittedWorkDone(); await settle(); } };
    try {
      await Bh.load(w);
      b = w.beaver;   // a new landscape of another size makes the models afresh
      W2.quiet(w.water);
      const spring = new Float32Array(N * N); spring[Bh.MID * N + P.SPRING_X] = P.SPRING_M3_PER_S; w.water.setSpringField(spring);
      b.seed(P.SEED);
      st.waterRunning = true; st.waterSteps = P.STEPS;
      sb.choose('beavers', 'on');
      out.said = await w.releaseAt((P.RELEASE_X + 0.5) * Bh.DX, (Bh.MID + 0.5) * Bh.DX);
      const yrs = () => b.years + b.yearAcc + (st.beaverYears ?? 0);
      // At 0 a minute: no beaver years with no rain.
      sb.setParam('beaverPace', 0, true);
      const y0 = yrs(); await frames(P.FPS * 4); out.atZero = yrs() - y0;
      // At PACE a minute: ten years, then on until the pond has drained to meadow.
      sb.setParam('beaverPace', P.PACE, true);
      const perYear = Math.round(60 * P.FPS / P.PACE);
      const y1 = yrs(), g1 = w.erosion.years ?? 0;
      let n = 0, pondMax = 0, pondAt = null, leftAt = null, meadowAt = null, tenAt = null;
      const maxFrames = perYear * (P.MAX_YEARS + 5);   // a stopped clock fails, it does not hang
      while (b.years < P.MAX_YEARS && n < maxFrames) {
        await frames(perYear); n += perYear;
        const s = b.stats;
        if (s.pondCells > pondMax) pondMax = s.pondCells;
        if (pondAt === null && s.pondCells > 0) pondAt = b.years;
        if (tenAt === null && b.years >= P.PACE_YEARS) tenAt = { years: yrs() - y1, frames: n };
        if (leftAt === null && b.colonies[0] && !b.colonies[0].active) leftAt = b.years;   // the family released (its young may have settled elsewhere)
        if (leftAt !== null && meadowAt === null && s.meadowCells > 0) meadowAt = b.years;
        if (meadowAt !== null && tenAt !== null && !w.beaverClockOn()) break;
      }
      // The story told: nothing left on the land, the clock rests (the meadows' ages stand still until rain).
      const yRest = yrs(); await frames(P.FPS * 4); const restYears = yrs() - yRest;
      out.run = { restYears, clockOn: w.beaverClockOn(), why: { said: out.said, active: b.colonies.filter((c) => c.active).length, standing: b.dams.filter((d) => d.standing).length, on: st.beaversOn, pace: st.beaverPace, mode: st.groundMode, running: st.waterRunning, acc: b.yearAcc, due: st.beaverYears, busy: st.beaverBusy }, frames: n, tenAt, pondMax, pondAt, leftAt, meadowAt, years: b.years, ground: (w.erosion.years ?? 0) - g1, rain: w.water.u.rain.value, stats: b.stats, colonies: b.colonies.length };
    } finally {
      sb.setParam('beaverPace', keep.pace, true);
      st.waterRunning = keep.running; st.waterSteps = keep.steps;
      b.resetDams(); w.view.setLodges([]);
      W2.restore(w);
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    return out;
  }, { PACE, PACE_YEARS, STEPS, FPS, MAX_YEARS, RELEASE_X, SPRING_X, SPRING_M3_PER_S, SEED });
  const problems = [], x = r.run;
  if (r.defaultPace !== 15) problems.push(`the beaver years control starts at ${r.defaultPace}, not 15 a minute`);
  if (!/settled|built/i.test(r.said ?? '') && !(x?.colonies > 0)) problems.push(`no family settled: "${r.said}"`);
  if (r.atZero !== 0) problems.push(`${r.atZero} beaver years passed at 0 a minute with no rain`);
  if (!(x.rain === 0 && x.ground === 0)) problems.push(`rain ${x.rain} m/s and ${x.ground} ground years: the check is not dry`);
  if (!x.tenAt) problems.push(`${PACE_YEARS} beaver years never passed (${x.years}; ${JSON.stringify(x.why)})`);
  else { const want = PACE * x.tenAt.frames / FPS / 60; if (!(Math.abs(x.tenAt.years - want) <= PACE_TOL * want)) problems.push(`${x.tenAt.years.toFixed(2)} beaver years in ${x.tenAt.frames} frames, not about ${want.toFixed(2)}`); }
  if (!(x.pondMax > 0)) problems.push('no pond formed behind the dams');
  if (x.leftAt === null) problems.push(`the family had not left after ${x.years} years`);
  else if (x.meadowAt === null) problems.push(`the pond had not drained to meadow by year ${x.years} after ${x.frames} frames (left in year ${x.leftAt}; ${JSON.stringify(x.stats)})`);
  if (x.meadowAt !== null && (x.clockOn || x.restYears !== 0)) problems.push(`with no family, dam or pond left the clock still runs (${x.restYears} years in 4 s)`);
  if (problems.length) throw new Error(problems.join('; '));
  return { clock: `0 years at 0 a minute; ${PACE_YEARS} years at ${x.tenAt.frames} frames (${x.tenAt.years.toFixed(2)} counted); pond in year ${x.pondAt} (${x.pondMax} cells at most), family gone in year ${x.leftAt}, meadow in year ${x.meadowAt}, then the clock rests (${x.restYears} years in 4 s); no rain, ${x.ground} ground years` };
}
