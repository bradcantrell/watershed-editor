// A 2048 x 2048 grid at full power holds the frame budget (decision 69, open item 15): with rain
// falling, the page's own loop runs for a few seconds and the step governor cuts water steps until
// the page holds 60 frames/s (headless Chromium paces frames at 60 Hz, as a display would), and the
// frames' own cost, timed in a batch, is under 16 ms. At 1024 it keeps all its steps.
export const name = 'big grid: full power holds the frame budget';

const MAX_WORK_MS = 16;   // ms a frame at 2048 after the governor, timed in a batch; the hub's target (60 frames/s)
const MIN_FPS = 55;       // frames/s the page's loop holds at 2048 after the governor; chosen (60 with jitter)
const RUN_MS = 8000;      // ms of the page's own loop per grid; chosen (the governor acts twice a second)

export const timing = 'all';   // frame time only: not judged on a shared GPU (dev/harness.mjs)

export async function run(page) {
  return await page.evaluate(async ({ MAX_WORK_MS, RUN_MS, MIN_FPS }) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants, out = {};
    if (w.state.power !== 'full') fail(`this machine is on ${w.state.power} power, not full`);
    for (const size of [1024, 2048]) {
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size });
      w.setRain(true); w.resume();
      await new Promise((r) => setTimeout(r, RUN_MS));
      const s = w.state, steps = w.stepsNow(), fps = 1000 / s.frameMs;
      w.pause();
      // The frames' own cost at the steps the governor chose: 30 frames, one wait.
      const q = w.renderer.backend.device.queue; await q.onSubmittedWorkDone();
      const t0 = performance.now(); for (let k = 0; k < 30; k++) w.frame(1 / 60); await q.onSubmittedWorkDone();
      const work = (performance.now() - t0) / 30;
      w.setRain(false);
      out[size] = `${steps} of ${s.waterSteps} water steps a frame, ${work.toFixed(1)} ms a frame (batched), the page at ${fps.toFixed(0)} frames/s`;
      if (size === 1024 && steps < s.waterSteps) fail(`1024 was slowed to ${steps} steps (${work.toFixed(1)} ms a frame)`);
      if (size === 2048 && (work > MAX_WORK_MS || fps < MIN_FPS)) fail(`2048: ${work.toFixed(1)} ms a frame and ${fps.toFixed(0)} frames/s with ${steps} steps`);
    }
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return out;
  }, { MAX_WORK_MS, RUN_MS, MIN_FPS });
}
