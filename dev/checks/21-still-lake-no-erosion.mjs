// A still lake does not erode: water in a bowl with no rain, erosion on at
// the largest morphological factor. After 1000 s of water the bed has not
// changed anywhere and no sediment is in the water.
export const name = 'still lake does not erode';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, e = w.erosion, N = t.size, dx = t.cellSize, L = t.extent, C = w.constants;
    W.quiet(water);
    const bed = new Float32Array(N * N), depth = new Float32Array(N * N);
    let wet = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const z = 100 + 400 * (Math.hypot((i + 0.5) * dx - L / 2, (j + 0.5) * dx - L / 2) / (L / 2)) ** 2;
      bed[j * N + i] = z;
      if (z < 300) { depth[j * N + i] = Math.fround(300 - Math.fround(z)); wet++; }
    }
    t.setHeights(bed);
    water.setDepth(depth);
    e.reset(); e.setMorphFactor(C.MORPH_FACTOR_MAX); e.setEnabled(true);
    await W.run(water, 4000);
    const [z, s] = await Promise.all([t.readChange(), e.readSuspended()]);
    let changed = 0, carried = 0;
    for (let k = 0; k < z.length; k++) { if (z[k] !== 0) changed++; if (s[k] !== 0) carried++; }
    if (wet < 1000) fail('the lake was not made');
    if (changed) fail(`the bed changed in ${changed} cells under a still lake`);
    if (carried) fail(`${carried} cells hold sediment in still water`);
    W.restore(w);
    await t.generate(C.DEFAULT_SEED);
    return { wetCells: wet, morphFactor: C.MORPH_FACTOR_MAX, bedCellsChanged: changed, cellsWithSediment: carried };
  });
}
