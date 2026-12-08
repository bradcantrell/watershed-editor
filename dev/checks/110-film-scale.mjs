// Stage V2 of decision 125, from the draft 4 stills:
// - a map's width: setMapWidth gives the frame the width asked (render_movie's widthKm) within
//   WIDTH_TOL, in the editor's colours and in a look (a look's cover fit made the films' maps half as
//   wide); render_movie uses it;
// - a film's type: typeScale makes the labels' and the caption's ink larger (about the square of the
//   scale), captionScale the caption's alone;
// - the leaf's marker: leafMarkerScale raises its least size on screen;
// - cut and fill in the cyanotype: the change as light, cut magenta, fill pale (a tint since V2c), no green;
// - bare ground in the cyanotype: a cleared patch reads lighter than the vegetated ground round it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = "films: the map's width as asked, larger type and leaf, cut/fill and bare ground in the cyanotype";
const W = 960, H = 540;          // px; chosen
const WIDTH_TOL = 0.05;          // chosen (Claude (hub))

export async function run(page) {
  const src = await fs.readFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'render_movie.mjs'), 'utf8');
  const r = await page.evaluate(async ({ W, H }) => {
    const w = window.watershed, v = w.view, st = w.state, keep = { gridCap: st.gridCap, mode: v.mode, overlay: v.overlayName };
    const { drawAnnotations } = await import('/view/annotations.js');
    const { pickDown } = await import('/dev/lib/helpers.js');
    const q = w.renderer.backend.device.queue;
    const out = {};
    // Type: the ink of a caption and a label, at scale 1 and 2.
    const ink = (opts) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
      drawAnnotations(g, W, H, { style: 'cyanotype', project: () => [W / 2, H / 2], labels: [{ text: 'BLACKROCK', tier: 'minor', at: [0, 0, 0] }], caption: { text: 'a caption', alpha: 1 }, ...opts });
      const d = g.getImageData(0, 0, W, H).data; let n = 0; for (let k = 3; k < d.length; k += 4) if (d[k] > 0) n++; return n; };
    out.type = { one: ink({}), two: ink({ typeScale: 2 }), capOnly: ink({ captionScale: 2 }) };
    st.gridCap = 512;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      v.setCursorVisible(false);
      w.setView('plan');
      out.width = {};
      for (const look of ['', 'cyanotype']) {
        await w.setMapLook(look);
        const shown = v.setMapWidth(3500, W / H);
        v._fitCameras(W / H);
        out.width[look || 'colour'] = { shown, scaleBar: v.mapMetresPerPixel(W) * W };
      }
      // The leaf's marker at scale 1 and 3 (its least size on screen, seen from far).
      const L = w.terrain.extent, g = await w.terrain.readGround(), N = w.terrain.size, dx = w.terrain.cellSize;
      const path = Array.from({ length: 11 }, (_, k) => { const x = L * (0.3 + 0.04 * k), z = L / 2; return { x, y: g[Math.floor(z / dx) * N + Math.floor(x / dx)], z, t: k * 60 }; });
      v.setMapWidth(null, W / H);
      v.setLeafPaths(path); v.setLeafProgress(0.5);
      v._sizeLeafMarker(W, H); const m1 = v.leafMarker.scale.x;
      v.leafMarkerScale = 3; v._sizeLeafMarker(W, H); const m3 = v.leafMarker.scale.x;
      v.leafMarkerScale = 1; v.setLeafPaths(null);
      out.marker = { m1, m3 };
      // Bare ground: clear a patch, the plan view's mean there before and after.
      v.setOverlay('water');
      const patch = async () => { const px = await v.renderToPixels(W, H); let s = 0, n = 0; for (let y = H / 2 - 20; y < H / 2 + 20; y++) for (let x = W / 2 - 20; x < W / 2 + 20; x++) { const k = 4 * (y * W + x); s += px[k] + px[k + 1] + px[k + 2]; n++; } return s / n / 3; };
      v.planCamera.position.set(L / 2, 100000, L / 2); v.planControls.target.set(L / 2, 0, L / 2); v.planCamera.lookAt(L / 2, 0, L / 2);
      v.setMapWidth(2000, W / H);
      const before = await patch();
      w.setBrush({ radius: 300, strength: 1 });
      await pickDown(w.terrain, L / 2, L / 2);
      for (let s = 0; s < 240; s++) w.ecology.applyBrush('clear', 0, 1 / 60);
      await q.onSubmittedWorkDone();
      const after = await patch();
      out.bare = { before, after };
      // Cut and fill: a band of cut (2 m) and one of fill across the middle (the change as a saved
      // scene sets it); the cut/fill overlay in the cyanotype.
      v.setMapWidth(null, W / H);
      v.setOverlay('cutfill');
      const Z = new Float32Array(N * N);
      for (let j = Math.floor(N * 0.4); j < Math.floor(N * 0.45); j++) for (let i = 0; i < N; i++) Z[j * N + i] = -2;
      for (let j = Math.floor(N * 0.55); j < Math.floor(N * 0.6); j++) for (let i = 0; i < N; i++) Z[j * N + i] = 2;
      w.terrain.setChange(Z);
      await q.onSubmittedWorkDone();
      v.setCutFillScale(1, 1);
      const cf = await v.renderToPixels(W, H);
      let mag = 0, white = 0, green = 0;
      for (let k = 0; k < cf.length; k += 4) {
        const R = cf[k], G = cf[k + 1], B = cf[k + 2];
        if (R > 120 && B > 80 && G < 0.6 * R) mag++;
        if (R > 130 && G > 130 && B > 130 && Math.max(R, G, B) - Math.min(R, G, B) < 40) white++;   // a pale grey-white: since V2c fill is a tint over the ground, not full white
        if (G > R + 20 && G > B + 20) green++;
      }
      out.cutfill = { magenta: mag, white, green, legend: v.lookLegend()?.title };
    } finally {
      v.leafMarkerScale = 1; v.setLeafPaths(null);
      await w.setMapLook('');
      v.setOverlay(keep.overlay);
      w.setView(keep.mode);
      v.setCursorVisible(st.tool !== 'look');
      st.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    return out;
  }, { W, H });

  const problems = [];
  for (const [look, x] of Object.entries(r.width)) {
    if (!(Math.abs(x.shown - 3500) <= WIDTH_TOL * 3500)) problems.push(`${look}: the map shows ${x.shown.toFixed(0)} m, not 3500`);
    if (!(Math.abs(x.scaleBar - 3500) <= WIDTH_TOL * 3500)) problems.push(`${look}: the scale reads ${x.scaleBar.toFixed(0)} m across the frame, not 3500`);
  }
  if (!/view\.setMapWidth\(/.test(src)) problems.push("render_movie does not set the map's width through setMapWidth");
  if (!(r.type.two > 2.5 * r.type.one)) problems.push(`the type at scale 2 inks ${r.type.two} px against ${r.type.one} at 1`);
  if (!(r.type.capOnly > r.type.one && r.type.capOnly < r.type.two)) problems.push(`captionScale alone inks ${r.type.capOnly} px (between ${r.type.one} and ${r.type.two} wanted)`);
  if (!(r.marker.m3 > 2.5 * r.marker.m1)) problems.push(`the leaf's marker at scale 3 is ${r.marker.m3.toFixed(1)} m against ${r.marker.m1.toFixed(1)}`);
  if (!(r.bare.after > r.bare.before + 3)) problems.push(`a cleared patch reads ${r.bare.after.toFixed(1)} against ${r.bare.before.toFixed(1)} before (lighter wanted)`);
  if (!(r.cutfill.magenta > 200) || !(r.cutfill.white > 200) || r.cutfill.green > 0.01 * r.cutfill.magenta || r.cutfill.legend !== 'cut and fill') problems.push(`cut and fill in the cyanotype: ${JSON.stringify(r.cutfill)}`);
  if (problems.length) throw new Error(problems.join('; '));
  return {
    width: Object.entries(r.width).map(([k, x]) => `${k} ${x.shown.toFixed(0)} m shown, the scale ${x.scaleBar.toFixed(0)} m`).join('; '),
    type: `ink ${r.type.one} px at 1, ${r.type.two} at 2, ${r.type.capOnly} with the caption alone at 2`,
    marker: `${r.marker.m1.toFixed(1)} m, ${r.marker.m3.toFixed(1)} m at 3`,
    bare: `a cleared patch ${r.bare.before.toFixed(1)} -> ${r.bare.after.toFixed(1)}`,
    cutfill: `${r.cutfill.magenta} magenta px, ${r.cutfill.white} near-white, ${r.cutfill.green} green`,
  };
}
