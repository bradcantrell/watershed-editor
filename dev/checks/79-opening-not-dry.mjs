// The opening landscape with no rain does not rest as dry before the ground's water has come up
// (2026-12-02: Doyles River rested 'dry' at 0:01:04 of water time, before the ground's first
// hand-off, so no stream ever started on the opening view). Balanced power, 512 grid, the page's
// own frame loop.
export const name = 'opening without rain: the ground fills the streams before any rest';

const WATCH_MS = 10000;        // ms of watching; chosen
const MIN_SEEPING = 0.5;       // m^3/s seeping up from the ground at the end; chosen (1.5 at 512 from the steady start)
const MIN_STORED_M3 = 500;     // m^3 on the land at the end; chosen (about 1,400 after 10 s on the development workstation)

export async function run(page) {
  const base = page.url().replace(/\/index\.html.*$/, '');
  await page.goto(`${base}/index.html?power=balanced&grid=512`);
  await page.waitForFunction(() => window.watershedReady || window.watershedError || window.watershedNoGpu, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.watershedError || (window.watershedNoGpu ? 'no WebGPU' : null));
  if (err) throw new Error(`the app did not start: ${err}`);
  if (await page.evaluate(() => window.watershed.water.settings.rainOn)) throw new Error('the opening has rain on; this check is for the dry opening');
  const t0 = Date.now();
  let rested = null;
  while (Date.now() - t0 < WATCH_MS) {
    await page.waitForTimeout(250);
    const s = await page.evaluate(() => { const w = window.watershed; return w.state.sim.asleep ? { by: w.state.sim.restedBy, t: w.water.time } : null; });
    if (s) { rested = s; break; }
  }
  if (rested) throw new Error(`the page rested ('${rested.by}') at ${rested.t.toFixed(0)} s of water time, ${((Date.now() - t0) / 1000).toFixed(1)} s after ready`);
  const r = await page.evaluate(() => { const w = window.watershed, r = w.state.readout; return { t: w.water.time, stored: r?.stored, seeping: r?.seeping }; });
  if (!(r.seeping >= MIN_SEEPING)) throw new Error(`only ${r.seeping?.toFixed(2)} m3/s seeping up from the ground after ${WATCH_MS / 1000} s (at least ${MIN_SEEPING})`);
  if (!(r.stored >= MIN_STORED_M3)) throw new Error(`only ${r.stored?.toFixed(0)} m3 on the land after ${WATCH_MS / 1000} s (at least ${MIN_STORED_M3})`);
  return { after: `${WATCH_MS / 1000} s: ${r.t.toFixed(0)} s of water, ${r.seeping.toFixed(2)} m3/s seeping up, ${r.stored.toFixed(0)} m3 on the land, not resting` };
}
