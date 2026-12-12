// Stage G3 (open item 41): the layer's drainage to the groundwater zone patterned, measured on Doyles
// River at 512 before one form is chosen. Each variant opens Doyles from the relaxed steady start
// (spun: false; the spun-up state is made with the shipped pattern only), erosion off, the plants
// acting on the water, and runs two storms, each from a fresh start:
//   moderate: MODERATE_MM_PER_H for MODERATE_MIN (25 mm over 5 h, Claude (hub)'s target 1);
//   heavy:    HEAVY_MM_PER_H for HEAVY_MIN (check 41's 40 mm/h, for 600 min as decision 127's measure).
// The cells split into five equal bands by topographic index, ln(a / tan b) (ecology env.w). A cell is
// saturated when the smaller of the two stores' deficits is at most SAT_M. Reported: each band's
// saturated share at the start and the moderate storm's end; when each band is first half saturated
// in the heavy storm, and the spread of those times; the layer's mean deficit by band at the start;
// cf (eq. 5's C over C) by band at the start.
// Not a check. Run (VARIANTS a JSON list of { pattern, dcM }; default all five):
//   node dev/harness.mjs "g3 patterns" --dir=dev/analysis
export const name = 'g3 patterns';

const MODERATE_MM_PER_H = 5, MODERATE_MIN = 300;   // 25 mm over 5 h; Claude (hub)'s target 1
const HEAVY_MM_PER_H = 40, HEAVY_MIN = 600;        // check 41's storm, decision 127's length
const BATCH = 2000;         // water steps between the plants' and the ground's updates (8 min 20 s, as check 41)
const SAT_M = 0.001;        // m; a deficit this small counts as saturated to the surface; chosen (decision 127's measure)
const BANDS = 5;
const DEFAULT_VARIANTS = [
  { pattern: 'none' },
  { pattern: 'ramp', dcM: 0.006 }, { pattern: 'ramp', dcM: 0.038 }, { pattern: 'ramp', dcM: 0.076 },
  { pattern: 'index' },
];

export async function run(page) {
  const out = {};
  const variants = process.env.VARIANTS ? JSON.parse(process.env.VARIANTS) : DEFAULT_VARIANTS;
  for (const v of variants) {
    const r = await page.evaluate(async (P) => {
      const w = window.watershed, C = w.constants, keepCap = w.state.gridCap, q = w.renderer.backend.device.queue;
      w.setGroundwater(true, { pattern: P.v.pattern, dcM: P.v.dcM ?? C.GROUNDWATER_LEAK_DC_M }); w.state.gridCap = 512;
      const open = async () => {
        await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: false });
        if (w.terrain.size !== 512) throw new Error(`Doyles opened at ${w.terrain.size}`);
        if (w.subsurface.pattern !== P.v.pattern) throw new Error(`the layer's pattern is ${w.subsurface.pattern}, not ${P.v.pattern}`);
        w.erosion.setEnabled(false);
      };
      try {
        await open();
        const water = w.water, eco = w.ecology, n = w.terrain.cellCount;
        const [, env] = await eco.readSuitability();
        const order = Array.from({ length: n }, (_, k) => k).sort((a, b) => env[4 * a + 3] - env[4 * b + 3]);
        const band = new Uint8Array(n), edges = [];
        for (let b = 0; b < P.BANDS; b++) { const lo = Math.floor(b * n / P.BANDS), hi = Math.floor((b + 1) * n / P.BANDS); for (let k = lo; k < hi; k++) band[order[k]] = b; edges.push(env[4 * order[lo] + 3]); }
        const per = n / P.BANDS;
        const satShares = async () => {
          const sub = w.subsurface, [d1, d2] = await Promise.all([sub.readDeficit(), sub.below.readDeficit()]);
          const sat = Array(P.BANDS).fill(0), mean1 = Array(P.BANDS).fill(0);
          for (let i = 0; i < n; i++) { if (Math.min(d1[i], d2[i]) <= P.SAT_M) sat[band[i]]++; mean1[band[i]] += d1[i]; }
          return { sat: sat.map((s) => s / per), mean1: mean1.map((s) => s / per) };
        };
        const start = await satShares();
        const cf = await w.subsurface.readCFactor(), cfBand = Array(P.BANDS).fill(0);
        let cfMean = 0; for (let i = 0; i < n; i++) { cfBand[band[i]] += cf[i]; cfMean += cf[i]; }
        const storm = async (mmPerH, minutes, each) => {
          const wt = w.water, eco2 = w.ecology, sub = w.subsurface;
          wt.setRain({ on: true, mmPerH });
          const batches = Math.round(minutes * 60 / (P.BATCH * wt.dt));
          for (let k = 1; k <= batches; k++) {
            wt.step(P.BATCH); eco2.afterWater(P.BATCH * wt.dt, 0); sub.afterWater(P.BATCH * wt.dt); await q.onSubmittedWorkDone();
            if (each) await each(Math.round(k * P.BATCH * wt.dt / 60));
          }
          wt.setRain({ on: false });
        };
        await storm(P.MODERATE_MM_PER_H, P.MODERATE_MIN, null);
        const moderate = await satShares();
        await open();
        const firstSat = Array(P.BANDS).fill(null), trace = [];
        await storm(P.HEAVY_MM_PER_H, P.HEAVY_MIN, async (minutes) => {
          const s = await satShares();
          for (let b = 0; b < P.BANDS; b++) if (firstSat[b] === null && s.sat[b] >= 0.5) firstSat[b] = minutes;
          if (minutes % 50 < 9) trace.push(`${minutes}: ${s.sat.map((x) => Math.round(x * 100)).join('/')}`);
        });
        return { edges, start, moderate, firstSat, trace, cfBand: cfBand.map((s) => s / per), cfMean: cfMean / n };
      } finally {
        w.water.setRain({ on: false });
        w.setGroundwater(C.GROUNDWATER_ON); w.state.gridCap = keepCap;
        await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      }
    }, { v, MODERATE_MM_PER_H, MODERATE_MIN, HEAVY_MM_PER_H, HEAVY_MIN, BATCH, SAT_M, BANDS });
    const pc = (a) => a.map((x) => Math.round(x * 100)).join('/');
    const got = r.firstSat.filter((x) => x !== null);
    const ordered = r.firstSat.every((x, b) => b === 0 || x === null || r.firstSat[b - 1] === null || r.firstSat[b - 1] >= x);
    out[v.pattern + (v.pattern === 'ramp' ? ` Dc ${v.dcM * 1000} mm` : '')] = {
      bands: `index from ${r.edges.map((e) => e.toFixed(1)).join(' / ')}`,
      cf: `cf by band ${r.cfBand.map((x) => x.toPrecision(2)).join(' / ')} (mean ${r.cfMean.toFixed(3)})`,
      startDeficitMm: r.start.mean1.map((x) => (x * 1000).toFixed(1)).join(' / '),
      startSaturatedPct: pc(r.start.sat),
      moderateEndSaturatedPct: pc(r.moderate.sat),
      heavyHalfSaturatedMin: r.firstSat.map((x) => (x === null ? '-' : x)).join(' / '),
      heavySpreadMin: got.length >= 2 ? `${Math.max(...got) - Math.min(...got)} over ${got.length} bands, ${ordered ? 'in index order' : 'not in index order'}` : 'fewer than 2 bands',
      heavyTracePct: r.trace.join('  '),
    };
  }
  return out;
}
