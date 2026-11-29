// Raise, lower, smooth and flatten change the ground inside the brush by the
// amounts the formulas say, and leave every cell outside the brush untouched.
export const name = 'sculpt brushes';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail, brushWeight, cellDistance, pickDown, sampleHeight, stats, rng } = await import('/dev/lib/helpers.js');
    const w = window.watershed, t = w.terrain, C = w.constants;
    const N = t.size, dx = t.cellSize, R = 300, cx = 5000, cz = 5000, dt = 1 / 30, steps = 30, s = 0.5;
    const keep = { ...t.brush };
    const out = {};
    t.setBrush({ radius: R, strength: s });
    const outsideUnchanged = (before, after, label) => {
      let moved = 0, inside = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const k = j * N + i;
        if (cellDistance(i, j, dx, cx, cz) >= R) { if (after[k] !== before[k]) moved++; } else inside++;
      }
      if (moved) fail(`${label}: ${moved} cells outside the brush changed`);
      if (!inside) fail(`${label}: no cells inside the brush`);
    };

    // Raise: every cell rises by weight x rate x time.
    t.makeFlat();
    const flat = await t.readHeights();
    const p = await pickDown(t, cx, cz);
    if (!p.hit) fail('could not pick the brush centre');
    for (let n = 0; n < steps; n++) t.applyBrush('raise', dt);
    const raised = await t.readHeights();
    outsideUnchanged(flat, raised, 'raise');
    const perStep = s * C.BRUSH_MAX_RAISE_RATE_M_PER_S * dt;
    let worst = 0, vol = 0, volExpected = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const wgt = brushWeight(cellDistance(i, j, dx, cx, cz), R);
      const k = j * N + i;
      worst = Math.max(worst, Math.abs(raised[k] - (flat[k] + wgt * perStep * steps)));
      vol += (raised[k] - flat[k]) * dx * dx;
      volExpected += wgt * perStep * steps * dx * dx;
    }
    if (worst > 1e-3) fail(`raise: worst cell off by ${worst} m`);
    const centre = (cz / dx) * N + cx / dx;
    out.raiseCentreRise_m = +(raised[centre] - flat[centre]).toFixed(3);
    out.raiseExpectedAtCentre_m = perStep * steps;
    out.raiseVolume_m3 = Math.round(vol);
    out.raiseVolumeExpected_m3 = Math.round(volExpected);
    out.raiseWorstCell_m = +worst.toExponential(2);

    // Lowering by the same amount puts it back.
    for (let n = 0; n < steps; n++) t.applyBrush('lower', dt);
    const lowered = await t.readHeights();
    let back = 0;
    for (let k = 0; k < lowered.length; k++) back = Math.max(back, Math.abs(lowered[k] - flat[k]));
    if (back > 1e-3) fail(`raise then lower: worst cell ${back} m from the start`);
    out.raiseThenLowerWorst_m = +back.toExponential(2);

    // Smooth: noise inside the brush calms down; nothing outside moves.
    const r = rng(42), noisy = new Float32Array(N * N);
    for (let k = 0; k < noisy.length; k++) noisy[k] = 100 + (r() - 0.5) * 10;
    t.setHeights(noisy);
    for (let n = 0; n < steps; n++) t.applyBrush('smooth', dt);
    const smooth = await t.readHeights();
    outsideUnchanged(noisy, smooth, 'smooth');
    const core = (a) => {
      const v = [];
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (cellDistance(i, j, dx, cx, cz) < R / 2) v.push(a[j * N + i]);
      return v;
    };
    const sd0 = stats(core(noisy)).sd, sd1 = stats(core(smooth)).sd;
    if (!(sd1 < sd0 * 0.3)) fail(`smooth: roughness in the brush core only fell from ${sd0.toFixed(2)} to ${sd1.toFixed(2)} m`);
    let dv = 0;
    for (let k = 0; k < N * N; k++) dv += smooth[k] - noisy[k];
    out.smoothRoughness_m = `${sd0.toFixed(2)} -> ${sd1.toFixed(2)}`;
    out.smoothVolumeChange_m3 = Math.round(dv * dx * dx);

    // Flatten: the target is the height under the brush when the stroke starts.
    await t.generate(5);
    const hills = await t.readHeights();
    const q = await pickDown(t, cx, cz);
    t.beginStroke();
    const target = await t.readFlattenTarget();
    const expectTarget = sampleHeight(hills, N, dx, q.x, q.z);
    if (Math.abs(target - expectTarget) > 0.01) fail(`flatten target ${target} m, surface there is ${expectTarget} m`);
    t.setBrush({ strength: 1 });
    for (let n = 0; n < 60; n++) t.applyBrush('flatten', dt);
    const flattened = await t.readHeights();
    outsideUnchanged(hills, flattened, 'flatten');
    let worstCore = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (cellDistance(i, j, dx, cx, cz) < R / 4) worstCore = Math.max(worstCore, Math.abs(flattened[j * N + i] - target));
    }
    if (worstCore > 0.05) fail(`flatten: core still ${worstCore} m from the target`);
    out.flattenTarget_m = +target.toFixed(2);
    out.flattenCoreWorst_m = +worstCore.toExponential(2);

    t.setBrush(keep);
    await t.generate(C.DEFAULT_SEED);
    return out;
  });
}
