// Drawing the plants: frame time with full forest cover and the camera close enough that the tree
// window is full (the plan's limit: under 16 ms at 1024 x 1024; 2048 reported), the trees really
// drawn (the picture changes when they are hidden), the seasons change the colours, the long-term
// mode stays at mid-summer, and the drawn canopy seen from above has the colour the ground shows
// for it beyond the trees (so the band where trees fade out does not show).
export const name = 'plants: drawn trees, seasons, frame time with full cover';
export const viewport = { width: 1920 + 329, height: 1080 };   // canvas 1920 x 1080, as check 07

const LIMIT_MS = 16;
const WARMUP = 30, FRAMES = 200;

export const timing = 'part';   // its frame-time limit is not judged on a shared GPU (dev/harness.mjs)

export async function run(page, env = {}) {
  return await page.evaluate(async ({ LIMIT_MS, WARMUP, FRAMES, judgeTime }) => {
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
    // Frame time, close up with full cover: drawing, and raining.
    const drawing = await measure();
    w.setRain(true);
    await W.run(w.water, 2000, 1000);
    const raining = await measure();
    w.setRain(false);
    W.restore(w);
    // 2048, for information.
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size: 2048 });
    fullForest(); await closeUp();
    const drawing2048 = await measure();
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size: 1024 });
    w.view.resetView();
    if (judgeTime) for (const [k, m] of [['drawing', drawing], ['raining', raining]]) if (!(m.median < LIMIT_MS)) fail(`${k} with trees: median frame ${m.median.toFixed(2)} ms, limit ${LIMIT_MS} ms`);
    const f = (m) => `median ${m.median.toFixed(2)} ms, p95 ${m.p95.toFixed(2)}`;
    return {
      treesInView: `${(treeShare * 100).toFixed(0)} % of the close view`, candidates: `${v.plants.count.toLocaleString('en')} slots`,
      canopyVsGround: `largest channel difference ${band[196].toFixed(1)} levels in summer, ${band[292].toFixed(1)} in autumn (limit 15)`,
      seasons: `autumn red-green +${redShift.toFixed(0)} levels, winter green-blue -${greenLoss.toFixed(0)}; long-term at mid-summer (off by ${ltOff.toFixed(1)})`,
      drawing1024: f(drawing), raining1024: f(raining), drawing2048: f(drawing2048),
    };
  }, { LIMIT_MS, WARMUP, FRAMES, judgeTime: !env.gpuShared });
}
