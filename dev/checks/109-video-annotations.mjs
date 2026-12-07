// The films' additions to the looks (stage V1 of decision 125, for the video session's shot list):
// - a caption drawn top left, faded by its alpha; the clock's words given (a counter or a month);
//   kinds hidden on asking (stream names, landforms, the outlet, the leaf's callout, the credit);
// - the counters' words: years thousands-separated in their format; with keyed seasons the date
//   follows the season's day at the water clock's time of day (interface/clock.js);
// - the leaf's ghost (the last trip from about the same spot) draws in the cyanotype;
// - the trees' ease runs on a film's clock: render_movie gives the plants its frame time (frameDt),
//   and a placing with it steps the ease by frameDt over TREE_EASE_S;
// - the cyanotype's speed overlay is the water's light, no hue; its stream order overlay draws the
//   ink by order (the highest order brighter than the first);
// - the basin's overview scene has its NHD flowlines and GNIS landforms: the Rivanna named and inked,
//   first of the names and the outlet's (the James beyond its mouth is larger but outside the basin);
//   on that large square its ridges and ranges alone (at least 10); its outlet where the Rivanna meets
//   the James, Doyles River's where it leaves the map.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = "the films' annotations: captions, counters, hidden kinds, the ghost, the ease, order and speed in the cyanotype, the basin's names";
const W = 960, H = 540;          // px; chosen
const HUE_SLACK = 12;            // of 255; chosen

