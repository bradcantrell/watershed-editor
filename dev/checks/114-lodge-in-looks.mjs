// The beaver lodge in the looks (V2b of decision 125, Claude (hub) 2026-12-07): one lodge set on the
// default landscape and seen close up in 3D, the frame with it and without:
// - in the editor's own colours it is brown (the pixels it changes mostly red over blue by BROWN_MIN);
// - in the cyanotype it has no hue (blue at least green at least red, within HUE_SLACK) and a pale rim
//   (at least RIM_MIN of the pixels it changes brighter than RIM_LUM);
// - the lodges and the look put back.
export const name = 'the beaver lodge in the cyanotype: dark ground with a pale rim, no brown';
const W = 640, H = 360;          // px; chosen
const HUE_SLACK = 12;            // of 255; chosen
const BROWN_MIN = 20;            // of 255, red over blue for a brown pixel; chosen
const RIM_LUM = 90;              // of 255, a rim pixel's brightness; chosen
const RIM_MIN = 0.05;            // share of the lodge's pixels on the rim; chosen
const SEEN_MIN = 200;            // px the lodge must change for the check to measure it; chosen
const VIEW_M = 25;               // the camera's distance from the lodge (m); chosen

export async function run(page) {
  const r = await page.evaluate(async ({ W, H, HUE_SLACK, BROWN_MIN, RIM_LUM, VIEW_M }) => {
    const w = window.watershed, v = w.view;
    const keep = { mode: v.mode, plants: v.plantsDrawn };
    const out = {};
    try {
      v.setCursorVisible(false);
      w.setView('orbit');
      v.plantsDrawn = false;
      const L = w.terrain.extent, g = await w.terrain.readGround(), N = w.terrain.size, dx = w.terrain.cellSize;
      const x = 0.5 * L, z = 0.5 * L, y = g[Math.floor(z / dx) * N + Math.floor(x / dx)];
      const e = v.exaggeration.value;
      v.orbitCamera.position.set(x + VIEW_M * 0.7, y * e + VIEW_M * 0.5, z + VIEW_M * 0.5);
      v.orbitControls.target.set(x, y * e, z); v.orbitCamera.lookAt(x, y * e, z); v.orbitCamera.updateProjectionMatrix();
      const measure = async () => {
        v.setLodges([{ x, y, z }]); const a = await v.renderToPixels(W, H);
        v.setLodges([]); const b = await v.renderToPixels(W, H);
        let n = 0, brown = 0, hued = 0, rim = 0;
        for (let k = 0; k < a.length; k += 4) {
          if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) < 20) continue;
          n++;
          if (a[k] > a[k + 2] + BROWN_MIN) brown++;
          if (!(a[k + 2] + HUE_SLACK >= a[k + 1] && a[k + 1] + HUE_SLACK >= a[k])) hued++;
          if (0.2126 * a[k] + 0.7152 * a[k + 1] + 0.0722 * a[k + 2] > RIM_LUM) rim++;
        }
        return { n, brown, hued, rim };
      };
      out.colour = await measure();
      await w.setMapLook('cyanotype');
      out.cyanotype = await measure();
    } finally {
      v.setLodges([]);
      await w.setMapLook('');
      v.plantsDrawn = keep.plants;
      w.setView(keep.mode);
      v.setCursorVisible(w.state.tool !== 'look');
    }
    return out;
  }, { W, H, HUE_SLACK, BROWN_MIN, RIM_LUM, VIEW_M });
  const problems = [], c = r.colour, k = r.cyanotype;
  if (!(c.n >= SEEN_MIN && k.n >= SEEN_MIN)) problems.push(`the lodge changed ${c.n} px in colour and ${k.n} in the cyanotype (under ${SEEN_MIN})`);
  else {
    if (!(c.brown > 0.5 * c.n)) problems.push(`in colour only ${c.brown} of ${c.n} lodge px are brown`);
    if (k.hued > 0.01 * k.n) problems.push(`${k.hued} of ${k.n} lodge px have a hue in the cyanotype`);
    if (!(k.rim >= RIM_MIN * k.n)) problems.push(`${k.rim} of ${k.n} lodge px on the rim in the cyanotype`);
  }
  if (problems.length) throw new Error(problems.join('; '));
  return { lodge: `colour ${c.brown}/${c.n} brown; cyanotype ${k.hued} hued, ${k.rim}/${k.n} rim` };
}
