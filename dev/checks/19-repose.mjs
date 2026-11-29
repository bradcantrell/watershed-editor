// A slope steeper than the angle of repose slumps back to it: a ridge of
// loose soil with 50 degree sides relaxes until no step between
// neighbours is steeper than tan(33 degrees) x dx, without gaining or
// losing ground. The same ridge in bare rock does not move.
export const name = 'steep loose slopes slump to the angle of repose';

const SIDE_SLOPE = 1.2;          // m/m (50 degrees); chosen, well above repose
const ITERATIONS = 6000;         // chosen
const TOLERANCE = 0.05;          // fraction of the repose step left over; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, e = w.erosion, N = t.size, dx = t.cellSize, L = t.extent, C = w.constants;
    const drop = Math.tan(C.REPOSE_ANGLE_DEG * Math.PI / 180) * dx;
    const ridge = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) ridge[j * N + i] = 100 + Math.max(0, 300 - P.SIDE_SLOPE * Math.abs((i + 0.5) * dx - L / 2));
    const steepest = (g) => {
      let m = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N - 1; i++) m = Math.max(m, Math.abs(g[j * N + i + 1] - g[j * N + i]));
      return m;
    };
    W.quiet(w.water);

    // Loose soil all the way down.
    t.setHeights(ridge);
    t.setSoil(new Float32Array(N * N).fill(1000));
    const before = steepest(await t.readGround());
    if (!(before > drop * 1.5)) fail(`test ridge is not steeper than repose (${before} m per cell, repose ${drop})`);
    e.slumpOnly(P.ITERATIONS);
    const g = await t.readGround(), z = await t.readChange();
    const after = steepest(g);
    let sum = 0, gross = 0; for (const v of z) { sum += v; gross += Math.abs(v); }
    if (after > drop * (1 + P.TOLERANCE)) fail(`steepest step still ${after.toFixed(2)} m per cell; repose is ${drop.toFixed(2)}`);
    if (!(gross > 0)) fail('nothing moved');
    if (Math.abs(sum) / gross > 1e-5) fail(`slumping gained or lost ground: ${sum * dx * dx} m3 of ${gross * dx * dx} moved`);

    // Bare rock at 50 degrees: below the rock failure angle, so it stands.
    t.setHeights(ridge);
    t.setSoil(new Float32Array(N * N));
    e.slumpOnly(200);
    const zr = await t.readChange();
    let moved = 0; for (const v of zr) if (v !== 0) moved++;
    if (moved) fail(`bare rock at 50 degrees slumped in ${moved} cells`);

    // A bare rock cliff steeper than the failure angle falls back to it, and the fallen rock lies as soil.
    const rockDrop = Math.tan(C.ROCK_FAILURE_ANGLE_DEG * Math.PI / 180) * dx;
    const cliff = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) cliff[j * N + i] = 100 + ((i + 0.5) * dx < L / 2 ? 200 : 0);
    t.setHeights(cliff);
    t.setSoil(new Float32Array(N * N));
    e.slumpOnly(P.ITERATIONS);
    const gc = await t.readGround(), sc = await t.readSoil(), zc = await t.readChange();
    const cliffAfter = steepest(gc);
    let talus = 0, sumC = 0, grossC = 0; for (const v of sc) talus += v; for (const v of zc) { sumC += v; grossC += Math.abs(v); }
    if (cliffAfter > rockDrop * (1 + P.TOLERANCE)) fail(`rock cliff still ${cliffAfter.toFixed(1)} m per cell; failure angle step is ${rockDrop.toFixed(1)}`);
    if (!(talus > 0)) fail('fallen rock did not become soil');
    if (Math.abs(sumC) / grossC > 1e-5) fail('rock fall gained or lost ground');

    W.restore(w);
    await t.generate(C.DEFAULT_SEED);
    return {
      steepestBefore_m_per_cell: +before.toFixed(2), steepestAfter_m_per_cell: +after.toFixed(3), reposeStep_m: +drop.toFixed(3),
      groundMoved_m3: Math.round(gross * dx * dx), netChangeFraction: +(Math.abs(sum) / gross).toExponential(2), rock50degCellsMoved: moved,
      rockCliff: `200 m step -> steepest ${cliffAfter.toFixed(2)} m per cell (failure step ${rockDrop.toFixed(2)}), talus ${Math.round(talus * dx * dx)} m3`,
    };
  }, { SIDE_SLOPE, ITERATIONS, TOLERANCE });
}
