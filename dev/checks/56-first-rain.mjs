// The first rain on a phone (decision 65): at 30 frames/s the first 10 s of rain on a landscape
// run more water steps a frame (up to 4x, as far as the step governor allows), so a first visit
// sees water gather; then the steps go back. Full power (a desktop with a graphics card) gets no
// boost. Phone emulation on this machine's GPU, so the room for extra steps is this GPU's.
import { openAsPhone, tap } from '../lib/mobile.mjs';

export const name = 'phone first rain: more water steps for 10 s';

const MIN_GAIN = 2;   // water time in the first 10 s, against the speed step's own 10 s of water (1 min/s on a phone, decision 104); chosen (the boost must at least make up 30 frames/s against 60)

export async function run(page) {
  const full = await page.evaluate(() => { const w = window.watershed; w.setRain(true); const on = w.firstRain(); w.setRain(false); return { power: w.state.power, boosted: on }; });
  if (full.power === 'full' && full.boosted) throw new Error('full power got the first-rain boost');
  const cdp = await openAsPhone(page);
  const before = await page.evaluate(() => { const w = window.watershed; return { power: w.state.power, speed: w.state.clockSpeed, steps: w.stepsNow(), dt: w.constants.WATER_DT_S }; });
  const rate = (await import('../../interface/clock.js')).SPEED_S_PER_S[before.speed];
  if (!rate) throw new Error(`the phone has no speed step (${before.speed})`);
  if (before.power !== 'balanced') throw new Error(`the phone opened on ${before.power}`);
  await tap(cdp, page, '#tb-rain');
  const r = await page.evaluate(async ({ steps }) => {
    const w = window.watershed, t0 = performance.now(), w0 = w.water.time;
    let waterS = null, most = 0, endedAt = null;
    while (performance.now() - t0 < 12000) {
      await new Promise((res) => setTimeout(res, 100));
      const n = w.stepsNow();
      if (waterS === null && performance.now() - t0 >= 10000) waterS = w.water.time - w0;
      most = Math.max(most, n);
      if (endedAt === null && !w.firstRain()) endedAt = performance.now() - t0;
    }
    const after = w.stepsNow();
    const d = await w.water.readDepth(); let wet = 0; for (const v of d) if (v > 0.005) wet++;
    w.setRain(false);
    return { waterS, most, endedAt, after, wetShare: wet / d.length };
  }, before);
  const plain = rate * 10;   // s of water in 10 s at the speed step, without the boost
  if (!(r.most > before.steps)) throw new Error(`no more water steps during the first rain (at most ${r.most}, usually ${before.steps})`);
  if (r.endedAt === null || r.endedAt < 9500 || r.endedAt > 10800) throw new Error(`the first rain ended at ${r.endedAt} ms, not 10 s`);
  // With a speed step the steps a frame follow the frame time (8 or 9 at 30 frames/s), so back is well under the boosted (4x) count.
  if (r.after * 2 > r.most) throw new Error(`the steps did not go back after the first rain (${r.after}, against up to ${r.most} during it and ${before.steps} before)`);
  if (r.waterS < MIN_GAIN * plain) throw new Error(`only ${(r.waterS / plain).toFixed(2)}x the water time of a plain rain at ${before.speed}`);
  return { firstTenSeconds: `${(r.waterS / 60).toFixed(0)} min of water (${(r.waterS / plain).toFixed(1)}x a plain rain at ${before.speed}, ${plain / 60} min), up to ${r.most} steps a frame (usually ${before.steps})`, after: `${r.after} steps a frame from ${(r.endedAt / 1000).toFixed(1)} s`, wet: `${(100 * r.wetShare).toFixed(1)}% of cells deeper than 5 mm at 12 s`, full: `full power: no boost` };
}
