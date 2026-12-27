// Drawing the plants: frame time with full forest cover and the camera close enough that the tree
// window is full (the plan's limit: under 16 ms at 1024 x 1024; 2048 reported), the trees really
// drawn (the picture changes when they are hidden), the seasons change the colours, the long-term
// mode stays at mid-summer, and the drawn canopy seen from above has the colour the ground shows
// for it beyond the trees (so the band where trees fade out does not show).
// The limit is judged at STEPS water steps a frame, the load it was set for. The page's clock runs
// more than that (it came later, decision 104), so its own steps and time are printed beside it, and
// then the page's own loop runs with rain and full cover: the step governor must hold the frame rate,
// with the limits check 59 uses at 2048 (59 and 87 do not run the full tree cover).
export const name = 'plants: drawn trees, seasons, frame time with full cover at 16 water steps a frame, and the page holding its frame rate';
export const viewport = { width: 1920 + 329, height: 1080 };   // canvas 1920 x 1080, as check 07

const LIMIT_MS = 16;
const STEPS = 16;         // water steps a frame the limit was set for (WATER_STEPS_PER_FRAME, before the clock's speed steps)
const WARMUP = 30, FRAMES = 200;
const MAX_WORK_MS = 16;   // ms a frame, batched, once the governor has acted; as check 59
const MIN_FPS = 55;       // frames/s the page's loop holds once the governor has acted; as check 59
const RUN_MS = 8000;      // ms of the page's own loop; as check 59

export const timing = 'part';   // its frame-time limit is not judged on a shared GPU (dev/harness.mjs)

