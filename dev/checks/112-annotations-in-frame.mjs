// The annotations stay inside a tall frame (V2b of decision 125: in the 1080 x 1920 reel a callout and
// a caption ran off it). On 1080 x 1920, at a film's type scale:
// - a set drawn by hand: callouts anchored at the right edge, the top and the bottom, names near the
//   edges, a long caption, the clock and the credit: every box placed lies inside the frame, every
//   callout drawn, the caption wrapped to more than one line;
// - the page's own (Doyles River in the cyanotype, its flow callout, in 3D): every box inside.
export const name = 'annotations stay inside a tall frame: callouts flip, captions wrap';
const W = 1080, H = 1920;        // px, the reel's frame
const TYPE = 1.8, CAPTION = 2.5; // the video's scales (Claude (hub))

export async function run(page) {
  const r = await page.evaluate(async ({ W, H, TYPE, CAPTION }) => {
    const { drawAnnotations } = await import('/view/annotations.js');
    const w = window.watershed, v = w.view, st = w.state, keep = { gridCap: st.gridCap, mode: v.mode };
    const canvas = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c.getContext('2d'); };
    const at = (x, y) => [x, 0, y];   // the projection below is the identity on x and z
    const byHand = drawAnnotations(canvas(), W, H, {
      style: 'cyanotype', project: (p) => [p[0], p[2]], typeScale: TYPE, captionScale: CAPTION,
      callouts: [{ text: '0.03 m³/s, about a fifth of normal', at: at(W - 30, H / 2) }, { text: 'the leaf, 6 h 33 min and 3.6 km so far', at: at(W - 40, 40) },
        { text: '55 m³/s, 272 times normal, a flood', at: at(W / 2, H - 30) }],
      labels: [{ text: 'Pasture Fence Mountain', tier: 'minor', at: at(W - 60, 300) }, { text: 'Wildcat Hollow', tier: 'region', marker: false, at: at(40, 900) }],
      caption: { text: 'Rain falls on the Blue Ridge and runs down to Doyles River, a long way below the ridge', alpha: 1 },
      clock: '16 JULY, 06:13', credit: 'Names from GNIS and NHDPlus HR, ground from 3DEP (USGS)', metresPerPixel: 2, north: 0, frame: true,
    });
    const out = { byHand: { boxes: byHand.boxes, callouts: byHand.callouts, lines: byHand.captionLines } };
    st.gridCap = 512;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      w.water.step(200); await w.renderer.backend.device.queue.onSubmittedWorkDone();
      await w.setMapLook('cyanotype');
      w.setView('orbit');
      const L = w.terrain.extent, main = st.streamNames[0], mid = main.path.reduce((b, p) => (Math.hypot(p[0] - L / 2, p[2] - L / 2) < Math.hypot(b[0] - L / 2, b[2] - L / 2) ? p : b));   // the main stem nearest the view's centre
      await w.setFlowCallout([mid[0], mid[2]]);
      const d = w.drawLookAnnotations(canvas(), W, H, { clock: true, caption: { text: 'The water from the whole valley gathers in Doyles River on its way out', alpha: 1 }, typeScale: TYPE, captionScale: CAPTION });
      out.page = { boxes: d.boxes, callouts: d.callouts, lines: d.captionLines };
    } finally {
      st.flowCallout = null;
      await w.setMapLook('');
      w.setView(keep.mode);
      st.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    return out;
  }, { W, H, TYPE, CAPTION });
  const problems = [];
  for (const [which, d] of Object.entries(r)) {
    const out = d.boxes.filter((b) => b.x0 < -0.5 || b.y0 < -0.5 || b.x1 > W + 0.5 || b.y1 > H + 0.5);
    if (out.length) problems.push(`${which}: ${out.length} of ${d.boxes.length} boxes cross the frame, e.g. ${JSON.stringify(out[0])}`);
    if (!(d.lines >= 2)) problems.push(`${which}: the caption drew ${d.lines} line(s)`);
  }
  if (r.byHand.callouts !== 3) problems.push(`by hand ${r.byHand.callouts} of 3 callouts drawn`);
  if (!(r.page.callouts >= 1)) problems.push('the page drew no callout');
  if (problems.length) throw new Error(problems.join('; '));
  return { byHand: `${r.byHand.boxes.length} boxes inside, ${r.byHand.callouts} callouts, caption in ${r.byHand.lines} lines`, page: `${r.page.boxes.length} boxes inside, ${r.page.callouts} callouts, caption in ${r.page.lines} lines` };
}
