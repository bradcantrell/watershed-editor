// The faster water and erosion kernels (decisions 76, 83; open item 29) give the same result as the
// kernels before them, bit for bit: the ping-pong flows against 'copy', and the bed's change
// applied in the slumping kernels against its own kernel. The same storm with erosion on the
// generated hills, run each way in batches of odd and even lengths, then depth, speed, flows,
// suspended sediment, the bed and the soil compared cell by cell. Also reports what 16 steps cost
// each way at 1024 and 2048 (batched, this GPU).
export const name = 'water kernels: ping-pong equals copy, bit for bit';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue;
    const storm = async (mode, fused = true) => {
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      const water = w.water, e = w.erosion, t = w.terrain;
      water.setKernels(mode); e.setFusedApply(fused);
      W.quiet(water); e.setEnabled(true);
      water.setRain({ on: true, mmPerH: 60 });
      for (const n of [7, 16, 101, 16, 3]) { water.step(n); await q.onSubmittedWorkDone(); }
      water.setRain({ on: false });
      water.step(57); await q.onSubmittedWorkDone();
      const rd = async (node) => new Float32Array(await w.renderer.getArrayBufferAsync(node.value));
      const out = { depth: await water.readDepth(), velocity: await rd(water.velocity), flows: await rd(water.currentFlux), sediment: await e.readSuspended(), change: await t.readChange(), soil: await t.readSoil() };
      water.setKernels('pingpong'); e.setFusedApply(true); W.restore(w);
      return out;
    };
    const a = await storm('copy', false), b = await storm('pingpong', false), c = await storm('pingpong', true);
    const compare = (a, b) => { const diffs = {}; for (const k of Object.keys(a)) { let d = 0; for (let i = 0; i < a[k].length; i++) if (a[k][i] !== b[k][i] && !(Number.isNaN(a[k][i]) && Number.isNaN(b[k][i]))) d++; diffs[k] = d; } return diffs; };
    const diffs = compare(a, b), diffsFused = compare(b, c);
    let wet = 0; for (const v of a.depth) if (v > 1e-3) wet++;
    let moved = 0; for (const v of c.change) if (v !== 0) moved++;
    if (wet < 1000) fail(`only ${wet} wet cells: the storm tests nothing`);
    if (moved < 1000) fail(`the bed changed in only ${moved} cells: the fused apply is not tested`);
    for (const [k, d] of Object.entries(diffs)) if (d) fail(`${k}: ${d} cells differ between ping-pong and copy`);
    for (const [k, d] of Object.entries(diffsFused)) if (d) fail(`${k}: ${d} cells differ between the bed's change applied in the slumping kernels and on its own`);
    // Cost of 16 steps each way (with erosion, as the app runs).
    const cost = {};
    for (const size of [1024, 2048]) {
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size });
      w.water.setRain({ on: true, mmPerH: 30 }); w.water.step(32); await q.onSubmittedWorkDone();
      for (const mode of ['copy', 'pingpong']) {
        w.water.setKernels(mode); w.water.step(16); await q.onSubmittedWorkDone();
        const t0 = performance.now(); for (let r = 0; r < 8; r++) w.water.step(16); await q.onSubmittedWorkDone();
        cost[`${size} ${mode}`] = `${((performance.now() - t0) / 8).toFixed(2)} ms`;
      }
      w.water.setKernels('pingpong'); W.restore(w);
    }
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { wetCells: wet, bedChanged: moved, cellsDiffering: diffs, cellsDifferingFused: diffsFused, sixteenSteps: cost };
  });
}
