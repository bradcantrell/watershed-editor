// Frame time at 1024 x 1024 cells, drawn at 1920 x 1080. Two cases: just
// drawing, and sculpting (pick + raise brush + draw). Each frame is timed
// from submit until the GPU has finished it, so the number includes the GPU.
// The plan's target is under 16 ms on the big GPU.
export const name = 'frame time at 1024 x 1024';
export const viewport = { width: 1920 + 329, height: 1080 };   // canvas is the window minus the 329 px sidebar (270 px x zoom 1.22, as the family)

const LIMIT_MS = 16;      // from the stage 1 plan
const WARMUP = 30, FRAMES = 300;

export const timing = 'all';   // frame time only: not judged on a shared GPU (dev/harness.mjs)

export async function run(page) {
  const r = await page.evaluate(async ({ WARMUP, FRAMES }) => {
    const w = window.watershed, t = w.terrain, device = w.renderer.backend.device;
    if (t.size !== 1024) throw new Error(`grid is ${t.size}, expected 1024`);
    const canvas = w.renderer.domElement;
    const size = `${canvas.width} x ${canvas.height}`;
    if (canvas.width !== 1920 || canvas.height !== 1080) throw new Error(`canvas is ${size}, expected 1920 x 1080`);

    const measure = async () => {
      const times = [];
      let gpuRender = 0, gpuCompute = 0, gpuN = 0;
      for (let n = 0; n < WARMUP + FRAMES; n++) {
        const t0 = performance.now();
        w.frame(1 / 60);
        await device.queue.onSubmittedWorkDone();
        const dt = performance.now() - t0;
        if (n >= WARMUP) {
          times.push(dt);
          const r = await w.renderer.resolveTimestampsAsync('render');
          const c = await w.renderer.resolveTimestampsAsync('compute');
          if (typeof r === 'number') { gpuRender += r; gpuCompute += (typeof c === 'number' ? c : 0); gpuN++; }
        }
      }
      times.sort((a, b) => a - b);
      return {
        median: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * 0.95)], max: times[times.length - 1],
        gpuRender: gpuN ? gpuRender / gpuN : null, gpuCompute: gpuN ? gpuCompute / gpuN : null,
      };
    };

    w.setView('orbit');
    w.setTool('look');
    const view = await measure();

    w.setTool('raise');
    w.pointer.ndc = { x: 0, y: 0 };
    w.pointer.stroking = true;
    t.beginStroke();
    const sculpt = await measure();
    w.pointer.stroking = false;
    w.pointer.ndc = null;
    w.setTool('look');

    // Raining: water steps at the default speed, on a landscape that already has streams.
    const W = await import('/dev/lib/water-helpers.js');
    const raining = async () => {
      w.setRain(true);
      await W.run(w.water, 4000, 1000);
      const m = await measure();
      w.setRain(false);
      W.restore(w);
      return m;
    };
    if (w.state.waterSteps !== w.constants.WATER_STEPS_PER_FRAME) throw new Error('water speed is not the default');
    const rain = await raining();

    // The 2048 x 2048 option, for information only (the plan sets no limit for it).
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED, size: 2048 });
    if (w.terrain.size !== 2048) throw new Error('could not switch to the 2048 grid');
    const rain2048 = await raining();
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED, size: 1024 });
    if (w.terrain.size !== 1024) throw new Error('could not switch back to the 1024 grid');
    return { size, view, sculpt, rain, rain2048, steps: w.state.waterSteps };
  }, { WARMUP, FRAMES });

  const fmt = (m) => `median ${m.median.toFixed(2)} ms, p95 ${m.p95.toFixed(2)}, max ${m.max.toFixed(2)}` +
    (m.gpuRender !== null ? `; GPU draw ${m.gpuRender.toFixed(2)} ms, GPU compute ${m.gpuCompute.toFixed(2)} ms` : '; no GPU timestamps');
  for (const [k, m] of [['drawing', r.view], ['sculpting', r.sculpt], ['raining', r.rain]]) {
    if (!(m.median < LIMIT_MS)) throw new Error(`${k}: median frame ${m.median.toFixed(2)} ms, limit ${LIMIT_MS} ms`);
  }
  const adapter = await page.evaluate(() => { const i = window.watershed.adapterInfo; return `${i.vendor} ${i.architecture}`.trim(); });
  return {
    adapter, canvas: r.size, waterStepsPerFrame: r.steps,
    drawing: fmt(r.view), sculpting: fmt(r.sculpt), raining: fmt(r.rain), raining2048: fmt(r.rain2048),
  };
}
