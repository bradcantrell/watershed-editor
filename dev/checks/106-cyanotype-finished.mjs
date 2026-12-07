// The cyanotype finished (Brad's pick, 2026-12-07; stage C1 of decision 125), on Doyles River at 512:
// - close up (1.2 km), its trees are drawn (the same placing as the editor's) and have no hue: the
//   pixels the trees change are blue-grey (blue at least green at least red, within HUE_SLACK);
// - in a storm, the flood is the brightest thing in the frame: the water's pixels (those the water
//   changes) are brighter on average than FLOOD_OVER of the ground's;
// - the inked streams recede under the flood (Brad 2026-12-07): at the flood's framing they change at
//   most INK_RECEDES of the pixels they changed before the storm;
// - the labels' scale is capped (Brad 2026-12-07): a 2000 px tall page at one device pixel draws them
//   at 0.9 of a 1000 px frame's, not 2; a still scales with its height over 1080;
// - the look put back: trees drawn by the editor's own look again.
export const name = 'the cyanotype: trees drawn without hue, the flood the brightest thing';
const W = 960, H = 540;          // px; chosen
const HUE_SLACK = 12;            // of 255; chosen
const FLOOD_OVER = 0.9;          // share of the ground's pixels the water's mean brightness must pass; chosen
const STORM_MM_PER_H = 60, STORM_STEPS = 12000;   // as check 105
const INK_RECEDES = 0.8;         // the ink's pixels at the flood's framing after the storm, at most this share of before; chosen

