// The water drains the real Doyles River landscape the way Landlab's flow routing does. Under
// steady uniform rain our flow is compared with Landlab's D8 drainage area on the same grid
// (scenes/rivanna-doyles/landlab-d8.json, made by tools/compare_drainage.py):
// - the share of the rain leaving through each map edge agrees;
// - nearly every Landlab stream cell (draining 0.1 km2 or 1 km2) has one of ours within one cell.
//   Our streams are measured through the channel's cross-section (our channels are several cells
//   wide), and they are wider than D8's one-cell lines, so the reverse share is lower; it is
//   reported and only loosely bounded.
export const name = 'drainage on a real DEM agrees with Landlab';

const SCENE = '/scenes/rivanna-doyles/scene.json';
const RAIN_MM_PER_H = 50;          // chosen, as tools/compare_drainage.py
const WATER_S = 10000;             // s; steady to 0.01 % by 8000 s on this scene
const EDGE_TOLERANCE = 0.01;       // absolute difference in edge share; chosen
const MIN_LANDLAB_NEAR_OURS = 0.95;  // chosen (measured 0.98-0.99)
const MIN_OURS_NEAR_LANDLAB = 0.5;   // chosen (measured 0.68-0.75: our channels are wider)
const WINDOW = 5;                  // cells; cross-section window, as tools/compare_drainage.py

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, water = w.water;
    const ref = await (await fetch(P.SCENE.replace('scene.json', 'landlab-d8.json'))).json();
    await w.newLandscape({ kind: 'scene', scene: P.SCENE });
    const t = w.terrain, N = t.size, dx = t.cellSize, r = P.RAIN_MM_PER_H * 1e-3 / 3600, total = (N * dx) ** 2;
    W.quiet(water);
    water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
    await W.run(water, Math.round(P.WATER_S / water.dt), 1000);
    const ro = await water.readout();
    const F = new Float32Array(await w.renderer.getArrayBufferAsync(water.currentFlux.value));
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });

    const steady = ro.discharge.total / (r * total);
    if (Math.abs(steady - 1) > 0.01) fail(`not steady: outflow ${(steady * 100).toFixed(2)} % of the rain`);
    const shares = {};
    for (const e of ['north', 'south', 'west', 'east']) {
      shares[e] = ro.discharge[e] / (r * total);
      if (Math.abs(shares[e] - ref.edgeShares[e]) > P.EDGE_TOLERANCE) fail(`${e} edge: ${(shares[e] * 100).toFixed(1)} % of the rain, Landlab D8 ${(ref.edgeShares[e] * 100).toFixed(1)} %`);
    }
    // Area draining through each cell (m^2) and through the channel cross-section.
    const a = new Float64Array(N * N);
    for (let k = 0; k < N * N; k++) { let s = 0; for (let c = 0; c < 8; c++) s += F[8 * k + c]; a[k] = s / r; }
    const h = P.WINDOW >> 1, row = new Float64Array(N * N), box = new Float64Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0; for (let o = -h; o <= h; o++) s += a[j * N + Math.min(N - 1, Math.max(0, i + o))]; row[j * N + i] = s; }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0; for (let o = -h; o <= h; o++) s += row[Math.min(N - 1, Math.max(0, j + o)) * N + i]; box[j * N + i] = s; }
    const unpack = (b64) => { const s = atob(b64), m = new Uint8Array(N * N); for (let k = 0; k < N * N; k++) m[k] = (s.charCodeAt(k >> 3) >> (7 - (k & 7))) & 1; return m; };
    const near = (m) => { const o = new Uint8Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (m[j * N + i]) for (let y = Math.max(0, j - 1); y <= Math.min(N - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(N - 1, i + 1); x++) o[y * N + x] = 1; return o; };
    const result = {};
    for (const [th, b64] of Object.entries(ref.streams)) {
      const L = unpack(b64), A = +th * 1e6;
      const ours = new Uint8Array(N * N);
      for (let k = 0; k < N * N; k++) { const cs = box[k] / P.WINDOW; ours[k] = cs >= A && a[k] >= 0.2 * cs ? 1 : 0; }
      const nO = near(ours), nL = near(L);
      let l = 0, ln = 0, o = 0, on = 0;
      for (let k = 0; k < N * N; k++) { if (L[k]) { l++; if (nO[k]) ln++; } if (ours[k]) { o++; if (nL[k]) on++; } }
      if (l < 1000) fail(`the Landlab reference has only ${l} stream cells at ${th} km2`);
      const lr = ln / l, or = on / o;
      if (lr < P.MIN_LANDLAB_NEAR_OURS) fail(`${th} km2: only ${(lr * 100).toFixed(1)} % of Landlab's stream cells have ours within one cell`);
      if (or < P.MIN_OURS_NEAR_LANDLAB) fail(`${th} km2: only ${(or * 100).toFixed(1)} % of our stream cells have Landlab's within one cell`);
      result[`streams${th}km2`] = `Landlab near ours ${(lr * 100).toFixed(1)} %, ours near Landlab ${(or * 100).toFixed(1)} % (${l} and ${o} cells)`;
    }
    return { outflowOverRain: +steady.toFixed(4), edgeShares: Object.entries(shares).map(([k, v]) => `${k} ${(v * 100).toFixed(1)} (Landlab ${(ref.edgeShares[k] * 100).toFixed(1)})`).join(', '), ...result, reference: ref.source };
  }, { SCENE, RAIN_MM_PER_H, WATER_S, EDGE_TOLERANCE, MIN_LANDLAB_NEAR_OURS, MIN_OURS_NEAR_LANDLAB, WINDOW });
}
