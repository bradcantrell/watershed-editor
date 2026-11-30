// The page rests when nothing is happening (decision 63). With no rain and the water settled, it
// requests no frames and sends no work to the GPU for 2 s; a camera touch draws again without
// waking the simulation; rain wakes the simulation, and once drained it rests again. GPU work is
// counted at the queue (every submit), frames at the page's own frame counter. The page runs its
// own loop here (the harness pauses it for the other checks) and is paused again at the end.
export const name = 'the page rests when settled and wakes on input';

const QUIET_MS = 2000;   // ms the settled page must stay silent; the hub's limit
const SETTLE_LIMIT_MS = 6000;   // ms allowed to reach rest; chosen (two readouts and a speed test)

export async function run(page) {
  const box = await page.evaluate(async () => {
    const w = window.watershed, q = w.renderer.backend.device.queue;
    if (!q.__counted) { const submit = q.submit.bind(q); q.__submits = 0; q.submit = (b) => { q.__submits++; return submit(b); }; q.__counted = true; }
    w.resume();   // the harness pauses the page (checks drive frames); this check needs the page's own loop
    w.setRain(false); w.water.reset(); w.wakeSim();
    const r = w.renderer.domElement.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const waitRest = async (what) => {
    const t0 = Date.now();
    while (!(await page.evaluate(() => window.watershed.activity.resting && window.watershed.state.sim.asleep))) {
      if (Date.now() - t0 > SETTLE_LIMIT_MS) {
        const s = await page.evaluate(() => { const w = window.watershed; return { resting: w.activity.resting, hidden: w.activity.hidden, offscreen: w.activity.offscreen, background: w.activity.background, ticks: w.activity.ticks, asleep: w.state.sim.asleep, passes: w.state.sim.passes, need: w.state.sim.need, out: w.state.readout?.discharge.total, stored: w.state.readout?.stored, speed: w.state.sim.lastSpeed }; });
        throw new Error(`${what}: not resting after ${SETTLE_LIMIT_MS / 1000} s (${JSON.stringify(s)})`);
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
  await page.evaluate(() => window.watershed.pause());
  return { settleDryMs, quietSubmits: b.submits - a.submits, quietFrames: b.ticks - a.ticks, dragFrames: c.ticks - b.ticks, rainWaterSeconds: (t1 - t0).toFixed(0), settleDrainedMs };
}
