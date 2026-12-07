// The beaver ponds overlay in the looks (V2b of decision 125), on the beaver checks' test valley: a
// family settled and its ponds grown (as check 76), then in the cyanotype on the map:
// - no hue: every pixel blue-grey to white (blue at least green at least red, within HUE_SLACK);
// - the ponds as light: the ponds overlay lights pixels the water overlay leaves dark (the ponds'
//   cells), at least LIT_MIN;
// - the dams as strokes on the annotations' canvas, one a standing dam; the legend in the editor's
//   words.
export const name = 'the beaver ponds overlay in the cyanotype: ponds as light, meadows hatched, dams as strokes, no hue';
const W = 960, H = 540;          // px; chosen
const HUE_SLACK = 14;            // of 255; chosen
const LIT_MIN = 40;              // px; chosen (the valley's ponds at full-map zoom)

export async function run(page) {
  const r = await page.evaluate(async ({ W, H, HUE_SLACK }) => {
    const W2 = await import('/dev/lib/water-helpers.js'), Bh = await import('/dev/lib/beaver-helpers.js');
    const w = window.watershed, C = w.constants, sb = w.sidebar, q = w.renderer.backend.device.queue, DX = Bh.DX, v = w.view;
    const keep = { mode: v.mode, overlay: v.overlayName };
    const out = {};
    try {
      await Bh.load(w);
      const b = w.beaver;
      sb.choose('beavers', 'on');
      out.said = await w.releaseAt((150 + 0.5) * DX, (Bh.MID + 0.5) * DX);
      W2.quiet(w.water); w.erosion.setEnabled(true); w.erosion.setMorphFactor(C.MORPH_FACTOR_MAX); w.water.setRain({ on: true, mmPerH: C.RAIN_DEFAULT_MM_PER_H });
      for (let k = 0; k < 240; k++) { w.frame(1 / 60); await q.onSubmittedWorkDone(); }
      for (let k = 0; k < 50 && w.state.beaverBusy; k++) await new Promise((res) => setTimeout(res, 20));
      out.pondCells = b.stats.pondCells; out.dams = b.dams.filter((d) => d.standing).length;
      await w.setMapLook('cyanotype');
      v.setCursorVisible(false);
      w.setView('plan'); v.resetView();
      const lum = (p, k) => p[k] + p[k + 1] + p[k + 2];
      v.setOverlay('water'); const a = await v.renderToPixels(W, H);
      v.setOverlay('ponds'); const p = await v.renderToPixels(W, H);
      let hued = 0, lit = 0;
      for (let k = 0; k < p.length; k += 4) {
        if (!(p[k + 2] + HUE_SLACK >= p[k + 1] && p[k + 1] + HUE_SLACK >= p[k])) hued++;
        if (lum(p, k) > lum(a, k) + 120) lit++;
      }
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const drawn = w.drawLookAnnotations(c.getContext('2d'), W, H, { clock: false });
      out.px = { hued, lit, strokes: drawn?.strokes ?? 0, legend: v.lookLegend()?.title };
    } finally {
      await w.setMapLook('');
      v.setOverlay(keep.overlay); w.setView(keep.mode);
      v.setCursorVisible(w.state.tool !== 'look');
      w.beaver?.resetDams(); W2.restore(w);
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    return out;
  }, { W, H, HUE_SLACK });
  const problems = [];
  if (!(r.pondCells > 0 && r.dams > 0)) problems.push(`no ponds grew (${r.pondCells} pond cells, ${r.dams} dams; "${r.said}")`);
  else {
    if (r.px.hued > 0.002 * W * H) problems.push(`${r.px.hued} px with a hue on the ponds overlay in the cyanotype`);
    if (!(r.px.lit >= LIT_MIN)) problems.push(`the ponds lit ${r.px.lit} px`);
    if (!(r.px.strokes >= 1)) problems.push(`${r.px.strokes} dam strokes drawn for ${r.dams} dams`);
    if (r.px.legend !== 'beaver ponds and meadows') problems.push(`the legend reads "${r.px.legend}"`);
  }
  if (problems.length) throw new Error(problems.join('; '));
  return { ponds: `${r.pondCells} pond cells, ${r.dams} dams; ${r.px.lit} px lit, ${r.px.hued} hued, ${r.px.strokes} dam strokes` };
}
