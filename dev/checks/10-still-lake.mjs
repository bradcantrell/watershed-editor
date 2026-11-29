// A still lake stays still: water in a bowl with a level surface, no rain,
// no soaking in, no evaporation. After 1000 s of water time the surface is
// still level, nothing moves and no water is gained or lost.
export const name = 'still lake stays still';

const SURFACE_TOLERANCE_M = 1e-3;     // chosen; float32 heights near 300 m resolve ~3e-5 m
const SPEED_TOLERANCE_M_PER_S = 1e-3; // chosen

export async function run(page) {
  return await page.evaluate(async ({ SURFACE_TOLERANCE_M, SPEED_TOLERANCE_M_PER_S }) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, N = t.size, dx = t.cellSize, L = t.extent;
    W.quiet(water);

    // Bowl: 100 m at the centre, rising with the square of the distance.
    const bed = new Float32Array(N * N), depth = new Float32Array(N * N), level = 300;
    let wet = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const r = Math.hypot((i + 0.5) * dx - L / 2, (j + 0.5) * dx - L / 2);
      const z = 100 + 400 * (r / (L / 2)) ** 2;
      bed[j * N + i] = z;
      if (z < level) { depth[j * N + i] = Math.fround(level - Math.fround(z)); wet++; }
    }
    t.setHeights(bed);
    water.setDepth(depth);
    const before = await W.totals(water);
    await W.run(water, 4000);
    const [d, v] = await Promise.all([water.readDepth(), water.readVelocity()]);
    const after = await W.totals(water);

    let worstSurface = 0, worstSpeed = 0, wetAfter = 0;
    for (let k = 0; k < N * N; k++) {
      if (d[k] > 0) { wetAfter++; worstSurface = Math.max(worstSurface, Math.abs(bed[k] + d[k] - level)); }
      worstSpeed = Math.max(worstSpeed, Math.hypot(v[2 * k], v[2 * k + 1]));
    }
    if (wet < 1000) fail(`only ${wet} wet cells; the lake was not made`);
    if (wetAfter !== wet) fail(`the lake's shore moved: ${wet} wet cells before, ${wetAfter} after`);
    if (worstSurface > SURFACE_TOLERANCE_M) fail(`surface moved by up to ${worstSurface} m`);
    if (worstSpeed > SPEED_TOLERANCE_M_PER_S) fail(`water moves at up to ${worstSpeed} m/s`);
    const dv = Math.abs(after.stored - before.stored) / before.stored;
    if (dv > 1e-6) fail(`lake volume changed by ${(dv * 100).toExponential(2)} %`);

    W.restore(w);
    await t.generate(w.constants.DEFAULT_SEED);
    return { wetCells: wet, waterTime_s: 4000 * water.dt, worstSurfaceMove_m: +worstSurface.toExponential(2), worstSpeed_m_per_s: +worstSpeed.toExponential(2), volumeChangeFraction: +dv.toExponential(2) };
  }, { SURFACE_TOLERANCE_M, SPEED_TOLERANCE_M_PER_S });
}
