// The height buffer is filled on the GPU: a flat slab is exactly flat, the
// generated landscape repeats exactly with the same seed, and heights
// uploaded from the CPU read back unchanged.
export const name = 'terrain height buffer';

export async function run(page) {
  return await page.evaluate(async () => {
    const w = window.watershed, C = w.constants;
    const t = w.terrain;
    const fail = (m) => { throw new Error(m); };
    if (t.size !== 1024 || t.cellSize !== 10) fail(`default grid is ${t.size} x ${t.cellSize} m, expected 1024 x 10 m`);

    t.makeFlat();
    const flat = await t.readHeights();
    if (flat.length !== t.cellCount) fail(`read ${flat.length} heights, expected ${t.cellCount}`);
    let bad = 0;
    for (const h of flat) if (h !== C.FLAT_SLAB_HEIGHT_M) bad++;
    if (bad) fail(`flat slab: ${bad} cells differ from ${C.FLAT_SLAB_HEIGHT_M} m`);

    await t.generate(7); const a = await t.readHeights();
    await t.generate(8); const b = await t.readHeights();
    await t.generate(7); const c = await t.readHeights();
    let same = 0, diffs = 0, min = Infinity, max = -Infinity, sum = 0, sum2 = 0, nonFinite = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== c[i]) diffs++;
      if (a[i] === b[i]) same++;
      if (!Number.isFinite(a[i])) nonFinite++;
      min = Math.min(min, a[i]); max = Math.max(max, a[i]); sum += a[i]; sum2 += a[i] * a[i];
    }
    if (nonFinite) fail(`generated: ${nonFinite} non-finite heights`);
    if (diffs) fail(`same seed gave ${diffs} different cells`);
    if (same > a.length * 0.01) fail(`seeds 7 and 8 agree on ${same} cells; seed is not used`);
    const mean = sum / a.length, sd = Math.sqrt(sum2 / a.length - mean * mean);
    if (sd < 20) fail(`generated relief too small: sd ${sd.toFixed(1)} m`);
    if (min < 0 || max > 2000) fail(`generated heights out of range: ${min} .. ${max} m`);
    // South edge (outlet, z = L) should sit lower than the north edge on average.
    const N = t.size; let north = 0, south = 0;
    for (let i = 0; i < N; i++) { north += a[i]; south += a[(N - 1) * N + i]; }
    if (!(south < north)) fail(`south edge (${(south / N).toFixed(0)} m) is not lower than north (${(north / N).toFixed(0)} m)`);

    // Upload from the CPU and read back.
    const up = new Float32Array(t.cellCount);
    for (let i = 0; i < up.length; i++) up[i] = (i % 977) * 0.25 - 50;
    t.setHeights(up);
    w.frame(1 / 60);   // the upload happens when the buffer is next used
    const back = await t.readHeights();
    let ub = 0; for (let i = 0; i < up.length; i++) if (back[i] !== up[i]) ub++;
    if (ub) fail(`upload: ${ub} cells read back differently`);

    await t.generate(C.DEFAULT_SEED);   // put back the start landscape
    return { generatedSeed7: `${min.toFixed(1)} .. ${max.toFixed(1)} m, mean ${mean.toFixed(1)}, sd ${sd.toFixed(1)}`,
             northEdgeMean: +(north / N).toFixed(1), southEdgeMean: +(south / N).toFixed(1) };
  });
}
