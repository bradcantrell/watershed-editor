// The plants with the groundwater zone (decision 123; Claude (hub)'s option (i)): they read the
// wetter of the two stores' wetness, so at the steady start the cover is close to the page's
// without the zone. On the generated hills and on Doyles River at 512, plants from suitability (each
// place's best-suited community, which follows the wetness), the cover at the steady start with the
// zone and without:
// 1. the share of the cover that differs, sum over communities |a_on - a_off| / 2 averaged over the
//    cells, is under MAX_DIFF;
// 2. the share of cells whose best-suited community changes is reported.
export const name = 'with the groundwater zone the plants start as without it, within a small margin';

const MAX_DIFF = 0.05;   // share of the cover; chosen (to be reported, the hub's "small margin")
const PLACES = [['the generated hills', { kind: 'generated' }], ['Doyles River at 512', { kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: false }]];

export async function run(page) {
  const out = {};
  for (const [label, spec] of PLACES) {
    const r = await page.evaluate(async ({ spec }) => {
      const w = window.watershed, C = w.constants, keep = w.state.gridCap, res = {};
      const at = async (on) => {
        w.setGroundwater(on);
        await w.newLandscape({ ...spec, seed: spec.kind === 'generated' ? C.DEFAULT_SEED : undefined, plants: 'suitability' });
        if (!!w.subsurface.below !== on) throw new Error(`the zone was ${on ? 'not ' : ''}built`);
        const { a, w: wl } = await w.ecology.readCover();
        return { a: Array.from(a), w: Array.from(wl) };
      };
      try {
        w.state.gridCap = 512;
        const off = await at(false), on = await at(true), n = off.w.length;
        let diff = 0, flips = 0;
        for (let k = 0; k < n; k++) {
          let d = Math.abs(on.w[k] - off.w[k]), bo = off.w[k], bn = on.w[k], io = 4, iN = 4;
          for (let c = 0; c < 4; c++) {
            d += Math.abs(on.a[4 * k + c] - off.a[4 * k + c]);
            if (off.a[4 * k + c] > bo) { bo = off.a[4 * k + c]; io = c; }
            if (on.a[4 * k + c] > bn) { bn = on.a[4 * k + c]; iN = c; }
          }
          diff += d / 2; if (io !== iN) flips++;
        }
        res.diff = diff / n; res.flips = flips / n; res.n = n;
      } finally {
        w.setGroundwater(C.GROUNDWATER_ON); w.state.gridCap = keep;
        await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      }
      return res;
    }, { spec });
    if (!(r.n > 0)) throw new Error(`${label}: no cover read`);
    if (!(r.diff < MAX_DIFF)) throw new Error(`${label}: with the zone ${(r.diff * 100).toFixed(2)} % of the cover differs at the steady start (over ${MAX_DIFF * 100} %); the leading community changes on ${(r.flips * 100).toFixed(2)} % of cells`);
    out[label] = `${(r.diff * 100).toFixed(2)} % of the cover differs; the leading community changes on ${(r.flips * 100).toFixed(2)} % of ${r.n} cells`;
  }
  return out;
}
