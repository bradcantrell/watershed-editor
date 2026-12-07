// The ribbons drawn in clip space put pixels on the screen: the leaf's trail (decision 124) and the
// inked streams of the map looks (decision 125), in 3D and as a map. Their quads are set out on the
// screen, so their winding turns with the line's direction; drawn one-sided, every quad facing
// away was culled and the trail drew nothing (found 2026-12-06, after cfa0c06).
// Judged by the pixels that change when each is drawn, at W x H:
// - the leaf, in the editor's colours and in the cyanotype (the page's look): a straight path of
//   PATH_SHARE of the map's width, at least MIN_TRAIL of the pixels its floor width (3 px a 1600 px
//   wide screen) would cover;
// - the inked streams (Doyles' NHD flowlines in the Venice look): at least MIN_INK_SHARE of the frame.
export const name = 'the leaf trail and the inked streams draw, in 3D and as a map';

const W = 960, H = 540;          // px; chosen
const PATH_SHARE = 0.6;          // chosen
const MIN_TRAIL = 0.5;           // chosen: half the floor's pixels (the marker and the ends aside)
const MIN_INK_SHARE = 0.005;     // chosen: about 2600 px at 960 x 540

export async function run(page) {
  const r = await page.evaluate(async ({ W, H, PATH_SHARE }) => {
    const w = window.watershed, v = w.view, keep = { gridCap: w.state.gridCap, mode: v.mode };
    w.state.gridCap = 512;
    const changed = (a, b) => { let n = 0; for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 30) n++; return n; };
    const out = {};
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      v.setCursorVisible(false);
      const T = w.terrain, L = T.extent, g = await T.readGround(), N = T.size, dx = T.cellSize;
      const path = [];
      for (let q = 0; q <= 60; q++) { const x = L * (0.5 - PATH_SHARE / 2) + L * PATH_SHARE * q / 60, z = L / 2; path.push({ x, y: g[Math.floor(z / dx) * N + Math.floor(x / dx)], z }); }
      // In the editor's colours and in the cyanotype (the page's look, stage C2), where it is white.
      for (const look of ['', 'cyanotype']) {
        await w.setMapLook(look);
        for (const mode of ['plan', 'orbit']) {
          w.setView(mode);
          const a = await v.renderToPixels(W, H);
          v.setLeafPaths(path); v.setLeafProgress(1);
          const b = await v.renderToPixels(W, H);
          v.setLeafPaths(null);
          out[`leaf-${look || 'colour'}-${mode}`] = changed(a, b);
        }
      }
      out.leafFloorPx = PATH_SHARE * W * 3 * (W / 1600);   // the plan's trail at its floor width (the map fills the width)
      await w.setMapLook('venice');
      for (const mode of ['plan', 'orbit']) {
        w.setView(mode);
        const a = await v.renderToPixels(W, H);
        v.inkMesh.visible = false;
        const b = await v.renderToPixels(W, H);
        v.inkMesh.visible = true;
        out[`ink-${mode}`] = changed(a, b);
      }
    } finally {
      await w.setMapLook('');
      v.setLeafPaths(null);
      w.setView(keep.mode);
      v.setCursorVisible(w.state.tool !== 'look');
      w.state.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    return out;
  }, { W, H, PATH_SHARE });
  const problems = [];
  for (const look of ['colour', 'cyanotype']) {
    if (!(r[`leaf-${look}-plan`] >= MIN_TRAIL * r.leafFloorPx)) problems.push(`${look}: the leaf's trail on the map changed ${r[`leaf-${look}-plan`]} px (at least ${Math.round(MIN_TRAIL * r.leafFloorPx)} wanted)`);
    if (!(r[`leaf-${look}-orbit`] > 0.2 * MIN_TRAIL * r.leafFloorPx)) problems.push(`${look}: the leaf's trail in 3D changed ${r[`leaf-${look}-orbit`]} px`);
  }
  for (const mode of ['plan', 'orbit']) if (!(r[`ink-${mode}`] >= MIN_INK_SHARE * W * H)) problems.push(`the inked streams (${mode}) changed ${r[`ink-${mode}`]} px (at least ${Math.round(MIN_INK_SHARE * W * H)} wanted)`);
  if (problems.length) throw new Error(problems.join('; '));
  return { leaf: ['colour', 'cyanotype'].map((l) => `${l}: map ${r[`leaf-${l}-plan`]} px, 3D ${r[`leaf-${l}-orbit`]} px`).join('; ') + ` (floor ${Math.round(r.leafFloorPx)})`, ink: `map ${r['ink-plan']} px, 3D ${r['ink-orbit']} px of ${W * H}` };
}
