// Rain from the opening state, as a laptop with built-in graphics opens the app (balanced power,
// 512 grid, Doyles River), with the page's own frame loop running (not driven by the check).
// Added after Brad's report (2026-12-02): "it says rain is running but nothing happens, if i
// press running again it keeps going".
// 1. Rain on 2 s after the page is ready: the water clock runs, the page does not rest, and the
//    water on the land grows by a share of the rain that fell.
// 2. Rain on 0.5 s and 1 s after ready, while the page settles: the clock runs.
// 3. Rain on while the page rests: the clock runs.
// 4. Rain on by a click after the window has been in the background (the 60 s rule), when the
//    window's focus event did not come: the clock runs.
// 5. A GPU that cannot keep up with the first rain's extra steps: here the water steps are raised
//    until a boosted frame takes about a second. Within a few seconds the step governor cuts them,
//    and the page draws at a usable rate again. (Frames over 0.25 s used to be left out of the
//    governor's frame time, so the page sat at about 1 frame a second for the 10 s of the boost.)
export const name = 'rain from the opening state on balanced 512: water appears';

const WATCH_MS = 10000;          // ms of watching after rain on in 1; chosen (the first-rain boost lasts 10 s)
const MIN_WATER_S = 600;         // s of water time in those 10 s; chosen (the development workstation's graphics card reaches about 4,500; 30 frames/s at the usual 16 steps without the boost reach 1,900)
const MIN_KEPT_SHARE = 0.05;     // share of the rain fallen that must be on the land at the end; chosen (it keeps about 0.12 there; infiltration and outflow take the rest)
const SHORT_MS = 4000;           // ms of watching in 2-4; chosen
const MIN_SHORT_WATER_S = 200;   // s of water time in those 4 s; chosen (about 1,800 on the development workstation)
const SLOW_FRAME_TARGET_MS = 1000;   // ms a boosted frame is made to take in 5; chosen
const RECOVER_MS = 6000;         // ms after rain on by which the page must draw again at MIN_RECOVERED_FPS; chosen
const MIN_RECOVERED_FPS = 10;    // frames/s over the last second of RECOVER_MS; chosen (the governor holds 30; 1 is the frozen page)

