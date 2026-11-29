// Long-term mode against Landlab SPACE on Doyles River over 20,000 years (the run in
// scenes/rivanna-doyles/space-reference.json, made by tools/space_reference.py with the same
// equations, constants, 2 m of soil and 500-year steps). Compared on 4 x 4-cell averages:
// - with D8 routing (as Landlab's run): rank correlation cell by cell, and of the median lowering
//   in bins of drainage area;
// - with the default multiple-flow-direction routing: the same, more loosely;
// - both basin rates inside the 10Be range of the Virginia Blue Ridge, 3.0-16 m/Myr (Duxbury et al. 2015).
export const name = 'long-term mode agrees with Landlab SPACE on Doyles River';

const MIN_CELL_RANK = { d8: 0.95, mfd: 0.85 };    // chosen (measured 0.998 and 0.937 on 4 x 4 blocks)
const MIN_CURVE_RANK = { d8: 0.85, mfd: 0.7 };    // chosen (measured 0.918 and 0.846)
const RATE_RANGE = [3.0, 16];                     // m/Myr; Duxbury et al. 2015

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants, base = '/scenes/rivanna-doyles/';
    const ref = await (await fetch(base + 'space-reference.json')).json();
    const f32 = async (u) => new Float32Array(await (await fetch(base + u)).arrayBuffer());
    const refLow = await f32('space-lowering-256.f32'), refArea = await f32('space-area-256.f32');
    const G = ref.grid;
    const rank = (a) => { const o = Array.from(a.keys()).sort((x, y) => a[x] - a[y]), r = new Float64Array(a.length); o.forEach((k, i) => { r[k] = i; }); return r; };
    const spearman = (a, b) => { const ra = rank(a), rb = rank(b), n = a.length, m = (n - 1) / 2; let s = 0, sa = 0, sb = 0; for (let k = 0; k < n; k++) { s += (ra[k] - m) * (rb[k] - m); sa += (ra[k] - m) ** 2; sb += (rb[k] - m) ** 2; } return s / Math.sqrt(sa * sb); };
    const out = {};
    for (const routing of ['d8', 'mfd']) {
      await w.newLandscape({ kind: 'scene', scene: base + 'scene.json' });
      const t = w.terrain, lt = w.longTerm, e = w.erosion, N = t.size, f = N / G;
      W.quiet(w.water);
      t.setSoil(new Float32Array(N * N).fill(2));
      lt.reset(); lt.setRouting(routing); lt.setStepYears(ref.dt_years);
      for (let s = 0; s < ref.run_years / ref.dt_years; s += 10) { lt.step(10); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
      e.creep(0, { flushAll: true });
      const z = await t.readChange();
      lt.reset(); W.restore(w);
      const low = new Float32Array(G * G);
      let total = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { low[((j / f) | 0) * G + ((i / f) | 0)] -= z[j * N + i] / (f * f); total -= z[j * N + i]; }
      // Interior blocks only (the edges hold base level in both).
      const a = [], b = [], area = [];
      for (let j = 2; j < G - 2; j++) for (let i = 2; i < G - 2; i++) { a.push(low[j * G + i]); b.push(refLow[j * G + i]); area.push(refArea[j * G + i]); }
      const cell = spearman(a, b);
      // Median lowering in bins of drainage area (log), then the rank correlation of the two curves.
      const bins = new Map();
      area.forEach((A, k) => { const key = Math.floor(Math.log10(Math.max(A, 100)) * 4); if (!bins.has(key)) bins.set(key, [[], []]); bins.get(key)[0].push(a[k]); bins.get(key)[1].push(b[k]); });
      const med = (v) => { const s = [...v].sort((x, y) => x - y); return s[s.length >> 1]; };
      const keys = [...bins.keys()].filter((k) => bins.get(k)[0].length >= 20).sort((x, y) => x - y);
      const curve = spearman(keys.map((k) => med(bins.get(k)[0])), keys.map((k) => med(bins.get(k)[1])));
      const rate = total / (N * N) / ref.run_years * 1e6;
      if (!(cell >= P.MIN_CELL_RANK[routing])) fail(`${routing}: cell-by-cell rank correlation ${cell.toFixed(3)} (need ${P.MIN_CELL_RANK[routing]})`);
      if (!(curve >= P.MIN_CURVE_RANK[routing])) fail(`${routing}: lowering against drainage area, rank correlation ${curve.toFixed(3)} (need ${P.MIN_CURVE_RANK[routing]})`);
      if (!(rate >= P.RATE_RANGE[0] && rate <= P.RATE_RANGE[1])) fail(`${routing}: basin lowered ${rate.toFixed(2)} m/Myr, outside the 10Be range ${P.RATE_RANGE.join('-')}`);
      out[routing] = `cell rank ${cell.toFixed(3)}, curve rank ${curve.toFixed(3)} (${keys.length} bins), basin ${rate.toFixed(2)} m/Myr (Landlab ${ref.rate_m_per_Myr.toFixed(2)})`;
    }
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return out;
  }, { MIN_CELL_RANK, MIN_CURVE_RANK, RATE_RANGE });
}
