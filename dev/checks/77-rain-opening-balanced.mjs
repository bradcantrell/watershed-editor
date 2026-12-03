// Rain from the opening state, as a laptop with built-in graphics opens the app (balanced power,
// 512 grid, Doyles River), with the page's own frame loop running (not driven by the check):
// pressing "rain on" makes the water clock run, the page does not rest, and the water on the land
// grows by a share of the rain that fell. Check 56 covers the phone's step boost, not the water.
// Added after a report of the rain not working in the browser (2026-12-02; not reproduced here).
export const name = 'rain from the opening state on balanced 512: water appears';

const WATCH_MS = 10000;          // ms of watching after rain on; chosen (the first-rain boost lasts 10 s)
const MIN_WATER_S = 600;         // s of water time in those 10 s; chosen (vlio's NVIDIA reaches about 4,500; a 30 frames/s page at the usual 16 steps without the boost reaches 1,900)
const MIN_KEPT_SHARE = 0.05;     // share of the rain fallen that must be on the land at the end; chosen (vlio keeps about 0.2; infiltration and outflow take the rest)

export async function run(page) {
  const base = page.url().replace(/\/index\.html.*$/, '');
  await page.goto(`${base}/index.html?power=balanced&grid=512`);
  await page.waitForFunction(() => window.watershedReady || window.watershedError || window.watershedNoGpu, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.watershedError || (window.watershedNoGpu ? 'no WebGPU' : null));
  if (err) throw new Error(`the app did not start: ${err}`);
  const state = () => page.evaluate(async () => {
    const w = window.watershed, d = await w.water.readDepth();
    let s = 0; for (const v of d) s += v;
    return { power: w.state.power, grid: w.terrain.size, scene: w.state.landscape?.kind, time: w.water.time, asleep: w.state.sim.asleep, volume: s * w.terrain.cellSize ** 2, area: d.length * w.terrain.cellSize ** 2, mmPerH: w.water.settings.rainMmPerH };
  });
  await page.waitForTimeout(2000);
  const before = await state();
  if (before.power !== 'balanced' || before.grid !== 512) throw new Error(`opened on ${before.power} at ${before.grid}, not balanced at 512`);
  await page.click('[data-group="rain"] [data-value="on"]');
  let restedRaining = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < WATCH_MS) {
    await page.waitForTimeout(1000);
    if (await page.evaluate(() => window.watershed.state.sim.asleep)) restedRaining++;
  }
  const after = await state();
  await page.evaluate(() => window.watershed.setRain(false));
  const waterS = after.time - before.time;
  const fallen = after.mmPerH / 1000 / 3600 * waterS * after.area, kept = (after.volume - before.volume) / Math.max(fallen, 1);
  if (restedRaining) throw new Error(`the page rested in ${restedRaining} of ${WATCH_MS / 1000} seconds of rain`);
  if (!(waterS >= MIN_WATER_S)) throw new Error(`only ${waterS.toFixed(0)} s of water time in ${WATCH_MS / 1000} s of rain (at least ${MIN_WATER_S})`);
  if (!(kept >= MIN_KEPT_SHARE)) throw new Error(`the water on the land grew by ${(after.volume - before.volume).toFixed(0)} m3, ${(100 * kept).toFixed(1)}% of the ${fallen.toFixed(0)} m3 of rain that fell (at least ${100 * MIN_KEPT_SHARE}%)`);
  return {
    clock: `${waterS.toFixed(0)} s of water in ${WATCH_MS / 1000} s, never resting`,
    water: `${before.volume.toFixed(0)} to ${after.volume.toFixed(0)} m3 on the land, ${(100 * kept).toFixed(0)}% of the ${(fallen / 1e3).toFixed(0)} thousand m3 of rain at ${after.mmPerH} mm/h`,
  };
}