export async function run(page, env = {}) {
  return await page.evaluate(async ({ LIMIT_MS, STEPS, WARMUP, FRAMES, MAX_WORK_MS, MIN_FPS, RUN_MS, judgeTime }) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, v = w.view, C = w.constants, device = w.renderer.backend.device;
    const closeUp = async () => {
      w.setView('orbit');
      const t = w.terrain, L = t.extent, cam = v.orbitCamera, ctl = v.orbitControls;
      const hgt = (await t.readHeights())[Math.floor(t.size / 2) * t.size + Math.floor(t.size / 2)] * v.exaggeration.value;
      ctl.target.set(L / 2, hgt, L / 2);
      cam.position.set(L / 2 + 700, hgt + 450, L / 2 + 700);
      ctl.update();
    };
    const measure = async () => {
      const times = [];
      for (let n = 0; n < WARMUP + FRAMES; n++) {
        const t0 = performance.now();
        w.frame(1 / 60);
        await device.queue.onSubmittedWorkDone();
        if (n >= WARMUP) times.push(performance.now() - t0);
      }
      times.sort((a, b) => a - b);
      return { median: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * 0.95)] };
    };
    const fullForest = () => w.ecology.setUniformCover([0.5, 0.5, 0, 0, 0]);
    const diff = (a, b) => { let n = 0; for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 12) n++; return n / (a.length / 4); };
    const meanRGB = (px) => { const m = [0, 0, 0]; for (let k = 0; k < px.length; k += 4) for (let c = 0; c < 3; c++) m[c] += px[k + c]; return m.map((x) => x / (px.length / 4)); };

    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    if (!v.plants) fail('the view has no plants to draw');
    fullForest();
    await closeUp();
    w.setTool('look'); v.setCursorVisible(false);
    // Trees drawn: the close view changes when they are hidden.
    const withTrees = await v.renderToPixels(640, 360);
    v.plantsDrawn = false;
    const without = await v.renderToPixels(640, 360);
    v.plantsDrawn = true;
    const treeShare = diff(withTrees, without);
    if (treeShare < 0.2) fail(`hiding the trees changed only ${(treeShare * 100).toFixed(1)} % of the close view`);
    // Canopy colour: the lower part of the close view (trees at full size) with the trees, against
    // the same view drawn with the ground's canopy colour only; summer and autumn.
    const lowerMean = (px) => { const s = [0, 0, 0]; let n = 0; for (let y = 216; y < 360; y++) for (let x = 0; x < 640; x++) { const k = (y * 640 + x) * 4; for (let c = 0; c < 3; c++) s[c] += px[k + c]; n++; } return s.map((x) => x / n); };
    const band = {};
    for (const d of [196, 292]) {
      w.setSeasonDay(d);
      const a = lowerMean(await v.renderToPixels(640, 360));
      v.plantsDrawn = false;
      const b = lowerMean(await v.renderToPixels(640, 360));
      v.plantsDrawn = true;
      band[d] = Math.max(...a.map((x, k) => Math.abs(x - b[k])));
      if (band[d] > 15) fail(`day ${d}: the drawn canopy differs from the ground's canopy colour by ${band[d].toFixed(1)} levels (trees ${a.map((x) => x.toFixed(0))}, ground ${b.map((x) => x.toFixed(0))}); the fade band would show`);
    }
    // Seasons: summer, autumn, winter differ; the long-term mode ignores the setting.
    const at = async (d) => { w.setSeasonDay(d); return meanRGB(await v.renderToPixels(640, 360)); };
    const summer = await at(196), autumn = await at(292), winter = await at(20);
    const redShift = (autumn[0] - autumn[1]) - (summer[0] - summer[1]);
    if (!(redShift > 10)) fail(`autumn is not warmer than summer (red - green shifts by ${redShift.toFixed(1)} levels)`);
    const greenLoss = (summer[1] - summer[2]) - (winter[1] - winter[2]);
    if (!(greenLoss > 5)) fail(`winter is not less green than summer (green - blue shifts by ${greenLoss.toFixed(1)})`);
    w.setGroundMode('longterm');
    const lt = meanRGB(await v.renderToPixels(640, 360));
    const ltOff = Math.max(...lt.map((x, k) => Math.abs(x - summer[k])));
    if (ltOff > 2) fail(`the long-term mode should show mid-summer whatever the season setting; it is ${ltOff.toFixed(1)} levels off`);
    w.setGroundMode('storm');
    w.setSeasonDay(196);
    // Frame time, close up with full cover: drawing, and raining, at STEPS steps a frame; then the
    // same at the clock's own steps.
    const s = w.state, speed = s.clockSpeed, keepSteps = s.waterSteps;
    if (!speed) fail('the page has no clock speed step to compare with');
    let drawing, raining, clockDrawing, clockRaining, clockSteps, held;
    try {
      const fixed = () => { s.clockSpeed = null; s.waterSteps = STEPS; s.stepsCap = null; if (w.stepsNow() !== STEPS) fail(`the page runs ${w.stepsNow()} steps a frame, not the ${STEPS} the limit is for`); };
      const byClock = () => { s.clockSpeed = speed; s.waterSteps = keepSteps; s.stepsCap = null; s.clock.reset(); };
      const stepsRun = async (fn) => { const t0 = w.water.time, m = await fn(); return { m, steps: (w.water.time - t0) / C.WATER_DT_S / (WARMUP + FRAMES) }; };
      fixed();
      const a = await stepsRun(measure); drawing = a.m;
      w.setRain(true);
      await W.run(w.water, 2000, 1000);
      const b = await stepsRun(measure); raining = b.m;
      for (const x of [a, b]) if (Math.abs(x.steps - STEPS) > 0.01) fail(`${x.steps.toFixed(2)} water steps a frame ran, not ${STEPS}`);
      w.setRain(false); byClock();
      const c = await stepsRun(measure); clockDrawing = c.m;
      w.setRain(true);
      const d = await stepsRun(measure); clockRaining = d.m; clockSteps = [c.steps, d.steps];
      // The page's own loop, raining, with the trees in view.
      if (!v.plantsDrawn) fail('the trees are off');
      byClock(); w.setRestWhenSettled(false); w.wakeSim(); w.resume();   // or the page rests and runs no water
      const c0 = w.water.time;
      await new Promise((r) => setTimeout(r, RUN_MS));
      const steps = w.stepsNow(), fps = 1000 / s.frameMs, ran = (w.water.time - c0) / C.WATER_DT_S / (fps * RUN_MS / 1000);
      if (!(ran > 0.8 * steps)) fail(`the page's own loop ran ${ran.toFixed(1)} water steps a frame, not about ${steps}: the load is not there`);
      w.pause();
      const q = device.queue; await q.onSubmittedWorkDone();
      const page = s.workMs, t0 = performance.now(); for (let k = 0; k < 30; k++) w.frame(1 / 60); await q.onSubmittedWorkDone();
      held = { steps, fps, ran, page, work: (performance.now() - t0) / 30 };
    } finally {
      w.pause(); w.setRestWhenSettled(null); s.waterSteps = keepSteps; s.clockSpeed = speed; s.stepsCap = null; s.clock?.reset();
      w.setRain(false); W.restore(w);
    }
    // 2048, for information.
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size: 2048 });
    fullForest(); await closeUp();
    const drawing2048 = await measure();
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size: 1024 });
    w.view.resetView();
    if (judgeTime) for (const [k, m] of [['drawing', drawing], ['raining', raining]]) if (!(m.median < LIMIT_MS)) fail(`${k} with trees: at ${STEPS} water steps: median frame ${m.median.toFixed(2)} ms, limit ${LIMIT_MS} ms`);
    if (judgeTime && !(held.work <= MAX_WORK_MS && held.fps >= MIN_FPS)) fail(`the page's own loop with full tree cover and rain: ${held.work.toFixed(1)} ms a frame (limit ${MAX_WORK_MS}) and ${held.fps.toFixed(0)} frames/s (at least ${MIN_FPS}) with ${held.steps} steps; at ${STEPS} steps the median is ${drawing.median.toFixed(2)} ms drawing, ${raining.median.toFixed(2)} raining; at the clock's own ${clockSteps[1].toFixed(0)} steps ${clockRaining.median.toFixed(2)} raining`);
    const f = (m) => `median ${m.median.toFixed(2)} ms, p95 ${m.p95.toFixed(2)}`;
    return {
      treesInView: `${(treeShare * 100).toFixed(0)} % of the close view`, candidates: `${v.plants.count.toLocaleString('en')} slots`,
      canopyVsGround: `largest channel difference ${band[196].toFixed(1)} levels in summer, ${band[292].toFixed(1)} in autumn (limit 15)`,
      seasons: `autumn red-green +${redShift.toFixed(0)} levels, winter green-blue -${greenLoss.toFixed(0)}; long-term at mid-summer (off by ${ltOff.toFixed(1)})`,
      load: `the ${LIMIT_MS} ms limit is judged at ${STEPS} water steps a frame, the load it was set for`,
      drawing1024: f(drawing), raining1024: f(raining),
      atTheClocksSpeed: `not judged: drawing ${clockSteps[0].toFixed(0)} steps, ${f(clockDrawing)}; raining ${clockSteps[1].toFixed(0)} steps, ${f(clockRaining)}`,
      pageLoop: `raining, full tree cover: ${held.steps} steps (${held.ran.toFixed(1)} ran a frame), ${held.work.toFixed(1)} ms a frame (batched, limit ${MAX_WORK_MS}; the page's own reading, one frame at a time, ${held.page.toFixed(1)}), ${held.fps.toFixed(0)} frames/s (at least ${MIN_FPS})`,
      drawing2048: f(drawing2048),
    };
  }, { LIMIT_MS, STEPS, WARMUP, FRAMES, MAX_WORK_MS, MIN_FPS, RUN_MS, judgeTime: !env.gpuShared });
}