export async function run(page) {
  const base = page.url().replace(/\/index\.html.*$/, '');
  const open = async () => {
    await page.goto(`${base}/index.html?power=balanced&grid=512`);
    await page.waitForFunction(() => window.watershedReady || window.watershedError || window.watershedNoGpu, null, { timeout: 120000 });
    const err = await page.evaluate(() => window.watershedError || (window.watershedNoGpu ? 'no WebGPU' : null));
    if (err) throw new Error(`the app did not start: ${err}`);
  };
  const state = () => page.evaluate(async () => {
    const w = window.watershed, d = await w.water.readDepth();
    let s = 0; for (const v of d) s += v;
    return { power: w.state.power, grid: w.terrain.size, time: w.water.time, asleep: w.state.sim.asleep, volume: s * w.terrain.cellSize ** 2, area: d.length * w.terrain.cellSize ** 2, mmPerH: w.water.settings.rainMmPerH };
  });
  const clock = () => page.evaluate(() => window.watershed.water.time);
  const rainButton = () => page.click('[data-group="rain"] [data-value="on"]');
  const out = {};

  // 1.
  await open();
  await page.waitForTimeout(2000);
  const before = await state();
  if (before.power !== 'balanced' || before.grid !== 512) throw new Error(`opened on ${before.power} at ${before.grid}, not balanced at 512`);
  await rainButton();
  let restedRaining = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < WATCH_MS) {
    await page.waitForTimeout(1000);
    if (await page.evaluate(() => window.watershed.state.sim.asleep)) restedRaining++;
  }
  const after = await state();
  const waterS = after.time - before.time;
  const fallen = after.mmPerH / 1000 / 3600 * waterS * after.area, kept = (after.volume - before.volume) / Math.max(fallen, 1);
  if (restedRaining) throw new Error(`the page rested in ${restedRaining} of ${WATCH_MS / 1000} seconds of rain`);
  if (!(waterS >= MIN_WATER_S)) throw new Error(`only ${waterS.toFixed(0)} s of water time in ${WATCH_MS / 1000} s of rain (at least ${MIN_WATER_S})`);
  if (!(kept >= MIN_KEPT_SHARE)) throw new Error(`the water on the land grew by ${(after.volume - before.volume).toFixed(0)} m3, ${(100 * kept).toFixed(1)}% of the ${fallen.toFixed(0)} m3 of rain that fell (at least ${100 * MIN_KEPT_SHARE}%)`);
  out.opening = `${waterS.toFixed(0)} s of water in ${WATCH_MS / 1000} s, never resting; ${before.volume.toFixed(0)} to ${after.volume.toFixed(0)} m3 on the land, ${(100 * kept).toFixed(0)}% of the ${(fallen / 1e3).toFixed(0)} thousand m3 of rain at ${after.mmPerH} mm/h`;

  // 2-4: rain on in other states; the clock must run.
  const runs = async (label, setUp) => {
    await open();
    await setUp();
    const c0 = await clock();
    await rainButton();
    await page.waitForTimeout(SHORT_MS);
    const ran = (await clock()) - c0;
    if (!(ran >= MIN_SHORT_WATER_S)) throw new Error(`rain on ${label}: only ${ran.toFixed(0)} s of water time in ${SHORT_MS / 1000} s (at least ${MIN_SHORT_WATER_S})`);
    return `${ran.toFixed(0)} s of water in ${SHORT_MS / 1000} s`;
  };
  out.early = [];
  for (const ms of [500, 1000]) out.early.push(`at ${ms / 1000} s: ${await runs(`${ms / 1000} s after ready`, () => page.waitForTimeout(ms))}`);
  out.resting = await runs('while resting', async () => {
    await page.evaluate(() => { const w = window.watershed; w.state.sim.asleep = true; });
    await page.waitForFunction(() => window.watershed.activity.resting, null, { timeout: 5000 });
  });
  out.background = await runs('after the window was in the background', async () => {
    await page.waitForTimeout(1000);
    // As the 60 s rule leaves it, with no focus event to come: the click alone must bring it back.
    await page.evaluate(() => { const w = window.watershed; w.state.sim.asleep = true; w.activity.background = true; });
    await page.waitForFunction(() => window.watershed.activity.resting, null, { timeout: 5000 });
  });

  // 5. A GPU that cannot keep up.
  await open();
  await page.waitForTimeout(3000);   // past the governor's warm-up
  const slow = await page.evaluate(async ({ target, recover }) => {
    const w = window.watershed, q = w.renderer.backend.device.queue, C = w.constants;
    w.pause(); await q.onSubmittedWorkDone();
    const n = 64, t = performance.now(); w.water.step(n); await q.onSubmittedWorkDone();
    const perStep = (performance.now() - t) / n;
    w.resume();
    const steps = Math.ceil(target / perStep / 4);   // 4: the first rain's boost (FIRST_RAIN_BOOST in main.js)
    w.state.waterSteps = steps;
    w.setRain(true);
    const t0 = performance.now();
    await new Promise((r) => setTimeout(r, recover - 1000));
    const k0 = w.activity.ticks;
    await new Promise((r) => setTimeout(r, 1000));
    const fps = w.activity.ticks - k0, now = w.stepsNow();
    w.setRain(false); w.state.waterSteps = C.WATER_STEPS_PER_FRAME;
    return { perStep, steps, fps, now, ms: performance.now() - t0 };
  }, { target: SLOW_FRAME_TARGET_MS, recover: RECOVER_MS });
  if (!(slow.fps >= MIN_RECOVERED_FPS)) throw new Error(`with ${slow.steps} water steps a frame (${(slow.steps * 4 * slow.perStep).toFixed(0)} ms a boosted frame), the page drew ${slow.fps} frames in the last second of ${RECOVER_MS / 1000} s (steps now ${slow.now})`);
  out.slowGpu = `${slow.steps} steps a frame asked (boosted frames about ${(slow.steps * 4 * slow.perStep).toFixed(0)} ms); after ${RECOVER_MS / 1000} s: ${slow.fps} frames/s at ${slow.now} steps`;
  return out;
}