export async function run(page) {
  const r = await page.evaluate(async ({ W, H, STORM_MM_PER_H, STORM_STEPS, HUE_SLACK }) => {
    const w = window.watershed, v = w.view, st = w.state, q = w.renderer.backend.device.queue;
    const keep = { gridCap: st.gridCap, mode: v.mode };
    const lum = (p, k) => 0.2126 * p[k] + 0.7152 * p[k + 1] + 0.0722 * p[k + 2];
    const out = {};
    st.gridCap = 512;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      await w.fillStreams({ capMs: 3000 });
      await w.setMapLook('cyanotype');
      v.setCursorVisible(false);
      w.setView('orbit');
      const L = w.terrain.extent, g = await w.terrain.readGround(), N = w.terrain.size, dx = w.terrain.cellSize;
      const place = (fx, fz, az, el, d) => {
        const tx = fx * L, tz = fz * L, ty = g[Math.floor(tz / dx) * N + Math.floor(tx / dx)] * v.exaggeration.value;
        const a = az * Math.PI / 180, e = el * Math.PI / 180;
        v.orbitCamera.position.set(tx - d * Math.sin(a) * Math.cos(e), ty + d * Math.sin(e), tz + d * Math.cos(a) * Math.cos(e));
        v.orbitControls.target.set(tx, ty, tz); v.orbitCamera.lookAt(tx, ty, tz); v.orbitCamera.updateProjectionMatrix();
      };
      // The trees, close up: the frame with them and without.
      place(0.66, 0.585, 80, 35, 1200);
      v.plantsDrawn = true; const a = await v.renderToPixels(W, H);
      out.treesShown = !!v.plants?.group.visible;
      v.plantsDrawn = false; const b = await v.renderToPixels(W, H);
      v.plantsDrawn = true;
      let n = 0, hued = 0;
      for (let k = 0; k < a.length; k += 4) {
        if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) < 20) continue;
        n++;
        if (!(a[k + 2] + HUE_SLACK >= a[k + 1] && a[k + 1] + HUE_SLACK >= a[k])) hued++;
      }
      out.trees = { changed: n, hued };
      // The ink before the storm, at the flood's framing (Brad 2026-12-07: it recedes where water stands).
      place(0.65, 0.78, 340, 38, 2500);
      const inkPx = async () => { const a = await v.renderToPixels(W, H); v.inkMesh.visible = false; const b = await v.renderToPixels(W, H); v.inkMesh.visible = true; let n = 0; for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 30) n++; return n; };
      out.inkBefore = await inkPx();
      // A storm; the flood against the ground, the water hidden for the ground's frame.
      w.setRain(true); w.water.setRain({ mmPerH: STORM_MM_PER_H }); st.firstRainUntil = 0;
      for (let s = 0; s < STORM_STEPS; s += 200) { w.water.step(200); await q.onSubmittedWorkDone(); }
      w.setRain(false);
      place(0.65, 0.78, 340, 38, 2500);
      const wet = await v.renderToPixels(W, H);
      const meshes = [v.waterMesh, v.stripMesh, v.inkMesh].filter(Boolean), was = meshes.map((m) => m.visible);
      meshes.forEach((m) => { m.visible = false; });
      const dry = await v.renderToPixels(W, H);
      meshes.forEach((m, i) => { m.visible = was[i]; });
      const water = [], ground = [];
      for (let k = 0; k < wet.length; k += 4) {
        const changed = Math.abs(wet[k] - dry[k]) + Math.abs(wet[k + 1] - dry[k + 1]) + Math.abs(wet[k + 2] - dry[k + 2]) > 30;
        (changed ? water : ground).push(lum(changed ? wet : dry, k));
      }
      ground.sort((x, y) => x - y);
      const mean = water.reduce((s, x) => s + x, 0) / Math.max(1, water.length);
      const beaten = ground.length ? ground.findIndex((x) => x >= mean) : 0;
      out.inkAfter = await inkPx();
      const { annotationScale } = await import('/view/annotations.js');
      out.scale = { page2000: annotationScale(2000, 1), page1000dpr2: annotationScale(2000, 2), still1080: annotationScale(1080), still2160: annotationScale(2160) };
      out.flood = { waterPx: water.length, groundPx: ground.length, waterMean: mean, groundMedian: ground[ground.length >> 1], share: beaten < 0 ? 1 : beaten / ground.length };
    } finally {
      w.setRain(false);
      await w.setMapLook('');
      w.setView(keep.mode);
      v.setCursorVisible(st.tool !== 'look');
      st.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    out.after = { look: st.mapLook, treeLook: v.treeLook.value };
    return out;
  }, { W, H, STORM_MM_PER_H, STORM_STEPS, HUE_SLACK });

  const problems = [];
  if (!r.treesShown || !(r.trees.changed > 0.02 * W * H)) problems.push(`the trees were not drawn close up (shown ${r.treesShown}, ${r.trees.changed} px)`);
  else if (!(r.trees.hued <= 0.01 * r.trees.changed)) problems.push(`${r.trees.hued} of the trees' ${r.trees.changed} px have a hue (not blue-grey)`);
  if (!(r.flood.waterPx > 0.02 * W * H)) problems.push(`only ${r.flood.waterPx} px of water in the storm`);
  else if (!(r.flood.share >= FLOOD_OVER)) problems.push(`the flood (mean ${r.flood.waterMean.toFixed(0)}) is brighter than only ${(100 * r.flood.share).toFixed(0)} % of the ground`);
  if (!(r.inkBefore > 0 && r.inkAfter <= INK_RECEDES * r.inkBefore)) problems.push(`the ink did not recede under the flood (${r.inkBefore} px before, ${r.inkAfter} after)`);
  const sc = r.scale;
  if (!(sc.page2000 <= 0.9 + 1e-9 && Math.abs(sc.page1000dpr2 - 1.8) < 1e-9 && Math.abs(sc.still1080 - 0.9) < 1e-9 && Math.abs(sc.still2160 - 1.8) < 1e-9)) problems.push(`the labels' scale is not capped: ${JSON.stringify(sc)}`);
  if (r.after.look !== '' || r.after.treeLook !== 0) problems.push(`not put back: ${JSON.stringify(r.after)}`);
  if (problems.length) throw new Error(problems.join('; '));
  return {
    trees: `${r.trees.changed} px of trees, ${r.trees.hued} with a hue`,
    ink: `the ink at the flood's framing: ${r.inkBefore} px before the storm, ${r.inkAfter} after`,
    flood: `water ${r.flood.waterPx} px at mean ${r.flood.waterMean.toFixed(0)}, brighter than ${(100 * r.flood.share).toFixed(1)} % of the ground (its median ${r.flood.groundMedian.toFixed(0)})`,
  };
}
