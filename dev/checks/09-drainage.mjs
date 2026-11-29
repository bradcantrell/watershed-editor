// Depression filling: in a generated landscape, a walk of steepest descent
// from every cell reaches an open edge. Without the fill the same walk gets
// stuck (so the check can see pits), and a pit in a small test grid fills to
// its rim.
export const name = 'generated terrain drains to the edges';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const { fillDepressions, countUndrained, nextUp32 } = await import('/model/fill.js');
    const w = window.watershed, t = w.terrain, N = t.size;
    const out = {};

    // The walk can see pits: unfilled noise has many.
    await t.generate(1, { fill: false });
    const raw = await t.readHeights();
    const stuckRaw = countUndrained(raw, N, t.openEdges);
    if (stuckRaw === 0) fail('unfilled terrain has no pits, so this check could not tell a fill from no fill');
    out.unfilledCellsStuck = stuckRaw;

    for (const seed of [1, 7, 23]) {
      await t.generate(seed);
      const h = await t.readHeights();
      const stuck = countUndrained(h, N, t.openEdges);
      if (stuck) fail(`seed ${seed}: ${stuck} cells cannot reach an edge by going downhill`);
      if (!t.lastFill) fail(`seed ${seed}: the fill did not run`);
      out[`seed${seed}`] = `0 stuck; ${t.lastFill.raised} cells raised (${(100 * t.lastFill.raised / (N * N)).toFixed(1)} %), at most ${t.lastFill.maxRaise.toFixed(2)} m`;
    }

    // A square pit, 10 m deep, in a 64 x 64 slab tilted toward the south edge.
    const n = 64, g = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) g[j * n + i] = 100 + 0.1 * (n - 1 - j);
    const rim = Math.fround(100 + 0.1 * (n - 1 - 40));   // the pit's lowest rim cell is on its south side, row 40
    for (let j = 24; j < 40; j++) for (let i = 24; i < 40; i++) g[j * n + i] = 90;
    fillDepressions(g, n);
    let below = 0;
    for (let j = 24; j < 40; j++) for (let i = 24; i < 40; i++) if (!(g[j * n + i] > rim)) below++;
    if (below) fail(`test pit: ${below} cells still at or below the rim`);
    if (countUndrained(g, n)) fail('test pit: some cells still cannot drain');
    const top = Math.max(...g.subarray(24 * n, 40 * n).filter((_, k) => (k % n) >= 24 && (k % n) < 40));
    if (top - rim > 0.01) fail(`test pit filled ${top - rim} m above its rim; expected a few float32 steps`);
    if (!(nextUp32(1) > 1) || nextUp32(1) - 1 > 2e-7) fail('nextUp32 is wrong');
    out.testPitFilledAboveRim_m = +(top - rim).toExponential(2);

    await t.generate(w.constants.DEFAULT_SEED);
    return out;
  });
}
