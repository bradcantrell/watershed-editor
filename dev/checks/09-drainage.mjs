// Generated terrain drains: pits are breached where a cut of at most
// BREACH_MAX_DEPTH_M within BREACH_MAX_LENGTH_CELLS reaches lower ground
// (Lindsay 2016), and what is left is filled (Barnes et al. 2014). Then a
// walk of steepest descent from every cell reaches an open edge. Without
// conditioning the same walk gets stuck (so the check can see pits). In a
// small test grid a shallow dam is cut through and a deep basin is filled.
export const name = 'generated terrain drains to the edges';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const F = await import('/model/fill.js');
    const w = window.watershed, t = w.terrain, N = t.size, C = w.constants;
    const out = {};

    await t.generate(1, { fill: false });
    const raw = await t.readHeights();
    const stuckRaw = F.countUndrained(raw, N, t.openEdges);
    if (stuckRaw === 0) fail('unconditioned terrain has no pits, so this check could not tell');
    out.unconditionedCellsStuck = stuckRaw;
    const fillOnly = F.conditionDem(Float32Array.from(raw), N, t.openEdges, null);

    for (const seed of [1, 7, 23]) {
      await t.generate(seed);
      const h = await t.readHeights();
      const stuck = F.countUndrained(h, N, t.openEdges);
      if (stuck) fail(`seed ${seed}: ${stuck} cells cannot reach an edge by going downhill`);
      const r = t.lastFill;
      if (!r?.breach) fail(`seed ${seed}: breaching did not run`);
      if (!(r.breach.breached > 0) || !(r.cutCells > 0)) fail(`seed ${seed}: no pit was breached`);
      if (r.maxCut > C.BREACH_MAX_DEPTH_M * 1.25) fail(`seed ${seed}: a breach cut ${r.maxCut} m, over the limit`);
      out[`seed${seed}`] = `0 stuck; changed ${(r.share * 100).toFixed(1)} % (cut ${(100 * r.cutCells / (N * N)).toFixed(1)} %, filled ${(100 * r.fillCells / (N * N)).toFixed(1)} %); max cut ${r.maxCut.toFixed(1)} m, max fill ${r.maxFill.toFixed(1)} m; ${r.breach.breached} of ${r.breach.pits} pits breached`;
    }
    out.seed1FillOnly = `changed ${(fillOnly.share * 100).toFixed(1)} %, max fill ${fillOnly.maxFill.toFixed(1)} m`;
    await t.generate(1);
    if (!(t.lastFill.share <= fillOnly.share)) fail(`seed 1: breaching changed ${t.lastFill.share} of cells, filling alone ${fillOnly.share}`);

    // Test grid, 64 x 64, tilted toward the south edge: a 3 m dam one cell thick across the slope
    // (cut through, not filled) and a 30 m deep, 12-cell-wide basin (left as a lake, filled).
    const n = 64, g = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) g[j * n + i] = 100 + 0.1 * (n - 1 - j);
    for (let i = 0; i < n; i++) g[20 * n + i] += 3;
    for (let j = 40; j < 52; j++) for (let i = 26; i < 38; i++) g[j * n + i] -= 30;
    const before = Float32Array.from(g);
    // Only the south edge is open, so water behind the dam cannot go round it.
    const southOnly = { north: false, south: true, east: false, west: false };
    const r = F.conditionDem(g, n, southOnly, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
    if (F.countUndrained(g, n, southOnly)) fail('test grid: some cells still cannot drain');
    let damCut = 0, damFill = 0;
    for (let i = 0; i < n; i++) { const k = 20 * n + i; if (g[k] < before[k]) damCut++; }
    for (let j = 0; j < 20; j++) for (let i = 0; i < n; i++) if (g[j * n + i] > before[j * n + i] + 0.01) damFill++;
    if (!damCut) fail('test grid: the 3 m dam was not breached');
    if (damFill > n) fail(`test grid: ${damFill} cells behind the dam were filled instead of breached`);
    let lake = 0; for (let j = 40; j < 52; j++) for (let i = 26; i < 38; i++) if (g[j * n + i] > before[j * n + i] + 1) lake++;
    if (lake < 100) fail(`test grid: the 30 m basin was cut away (${lake} of 144 cells filled)`);
    out.testGrid = `dam cut in ${damCut} cells; basin filled in ${lake} of 144 cells; max cut ${r.maxCut.toFixed(2)} m`;
    if (!(F.nextUp32(1) > 1) || F.nextDown32(1) >= 1) fail('nextUp32 / nextDown32 are wrong');

    await t.generate(C.DEFAULT_SEED);
    return out;
  });
}
