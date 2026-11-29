// The terrain mesh takes its heights from the GPU buffer: a bump written
// into the buffer shows up in the picture where it was put, and nowhere else.
export const name = 'terrain is drawn from the height buffer';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, t = w.terrain, v = w.view;
    const keepMode = v.mode, keepPlants = v.plantsOn.value;
    v.setPlants(false);   // this check is about heights: the plant cover colours stay off
    const W = 400, Hpx = 400, L = t.extent, N = t.size, dx = t.cellSize;
    w.setView('plan');
    v.setCursorVisible(false);

    t.makeFlat();
    const flat = await v.renderToPixels(W, Hpx);

    // Interior of a flat slab: one colour everywhere.
    const half = L / 2 * 1.04;
    const toPx = (x, z) => [Math.round((x - L / 2) / (2 * half) * W + W / 2), Math.round((z - L / 2) / (2 * half) * Hpx + Hpx / 2)];
    const [ax, ay] = toPx(200, 200), [bx, by] = toPx(L - 200, L - 200);
    const k0 = (ay * W + ax) * 4, ref = [flat[k0], flat[k0 + 1], flat[k0 + 2]];
    let nonUniform = 0;
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) {
      const k = (y * W + x) * 4;
      if (flat[k] !== ref[0] || flat[k + 1] !== ref[1] || flat[k + 2] !== ref[2]) nonUniform++;
    }
    if (nonUniform) fail(`flat slab drew ${nonUniform} pixels of a different colour`);

    // A Gaussian bump at (3000 m, 6000 m).
    const bxm = 3000, bzm = 6000, sigma = 500, amp = 150;
    const h = new Float32Array(N * N).fill(w.constants.FLAT_SLAB_HEIGHT_M);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const r2 = ((i + 0.5) * dx - bxm) ** 2 + ((j + 0.5) * dx - bzm) ** 2;
      h[j * N + i] += amp * Math.exp(-r2 / (2 * sigma * sigma));
    }
    t.setHeights(h);
    const bump = await v.renderToPixels(W, Hpx);

    const diffAt = (xm, zm, r) => {
      const [cx, cy] = toPx(xm, zm); let s = 0, n = 0;
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        const k = (y * W + x) * 4;
        s += Math.abs(bump[k] - flat[k]) + Math.abs(bump[k + 1] - flat[k + 1]) + Math.abs(bump[k + 2] - flat[k + 2]); n++;
      }
      return s / n;
    };
    // Flanks of the bump face toward or away from the sun, so they change.
    const flankNW = diffAt(bxm - sigma * 0.7, bzm - sigma * 0.7, 2), flankSE = diffAt(bxm + sigma * 0.7, bzm + sigma * 0.7, 2);
    const far = diffAt(8500, 1500, 6);
    if (flankNW < 10 || flankSE < 10) fail(`bump flanks barely changed: NW ${flankNW.toFixed(1)}, SE ${flankSE.toFixed(1)} (levels)`);
    if (far !== 0) fail(`a region 6 km from the bump changed by ${far.toFixed(2)} levels`);

    // The 3D view changes too.
    w.setView('orbit');
    t.makeFlat();
    const o1 = await v.renderToPixels(W, Hpx);
    t.setHeights(h);
    const o2 = await v.renderToPixels(W, Hpx);
    let changed = 0;
    for (let k = 0; k < o1.length; k += 4) if (o1[k] !== o2[k] || o1[k + 1] !== o2[k + 1] || o1[k + 2] !== o2[k + 2]) changed++;
    if (changed < 200) fail(`3D view: only ${changed} pixels changed for a 150 m bump`);

    w.setView(keepMode);
    v.setPlants(keepPlants > 0.5);
    v.setCursorVisible(w.state.tool !== 'look');
    await t.generate(w.constants.DEFAULT_SEED);
    return { flankChangeNW: +flankNW.toFixed(1), flankChangeSE: +flankSE.toFixed(1), farChange: far, orbitPixelsChanged: changed };
  });
}
