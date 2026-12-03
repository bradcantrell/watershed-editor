// The opening landscape with no rain does not rest as dry before the ground's water has come up
// (2026-12-02: Doyles River rested 'dry' at 0:01:04 of water time, before the ground's first
// hand-off, so no stream ever started on the opening view). Balanced power, 512 grid, the page's
// own frame loop, for 10 s and then on to an hour of water time. Then again as on a slow or shared GPU, with one water step a frame (2026-12-03: the
// suite's check 79 rested 'receding' at 880 s of water with another program on the GPU).
export const name = 'opening without rain: the ground fills the streams before any rest';

const WATCH_MS = 10000;        // ms of watching; chosen
const MIN_SEEPING = 0.5;       // m^3/s seeping up from the ground at the end; chosen (1.5 at 512 from the steady start)
const SLOW_STEPS = 4;          // water steps a frame for the slow case (0.25 s of water each, a quarter of balanced's 16); chosen
const SLOW_WATER_S = 1500;     // s of water time watched in the slow case: past the 880 s where the suite's run rested; chosen
const SLOW_LIMIT_MS = 90000;   // ms allowed for it; chosen
const LONG_WATER_S = 3600;     // s of water time watched at the page's own steps: the receding rule's span (RECEDING_SPAN_WATER_S in main.js); chosen
const LONG_LIMIT_MS = 90000;   // ms allowed for it; chosen
const MIN_STORED_M3 = 500;     // m^3 on the land at the end; chosen (about 1,400 after 10 s on the development workstation)

export async function run(page) {
  const base = page.url().replace(/\/index\.html.*$/, '');
  await page.goto(`${base}/index.html?power=balanced&grid=512`);
  await page.waitForFunction(() => window.watershedReady || window.watershedError || window.watershedNoGpu, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.watershedError || (window.watershedNoGpu ? 'no WebGPU' : null));
  if (err) throw new Error(`the app did not start: ${err}`);
  if (await page.evaluate(() => window.watershed.water.settings.rainOn)) throw new Error('the opening has rain on; this check is for the dry opening');
  const watch = async (label, ms, waterS = Infinity) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms && (await page.evaluate(() => window.watershed.water.time)) < waterS) {
      await page.waitForTimeout(250);
      const s = await page.evaluate(() => { const w = window.watershed; return w.state.sim.asleep ? { by: w.state.sim.restedBy, t: w.water.time } : null; });
      if (s) throw new Error(`${label}: the page rested ('${s.by}') at ${s.t.toFixed(0)} s of water time, ${((Date.now() - t0) / 1000).toFixed(1)} s after ready`);
    }
    return page.evaluate(() => { const w = window.watershed, r = w.state.readout; return { t: w.water.time, stored: r?.stored, seeping: r?.seeping }; });
  };
  const r = await watch('as opened', WATCH_MS);
  if (!(r.seeping >= MIN_SEEPING)) throw new Error(`only ${r.seeping?.toFixed(2)} m3/s seeping up from the ground after ${WATCH_MS / 1000} s (at least ${MIN_SEEPING})`);
  if (!(r.stored >= MIN_STORED_M3)) throw new Error(`only ${r.stored?.toFixed(0)} m3 on the land after ${WATCH_MS / 1000} s (at least ${MIN_STORED_M3})`);
  const out = { after: `${WATCH_MS / 1000} s: ${r.t.toFixed(0)} s of water, ${r.seeping.toFixed(2)} m3/s seeping up, ${r.stored.toFixed(0)} m3 on the land, not resting` };
  // On to an hour of water time at the page's own steps: the stored water still rises as the streams
  // fill, but its trend lies near the receding threshold, and the rule judged readout by readout
  // rested here at 1,324 and 1,804 s in two runs (2026-12-03; the suite's run under a shared GPU at 880 s).
  const h = await watch('on to an hour of water', LONG_LIMIT_MS, LONG_WATER_S);
  if (h.t < LONG_WATER_S) throw new Error(`only ${h.t.toFixed(0)} s of water in ${LONG_LIMIT_MS / 1000} s (${LONG_WATER_S} wanted): nothing judged`);
  out.hour = `${h.t.toFixed(0)} s of water: ${h.seeping?.toFixed(2)} m3/s seeping up, ${h.stored?.toFixed(0)} m3 on the land (${r.stored.toFixed(0)} at ${r.t.toFixed(0)} s), not resting`;

  // As on a slow or shared GPU: few water steps a frame, so a readout spans only seconds of water
  // time and several readouts fit between two of the ground's hand-offs (SUB_STEP_S). The page
  // opened again; the steps held at SLOW_STEPS (as the governor might cut them).
  await page.goto(`${base}/index.html?power=balanced&grid=512`);
  await page.waitForFunction(() => window.watershedReady || window.watershedError, null, { timeout: 120000 });
  await page.evaluate((n) => { const w = window.watershed; w.state.waterSteps = n; w.state.stepsCap = n; w.__holdSteps = setInterval(() => { w.state.stepsCap = n; }, 100); }, SLOW_STEPS);
  const t1 = Date.now(), s = await watch(`with ${SLOW_STEPS} water steps a frame`, SLOW_LIMIT_MS, SLOW_WATER_S);
  await page.evaluate(() => clearInterval(window.watershed.__holdSteps));
  if (s.t < SLOW_WATER_S) throw new Error(`with ${SLOW_STEPS} water steps a frame, only ${s.t.toFixed(0)} s of water in ${SLOW_LIMIT_MS / 1000} s (${SLOW_WATER_S} wanted): nothing judged`);
  out.slow = `${SLOW_STEPS} steps a frame, ${((Date.now() - t1) / 1000).toFixed(0)} s: ${s.t.toFixed(0)} s of water, ${s.seeping?.toFixed(2)} m3/s seeping up, ${s.stored?.toFixed(0)} m3 on the land, not resting`;
  return out;
}
