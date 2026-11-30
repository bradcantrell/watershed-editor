// The phone's start (decisions 63, 64), in Chromium's phone emulation on this machine's GPU (so the
// frame times are this GPU's, not a phone's): Doyles River opens balanced at 512 cells of 20 m over
// the same 10 km, its plants from NLCD, without drawn trees, and drains as loaded (conditioning
// again changes nothing). Frame cost at 512 (16 water steps and a draw, batched) and the frame
// rate the page holds while raining (30 frames/s at most, balanced) are reported; the frame rate
// must reach 25.
import { openAsPhone } from '../lib/mobile.mjs';

export const name = 'phone start: Doyles at 512, frame time';

const MIN_FPS = 25;   // frames/s while raining on this GPU, under the 30 frames/s cap; chosen

export async function run(page) {
  await openAsPhone(page);
  const r = await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const { conditionDem } = await import('/model/fill.js');
    const w = window.watershed, C = w.constants, t = w.terrain, L = w.state.landscape;
    if (!/doyles/i.test(L.title)) fail(`the phone opened on ${L.title}`);
    if (t.size !== 512 || t.cellSize !== 20) fail(`the phone opened at ${t.size} cells of ${t.cellSize} m, not 512 of 20 m`);
    if (w.state.power !== 'balanced') fail(`the phone opened on ${w.state.power} power`);
    if (w.view.plantsDrawn !== false) fail('trees are drawn on the phone');
    if (w.state.plantStart !== 'nlcd') fail(`plants started "${w.state.plantStart}", not from NLCD`);
    const again = conditionDem((await t.readHeights()).slice(), t.size, t.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
    if (again.changed) fail(`Doyles at 512 does not drain as loaded (${again.changed} cells)`);
    // Frame cost, batched (one wait for 60 frames).
    const q = w.renderer.backend.device.queue;
    w.pause(); w.setRain(true);
    for (let k = 0; k < 5; k++) w.frame(1 / 60); await q.onSubmittedWorkDone();
    const t0 = performance.now(); for (let k = 0; k < 60; k++) w.frame(1 / 60); await q.onSubmittedWorkDone();
    const costMs = (performance.now() - t0) / 60;
    // The page's own loop, raining, for 3 s.
    w.resume();
    const f0 = w.activity.ticks, s0 = performance.now();
    await new Promise((res) => setTimeout(res, 3000));
    const fps = (w.activity.ticks - f0) / ((performance.now() - s0) / 1000);
    w.setRain(false);
    return { size: `${t.size} x ${t.size} at ${t.cellSize} m`, from: L.downsampled ? `averaged from ${L.downsampled.from}, conditioning changed ${L.downsampled.conditionedCells} cells` : 'not averaged', costMs, fps, steps: w.stepsNow(), cap: w.activity.fpsCap, device: w.state.device.reason };
  });
  if (r.fps < MIN_FPS) throw new Error(`only ${r.fps.toFixed(1)} frames/s at 512 while raining`);
  return { start: `Doyles ${r.size}, ${r.from}`, device: r.device, frameCost: `${r.costMs.toFixed(2)} ms (16 water steps + draw, this GPU)`, raining: `${r.fps.toFixed(1)} frames/s (cap ${r.cap}), ${r.steps} water steps a frame` };
}
