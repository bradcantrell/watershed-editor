// The layer's drainage to the groundwater zone follows the topographic index (stage G3, decision 128;
// GROUNDWATER_PATTERN 'index', Scanlon et al. 2000's eq. 10): eq. 5's C per cell goes as tan b / a,
// its mean over the grid kept at GROUNDWATER_C_PER_H, so at the steady start the perched water goes
// as a / tan b and the ground is wetter where the index is high, not the same everywhere (open item 41).
// On Doyles River at 512 from the relaxed steady start:
// 1. the factor on C per cell, cf, has a mean of 1 over the grid (within MEAN_TOL);
// 2. cf times a / tan b (exp of the index) is the same in every cell (within RATIO_TOL of its median);
// 3. the layer's mean deficit falls from each band of topographic index to the next wetter one
//    (BANDS equal bands);
// 4. setGroundwater refuses a pattern it does not know.
export const name = "the layer's drainage to the groundwater zone follows the topographic index";

const MEAN_TOL = 1e-3;    // relative; chosen (float32 sums over 262,144 cells)
const RATIO_TOL = 1e-3;   // relative; chosen (float32 exp and division)
const BANDS = 5;          // as dev/analysis/g3-patterns.mjs

export async function run(page) {
  const r = await page.evaluate(async ({ BANDS }) => {
    const w = window.watershed, C = w.constants, keep = w.state.gridCap;
    let threw = false; try { w.setGroundwater(true, { pattern: 'stripes' }); } catch { threw = true; }
    try {
      w.setGroundwater(true, { pattern: 'index' }); w.state.gridCap = 512;
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: false });
      const S = w.subsurface;
      if (!S.below) return { error: 'no groundwater zone was built' };
      if (S.pattern !== 'index') return { error: `the layer's pattern is ${S.pattern}` };
      const [cf, [, env], d1] = await Promise.all([S.readCFactor(), w.ecology.readSuitability(), S.readDeficit()]);
      const n = cf.length;
      if (!(n > 0) || env.length !== 4 * n || d1.length !== n) return { error: `read ${n} factors, ${env.length / 4} indices, ${d1.length} deficits` };
      let mean = 0; for (const v of cf) mean += v; mean /= n;
      const ratio = new Float64Array(n);
      for (let k = 0; k < n; k++) ratio[k] = cf[k] * Math.exp(Math.min(env[4 * k + 3], 30));
      const sorted = Float64Array.from(ratio).sort(), med = sorted[n >> 1];
      let worst = 0; for (const v of ratio) worst = Math.max(worst, Math.abs(v / med - 1));
      const order = Array.from({ length: n }, (_, k) => k).sort((a, b) => env[4 * a + 3] - env[4 * b + 3]);
      const band = Array(BANDS).fill(0), lo = [];
      for (let b = 0; b < BANDS; b++) {
        const s = Math.floor(b * n / BANDS), e = Math.floor((b + 1) * n / BANDS);
        for (let k = s; k < e; k++) band[b] += d1[order[k]];
        band[b] /= e - s; lo.push(env[4 * order[s] + 3]);
      }
      return { threw, n, mean, worst, band, lo };
    } finally {
      w.setGroundwater(C.GROUNDWATER_ON); w.state.gridCap = keep;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { BANDS });
  if (r.error) throw new Error(r.error);
  if (!r.threw) throw new Error('setGroundwater took an unknown pattern');
  if (!(Math.abs(r.mean - 1) <= MEAN_TOL)) throw new Error(`cf's mean is ${r.mean}, not 1`);
  if (!(r.worst <= RATIO_TOL)) throw new Error(`cf times a / tan b varies by ${r.worst.toExponential(2)} of its median (over ${RATIO_TOL})`);
  const mm = r.band.map((d) => (d * 1000).toFixed(1));
  for (let b = 1; b < r.band.length; b++) if (!(r.band[b] < r.band[b - 1])) throw new Error(`the layer's mean deficit does not fall with the index: ${mm.join(' / ')} mm by band`);
  return {
    cf: `mean ${r.mean.toFixed(5)} over ${r.n} cells; cf a / tan b within ${r.worst.toExponential(1)} of its median`,
    deficitByBand: `${mm.join(' / ')} mm, bands from index ${r.lo.map((x) => x.toFixed(1)).join(' / ')}`,
  };
}
