// Cut and fill in the looks as a tint over the shaded ground (V2c of decision 125, Claude (hub)
// 2026-12-07: on the long-term shot the whole hillside went solid magenta, the relief gone). On the
// default landscape's map in the cyanotype, a band of cut and one of fill at full scale, drawn at
// cutfillStrength 0 (the ground alone), 1 and 2:
// - the relief shows through the cut: its pixels' brightness spread at strength 1 at least RELIEF_KEPT
//   of the ground's alone;
// - the cut has a magenta cast (red over green by at least CAST_MIN more than the ground's), and a
//   tint, not a cover: at most CUT_ALPHA_MAX of the way from the ground to the full magenta;
// - the fill is lighter than the ground by at least FILL_LIFT;
// - cutfillStrength works: at 2 the cast is stronger than at 1;
// - the strength, change and look put back.
export const name = 'cut and fill in the cyanotype: a tint over the relief, cutfillStrength';
const W = 960, H = 540;          // px; chosen
const RELIEF_KEPT = 0.4;         // share of the ground's brightness spread left in the cut; chosen
const CAST_MIN = 15;             // of 255; chosen
const CUT_ALPHA_MAX = 0.65;      // of the way to full magenta (the shader's 0.5, with room for the display curve); chosen
const FILL_LIFT = 30;            // of 255; chosen

export async function run(page) {
  const r = await page.evaluate(async ({ W, H }) => {
    const w = window.watershed, v = w.view, q = w.renderer.backend.device.queue;
    const keep = { mode: v.mode, overlay: v.overlayName };
    const out = {};
    const N = w.terrain.size;
    try {
      await w.setMapLook('cyanotype');
      v.setCursorVisible(false);
      w.setView('plan'); v.resetView(); v.setMapWidth(null, W / H);
      v.setOverlay('cutfill');
      const Z = new Float32Array(N * N);
      const cutRows = [0.3, 0.45], fillRows = [0.6, 0.7];
      for (let j = Math.floor(N * cutRows[0]); j < Math.floor(N * cutRows[1]); j++) for (let i = 0; i < N; i++) Z[j * N + i] = -2;
      for (let j = Math.floor(N * fillRows[0]); j < Math.floor(N * fillRows[1]); j++) for (let i = 0; i < N; i++) Z[j * N + i] = 2;
      w.terrain.setChange(Z);
      await q.onSubmittedWorkDone();
      v.setCutFillScale(1, 1);
      const frame = async (k) => { v.setOverlay('cutfill', { cutfillStrength: k }); return v.renderToPixels(W, H); };
      const a = await frame(0), b = await frame(1), c = await frame(2);
      const full = await (async () => { v.setOverlay('cutfill', { cutfillStrength: 100 }); return v.renderToPixels(W, H); })();
      // The bands on screen: the map is the whole landscape fitted to the frame; sample the middle of each
      // band's rows, away from its edges, and the middle half of the columns.
      const cam = v.planCamera, L = w.terrain.extent;
      const toPx = (x, z) => { const p = new (v.orbitCamera.position.constructor)(x, 0, z).project(cam); return [Math.round((p.x + 1) / 2 * W), Math.round((1 - p.y) / 2 * H)]; };
      const rowsOf = (band) => { const y0 = toPx(L / 2, (band[0] + 0.02) * L)[1], y1 = toPx(L / 2, (band[1] - 0.02) * L)[1]; return [Math.min(y0, y1), Math.max(y0, y1)]; };
      const stats = (px, rows) => {
        const lum = [], cast = [];
        const x0 = toPx(0.25 * L, L / 2)[0], x1 = toPx(0.75 * L, L / 2)[0];
        for (let y = Math.max(0, rows[0]); y <= Math.min(H - 1, rows[1]); y++) for (let x = Math.max(0, Math.min(x0, x1)); x <= Math.min(W - 1, Math.max(x0, x1)); x++) {
          const k = (y * W + x) * 4;
          lum.push(0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2]); cast.push(px[k] - px[k + 1]);
        }
        const mean = (s) => s.reduce((t, x) => t + x, 0) / Math.max(1, s.length);
        const m = mean(lum), sd = Math.sqrt(mean(lum.map((x) => (x - m) ** 2)));
        return { n: lum.length, lum: m, sd, cast: mean(cast) };
      };
      const cut = rowsOf(cutRows), fill = rowsOf(fillRows);
      out.cut = { ground: stats(a, cut), one: stats(b, cut), two: stats(c, cut), full: stats(full, cut) };
      out.fill = { ground: stats(a, fill), one: stats(b, fill) };
    } finally {
      v.setCutFillStrength(1);
      w.terrain.setChange(new Float32Array(N * N));
      await w.setMapLook('');
      v.setOverlay(keep.overlay); w.setView(keep.mode);
      v.setCursorVisible(w.state.tool !== 'look');
    }
    return out;
  }, { W, H });
  const problems = [], c = r.cut, f = r.fill;
  if (!(c.ground.n > 1000 && f.ground.n > 1000)) problems.push(`the bands were not found on screen (${c.ground.n} and ${f.ground.n} px)`);
  else {
    if (!(c.ground.sd > 3)) problems.push(`the ground under the cut shows no relief to keep (spread ${c.ground.sd.toFixed(1)})`);
    if (!(c.one.sd >= RELIEF_KEPT * c.ground.sd)) problems.push(`the cut hides the relief: spread ${c.one.sd.toFixed(1)} against the ground's ${c.ground.sd.toFixed(1)}`);
    if (!(c.one.cast - c.ground.cast >= CAST_MIN)) problems.push(`the cut's magenta cast is ${(c.one.cast - c.ground.cast).toFixed(1)} over the ground's`);
    const share = (c.one.cast - c.ground.cast) / Math.max(1e-6, c.full.cast - c.ground.cast);
    if (!(share <= CUT_ALPHA_MAX)) problems.push(`the cut is ${(share * 100).toFixed(0)} % of the way to full magenta, a cover not a tint`);
    if (!(c.two.cast > c.one.cast + 5)) problems.push(`cutfillStrength 2 casts ${c.two.cast.toFixed(1)}, not more than 1's ${c.one.cast.toFixed(1)}`);
    if (!(f.one.lum - f.ground.lum >= FILL_LIFT)) problems.push(`the fill lifts the ground by ${(f.one.lum - f.ground.lum).toFixed(1)}`);
  }
  if (problems.length) throw new Error(problems.join('; '));
  const share = (c.one.cast - c.ground.cast) / (c.full.cast - c.ground.cast);
  return { tint: `cut: spread ${c.one.sd.toFixed(1)} of the ground's ${c.ground.sd.toFixed(1)}, cast +${(c.one.cast - c.ground.cast).toFixed(1)} (${(share * 100).toFixed(0)} % of full), at 2 +${(c.two.cast - c.ground.cast).toFixed(1)}; fill +${(f.one.lum - f.ground.lum).toFixed(1)} brighter` };
}
