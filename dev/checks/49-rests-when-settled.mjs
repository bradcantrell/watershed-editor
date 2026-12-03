// The page rests when nothing is happening (decision 63). With no rain and the water settled, it
// requests no frames and sends no work to the GPU for 2 s; a camera touch draws again without
// waking the simulation; rain wakes the simulation, and once drained it rests again. GPU work is
// counted at the queue (every submit), frames at the page's own frame counter. The page runs its
// own loop here (the harness pauses it for the other checks) and is paused again at the end.
// These run with the water under the ground stilled (a deep deficit, so nothing seeps out). Then,
// with base flow only (the ground at its steady state, no rain, decision 81), the streams fed from
// the ground fill and the page rests once the water on the land changes only slowly (receding).
export const name = 'the page rests when settled and wakes on input';

const QUIET_MS = 2000;   // ms the settled page must stay silent; the hub's limit
const SETTLE_LIMIT_MS = 6000;   // ms allowed to reach rest; chosen (two readouts and a speed test)
const BASEFLOW_LIMIT_WATER_S = 16 * 3600;   // s of water time allowed to reach rest on base flow alone; chosen (the streams fill from nothing over hours of water time; it rested after 7.5-9.2 h in runs at 16 and 8 water steps a frame). In water time, so a busy GPU's slower frames do not fail it
const BASEFLOW_CAP_MS = 600000;   // ms on screen, a backstop so a page that never steps cannot hang the run; chosen
const STILL_DEFICIT_M = 1;      // m: the ground far below saturation, so nothing seeps out; chosen

export async function run(page) {
  const box = await page.evaluate(async (P) => {
    const w = window.watershed, q = w.renderer.backend.device.queue;
    if (!q.__counted) { const submit = q.submit.bind(q); q.__submits = 0; q.submit = (b) => { q.__submits++; return submit(b); }; q.__counted = true; }
    w.resume();   // the harness pauses the page (checks drive frames); this check needs the page's own loop
    w.setRestWhenSettled(true);   // resting is off by default at full power (decision 99)
    w.subsurface.reset(P.STILL_DEFICIT_M);
    w.setRain(false); w.water.reset(); w.wakeSim();
    const r = w.renderer.domElement.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, { STILL_DEFICIT_M });
  const waitRest = async (what, limit = SETTLE_LIMIT_MS, waterLimit = Infinity) => {
    const t0 = Date.now(), w0 = await page.evaluate(() => window.watershed.water.time);
    while (!(await page.evaluate(() => window.watershed.activity.resting && window.watershed.state.sim.asleep))) {
      const wt = await page.evaluate(() => window.watershed.water.time) - w0;
      if (Date.now() - t0 > limit || wt > waterLimit) {
        const s = await page.evaluate(() => { const w = window.watershed; return { resting: w.activity.resting, hidden: w.activity.hidden, offscreen: w.activity.offscreen, background: w.activity.background, ticks: w.activity.ticks, asleep: w.state.sim.asleep, passes: w.state.sim.passes, need: w.state.sim.need, out: w.state.readout?.discharge.total, stored: w.state.readout?.stored, speed: w.state.sim.lastSpeed, sharePerWaterS: w.state.sim.lastShare, waterTime: w.water.time }; });
        throw new Error(`${what}: not resting after ${((Date.now() - t0) / 1000).toFixed(0)} s on screen, ${(wt / 3600).toFixed(1)} h of water time (${JSON.stringify(s)})`);
      }
      await page.waitForTimeout(100);
    }
    return Date.now() - t0;
  };
  const counts = () => page.evaluate(() => ({ submits: window.watershed.renderer.backend.device.queue.__submits, ticks: window.watershed.activity.ticks, waterTime: window.watershed.water.time }));

  const settleDryMs = await waitRest('dry');
  const a = await counts();
  await page.waitForTimeout(QUIET_MS);
  const b = await counts();
  if (b.submits !== a.submits || b.ticks !== a.ticks) throw new Error(`settled, but ${b.submits - a.submits} GPU submits and ${b.ticks - a.ticks} frames in ${QUIET_MS / 1000} s`);
  // Resting is a pause of the model (decision 74): its water clock waits too, so nothing happens to the water unseen.
  if (b.waterTime !== a.waterTime) throw new Error(`the water clock ran ${(b.waterTime - a.waterTime).toFixed(1)} s while resting`);

  // A camera drag: frames again, the simulation still at rest.
  await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.mouse.move(box.x + 80, box.y + 10, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(100);
  const c = await counts();
  const simAfterDrag = await page.evaluate(() => window.watershed.state.sim.asleep);
  if (c.ticks === b.ticks || c.submits === b.submits) throw new Error('a camera drag drew nothing');
  if (!simAfterDrag) throw new Error('a camera drag woke the simulation (it only needs drawing)');

  // Rain wakes the simulation; stopped and drained, it rests again.
  const t0 = await page.evaluate(() => window.watershed.water.time);
  await page.evaluate(() => window.watershed.setRain(true));
  await page.waitForTimeout(1000);
  const t1 = await page.evaluate(() => window.watershed.water.time);
  if (!(t1 > t0)) throw new Error('rain did not wake the simulation (water time stood still)');
  await page.evaluate(() => { window.watershed.setRain(false); window.watershed.water.reset(); window.watershed.wakeSim(); });
  const settleDrainedMs = await waitRest('drained');
  // Base flow only: the ground at its steady state, no rain, no water on the land to start.
  const t2 = await page.evaluate(() => { const w = window.watershed; w.subsurface.startSteady(w.ecology.env); w.state.underReadout = null; w.water.reset(); w.wakeSim(); return w.water.time; });
  const baseflowMs = await waitRest('base flow only', BASEFLOW_CAP_MS, BASEFLOW_LIMIT_WATER_S);
  const bf = await page.evaluate(() => { const w = window.watershed; return { by: w.state.sim.restedBy, seeping: w.state.readout?.seeping, out: w.state.readout?.discharge.total, stored: w.state.readout?.stored, time: w.water.time }; });
  await page.evaluate(() => { const w = window.watershed; w.pause(); w.setRestWhenSettled(null); w.water.reset(); w.subsurface.startSteady(w.ecology.env); });
  // (On the generated hills the water from the ground first fills the filled flats and the stream beds, so little may reach the edges before the change slows enough to rest.)
  if (!(bf.seeping > 0)) throw new Error(`base flow only: nothing seeped up from the ground (${bf.seeping} m3/s) before rest (rested by "${bf.by}" after ${(baseflowMs / 1000).toFixed(1)} s, ${((bf.time - t2) / 3600).toFixed(2)} h of water time)`);
  // Resting by 'receding' (the water on the land changing slowly) or 'still' (the seeped water hardly moving) are both settled; 'dry' would mean nothing came up.
  if (bf.by !== 'receding' && bf.by !== 'still') throw new Error(`base flow only: rested by "${bf.by}", expected "receding" or "still"`);
  const baseflow = `rested after ${(baseflowMs / 1000).toFixed(0)} s (${((bf.time - t2) / 3600).toFixed(1)} h of water time), ${bf.seeping.toFixed(2)} m3/s seeping out, ${bf.out.toFixed(2)} m3/s out at the edges, ${Math.round(bf.stored)} m3 on the land`;
  return { baseflow, settleDryMs, quietSubmits: b.submits - a.submits, quietFrames: b.ticks - a.ticks, dragFrames: c.ticks - b.ticks, rainWaterSeconds: (t1 - t0).toFixed(0), settleDrainedMs };
}