export async function run(page) {
  const src = await fs.readFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'render_movie.mjs'), 'utf8');
  const r = await page.evaluate(async ({ W, H, HUE_SLACK }) => {
    const w = window.watershed, v = w.view, st = w.state, keep = { gridCap: st.gridCap, mode: v.mode, overlay: v.overlayName };
    const { seasonDate, yearsText, clockDate } = await import('/interface/clock.js');
    const { TREE_EASE_S } = await import('/view/plants.js');
    const out = {};
    const changed = (a, b) => { let n = 0; for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 30) n++; return n; };
    const still = (opts) => { const c = document.createElement('canvas'); c.width = W; c.height = H; return w.drawLookAnnotations(c.getContext('2d'), W, H, opts); };
    out.years = [yearsText(12345.4, 'year {n}'), yearsText(1999.6, '{n} years')];
    out.season = { got: seasonDate(196.25, 3600 * 30, 300.9).text, want: clockDate(300 + 0.25 + 30 / 24 - 1, 0).text };
    st.gridCap = 512;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      await w.setMapLook('cyanotype');
      v.setCursorVisible(false);
      w.setView('orbit');
      const mid = st.streamNames[0].path[Math.floor(st.streamNames[0].path.length / 2)];
      w.water.step(200); await w.renderer.backend.device.queue.onSubmittedWorkDone();   // the flow is known after a step
      await w.setFlowCallout([mid[0], mid[2]]);
      out.doyles = { meets: st.outlet?.meets ?? null, name: st.outlet?.name };   // Doyles River leaves the map: no meeting
      const all = still({ clock: 'year 1,000', caption: { text: 'a caption', alpha: 0.5 } });
      const none = still({ clock: false, hide: ['streams', 'landforms', 'outlet', 'callouts', 'credit', 'leaf', 'legend', 'frame'] });
      out.drawn = { all, none };
      // The ghost: a path, then a second drop from the same spot keeps the first as the ghost.
      const T = w.terrain, L = T.extent, g = await T.readGround(), N = T.size, dx = T.cellSize;
      const line = (z) => Array.from({ length: 61 }, (_, q) => { const x = L * 0.2 + L * 0.6 * q / 60; return { x, y: g[Math.floor(z / dx) * N + Math.floor(x / dx)], z }; });
      w.setView('plan');
      const a0 = await v.renderToPixels(W, H);
      v.setLeafPaths(line(L * 0.4), line(L * 0.6)); v.setLeafProgress(0);   // the trail not yet drawn: the ghost alone
      const a1 = await v.renderToPixels(W, H);
      v.setLeafPaths(null);
      out.ghostPx = changed(a0, a1);
      // The ease on a film's clock.
      w.setView('orbit');
      if (v.plants) { v.plants.frameDt = 1 / 30; v.plants.update(v.orbitControls.target, v.orbitCamera.position); out.easeStep = v.plants.easeStep.value; v.plants.frameDt = undefined; }
      out.easeWant = (1 / 30) / TREE_EASE_S;
      // Speed: the water's light, no hue.
      w.setView('plan');
      v.setOverlay('speed');
      const sp = await v.renderToPixels(W, H);
      let n = 0, hued = 0;
      for (let k = 0; k < sp.length; k += 4) { if (sp[k] + sp[k + 1] + sp[k + 2] < 60) continue; n++; if (!(sp[k + 2] + HUE_SLACK >= sp[k + 1] && sp[k + 1] + HUE_SLACK >= sp[k])) hued++; }
      out.speed = { lit: n, hued, legend: v.lookLegend()?.title };
      // Order: the ink by order.
      v.setOverlay('order');
      const o1 = await v.renderToPixels(W, H);
      out.order = { byOrder: v.inkByOrder.value, legend: v.lookLegend()?.title, entries: v.lookLegend()?.entries.length };
      v.setOverlay('water');
      const o0 = await v.renderToPixels(W, H);
      out.order.changed = changed(o0, o1);
      // The basin.
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-overview/scene.json' });
      out.basin = { names: st.streamNames.map((e) => e.text), outlet: st.outlet?.name, meets: st.outlet?.meets, segs: v.inkMesh?.geometry.userData.segments ?? 0, landforms: st.landforms?.length ?? 0 };
    } finally {
      st.flowCallout = null; v.setLeafPaths(null);
      await w.setMapLook('');
      v.setOverlay(keep.overlay);
      w.setView(keep.mode);
      v.setCursorVisible(st.tool !== 'look');
      st.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    return out;
  }, { W, H, HUE_SLACK });

  const problems = [];
  if (r.years[0] !== 'year 12,345' || r.years[1] !== '2,000 years') problems.push(`the counters read ${JSON.stringify(r.years)}`);
  if (r.season.got !== r.season.want) problems.push(`the season's date reads "${r.season.got}", not "${r.season.want}"`);
  const a = r.drawn.all, z = r.drawn.none;
  if (a.caption !== 'a caption') problems.push('the caption was not drawn');
  if (a.clock !== 'YEAR 1,000') problems.push(`the clock read "${a.clock}", not the counter given`);
  if (!(a.streams > 0 && a.labels > 0 && a.callouts > 0)) problems.push(`with nothing hidden: ${a.streams} stream names, ${a.labels} labels, ${a.callouts} callouts`);
  if (z.streams || z.labels || z.callouts || z.clock || z.caption) problems.push(`hidden kinds still drawn: ${JSON.stringify(z)}`);
  if (!(r.ghostPx >= 200)) problems.push(`the leaf's ghost drew ${r.ghostPx} px in the cyanotype`);
  if (!/view\.plants\.frameDt = 1 \/ \(spec\.fps/.test(src)) problems.push("render_movie does not give the plants the film's frame time");
  if (r.easeStep !== undefined && !(Math.abs(r.easeStep - r.easeWant) < 1e-6)) problems.push(`the trees' ease stepped ${r.easeStep} on a 30 frames/s clock, not ${r.easeWant}`);
  if (!(r.speed.lit > 500) || !(r.speed.hued <= 0.01 * r.speed.lit) || r.speed.legend !== 'water speed') problems.push(`speed in the cyanotype: ${JSON.stringify(r.speed)}`);
  if (r.order.byOrder !== 1 || r.order.legend !== 'stream order' || !(r.order.changed > 500)) problems.push(`order in the cyanotype: ${JSON.stringify(r.order)}`);
  if (r.basin.names[0] !== 'Rivanna River' || r.basin.outlet !== 'Rivanna River' || r.basin.meets !== 'James River' || r.doyles?.meets !== null || !(r.basin.segs > 1000) || !(r.basin.landforms >= 10)) problems.push(`the basin: ${JSON.stringify({ ...r.basin, names: r.basin.names.slice(0, 8) })}`);
  if (problems.length) throw new Error(problems.join('; '));
  return {
    counters: `${r.years.join(', ')}; the season's date ${r.season.got}`,
    shown: `${a.streams} stream names, ${a.labels} labels, ${a.callouts} callouts, caption and clock "${a.clock}"; hidden: none drawn`,
    ghost: `${r.ghostPx} px; the ease ${r.easeStep === undefined ? 'not placed (no trees in reach)' : r.easeStep.toFixed(4)} a frame at 30 frames/s`,
    overlays: `speed ${r.speed.lit} lit px, ${r.speed.hued} hued; order: the ink by order, ${r.order.changed} px changed from the water view`,
    basin: `${r.basin.names.length} named streams (${r.basin.names.slice(0, 4).join(', ')}), ${r.basin.segs} ink segments, ${r.basin.landforms} landforms`,
  };
}
