// A readback from the GPU that never comes back is given up, counted, and the page recovers
// (2026-12-03: one hung in a full run of the checks; the page then never rested and its numbers
// stood still). Here the water's readout and the speed test's depth read are each made to hang
// once (promises that never resolve); within READBACK_TIMEOUT_MS and a little more, both are
// counted in watershed.readbackTimeouts, the readout is fresh again, and the page rests. The
// page runs its own loop, with the ground stilled (a deep deficit) so it settles as 'dry' or
// 'still'. Once the hung readbacks are counted the water is drained, so the page can settle 'dry':
// since the channel inside the cell (decision 113) a storm's water drains through the channels for
// hours, at more than the 'still' speed, where before it lay as films that crawled.
export const name = 'a readback that never comes back is skipped and the page recovers';

const TIMEOUT_MS = 8000;     // READBACK_TIMEOUT_MS in main.js
const MARGIN_MS = 6000;      // ms after it for the page to recover; chosen

export async function run(page) {
  await page.evaluate(() => {
    const w = window.watershed;
    w.subsurface.reset(1);   // stilled: nothing seeps up
    w.setRestWhenSettled(true);   // resting is off by default at full power (decision 99)
    w.setRain(true);         // some water to settle
    const water = w.water, readout = water.readout.bind(water), readDepth = water.readDepth.bind(water);
    let hungReadout = false, hungDepth = false;
    water.readout = () => { if (!hungReadout) { hungReadout = true; return new Promise(() => {}); } return readout(); };
    water.readDepth = () => { if (!hungDepth) { hungDepth = true; return new Promise(() => {}); } return readDepth(); };
    window.__restoreReads = () => { delete water.readout; delete water.readDepth; };
    w.resume();
  });
  try {
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.watershed.setRain(false));
    // The readout hangs first; once it is given up the next readouts settle the water, and the speed
    // test (if the page gets that far) hangs once too.
    const t0 = Date.now();
    let s, drained = false;
    while (Date.now() - t0 < 2 * TIMEOUT_MS + 3 * MARGIN_MS) {
      await page.waitForTimeout(500);
      s = await page.evaluate(() => { const w = window.watershed; return { to: { ...w.readbackTimeouts }, asleep: w.state.sim.asleep, by: w.state.sim.restedBy, busy: w.state.readoutBusy, testing: w.state.sim.testing, age: performance.now() - (w.state.readout?.startedAt ?? 0) }; });
      if (s.asleep && s.to.readout >= 1) break;
      if (!drained && s.to.readout >= 1 && (s.to.speed >= 1 || Date.now() - t0 > 2 * TIMEOUT_MS)) { drained = true; await page.evaluate(() => window.watershed.water.reset()); }
    }
    if (!(s.to.readout >= 1)) throw new Error(`the hung readout was not counted (${JSON.stringify(s.to)})`);
    if (!s.asleep) throw new Error(`the page did not rest after the hung readbacks (${JSON.stringify(s)})`);
    if (s.testing) throw new Error('the speed test is still marked under way');
    return { timeouts: s.to, rested: `by '${s.by}' ${((Date.now() - t0) / 1000).toFixed(1)} s after the rain stopped`, speedTestHung: s.to.speed >= 1 ? 'yes, and recovered' : 'not reached (rested without a speed test)' };
  } finally {
    await page.evaluate(() => { window.__restoreReads?.(); const w = window.watershed; w.pause(); w.setRestWhenSettled(null); w.setRain(false); w.water.reset(); w.subsurface.startSteady(w.ecology.env); });
  }
}
