// The map looks' live parts (decision 125, part 2), on Doyles River:
// - the flow callout lands on the main stem (the cell it reads drains at least FLOW_AREA_SHARE of
//   the NHD line's area there, and its card names the main stem, not a tributary) and says its flow
//   against normal, in the card's own words;
// - the leaf's callout follows the leaf: half way along, its distance is half the path's and its
//   time between the start's and the end's; at the end, the trip's time and distance;
// - the annotations drawn in a still carry both callouts, the date (the page's clock) and, on the
//   time to the edge on the map, its lines traced (at least 4) and labelled;
// - in a storm, the looks' water moves: Venice's and the Prussian print's streaks change at least
//   STREAK_SHARE of the water's pixels between two times of the shimmer's clock 20 s apart (a
//   streak at 0.5 m/s moves 10 m, a pixel of the map at this size);
// - in the page, the overlay canvas over the view draws the look's annotations, in 3D too;
// and everything put back.
export const name = "the map looks' callouts, clock, time labels and moving streaks";
const W = 960, H = 540;          // px; chosen (a check, not the study)
const FLOW_AREA_SHARE = 0.5;     // chosen
const STREAK_SHARE = 0.01;       // of the water's pixels; chosen (streaks are thin lanes)
const STORM_MM_PER_H = 60;       // mm/h; chosen (a flood on the main stem)
const STORM_STEPS = 12000;       // water steps of it (0.25 s each: 50 min of water); chosen
const ZOOM = 8;                  // the map zoomed in on the main stem for the streaks (1.3 km across, 1.3 m a pixel, about W5's; streaks fade out where a lane is under a few pixels); chosen

export async function run(page) {
  const r = await page.evaluate(async ({ W, H, STORM_MM_PER_H, STORM_STEPS, ZOOM }) => {
    const w = window.watershed, v = w.view, st = w.state, keep = { gridCap: st.gridCap, mode: v.mode, overlay: v.overlayName };
    const { clockDate } = await import('/interface/clock.js');
    const { LEAF_KNOWN_AFTER_S } = await import('/model/leaf.js');
    const q = w.renderer.backend.device.queue;
    st.gridCap = 512;
    const out = {};
    const still = (fn) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); return { drawn: fn(g), c }; };
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      await w.fillStreams({ capMs: 3000 });
      while (w.water.sinceDepthSet < LEAF_KNOWN_AFTER_S) { w.water.step(200); await q.onSubmittedWorkDone(); }
      await w.setMapLook('venice');
      v.setCursorVisible(false);
      w.setView('orbit');
      // The flow callout, half way down the main stem's named run.
      const main = st.streamNames[0], mid = main.path[Math.floor(main.path.length / 2)];
      const c = await w.setFlowCallout([mid[0], mid[2]]);
      const near = st.inkedStreams.filter((l) => l.name === main.text).reduce((a, l) => {
        const d = Math.min(...l.pts.map((p) => Math.hypot(p[0] - mid[0], p[2] - mid[2]))); return !a || d < a.d ? { d, area: l.area } : a;
      }, null);
      out.flow = { name: main.text, text: st.flowCallout?.text, areaKm2: c ? c.area / 1e6 : null, nhdKm2: near.area, card: c?.lines ?? null };
      // The leaf, from the hillside above the main stem.
      const L = w.terrain.extent, tr = await w.dropLeafAt(mid[0] + 600, mid[2] - 300);
      st.leafAnim = null;
      v.setLeafProgress(0.5); const half = v.leafHead();
      v.setLeafProgress(1); const end = v.leafHead();
      const along = v._leaf.along, total = along[along.length - 1];
      out.leaf = { trip: { seconds: tr.seconds, metres: tr.metres, end: tr.end }, half, end, total };
      v.setLeafProgress(0.5);
      const a = still((g) => w.drawLookAnnotations(g, W, H));
      out.orbit = { drawn: a.drawn, clockWanted: clockDate(st.clockStart, w.water.time).text, png: a.c.toDataURL('image/png') };
      // The time to the edge on the map, its lines labelled.
      w.setView('plan');
      v.setOverlay('edgetime');
      const rd = await w.updateReading({ times: true });
      if (!rd) throw new Error('the time to the edge could not be worked out');
      const px = await v.renderToPixels(W, H);
      const b = still((g) => { g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, W * H * 4), W, H), 0, 0); return w.drawLookAnnotations(g, W, H); });
      out.plan = { drawn: b.drawn, png: b.c.toDataURL('image/png') };
      v.setOverlay('water');
      // The page's overlay canvas, in 3D.
      w.setView('orbit');
      w.drawFurniture();
      const f = document.getElementById('map-furniture'), fg = f.getContext('2d').getImageData(0, 0, f.width, f.height).data;
      let ink = 0; for (let k = 3; k < fg.length; k += 4) if (fg[k] > 0) ink++;
      out.overlay = { hidden: f.hidden, inked: ink, of: f.width * f.height, ms: st.annotationMs };
      // A storm, and the streaks: two times of the shimmer's clock.
      w.setRain(true); w.water.setRain({ mmPerH: STORM_MM_PER_H }); st.firstRainUntil = 0;
      for (let s = 0; s < STORM_STEPS; s += 200) { w.water.step(200); await q.onSubmittedWorkDone(); }
      w.setRain(false);
      w.setView('plan');
      const pc = v.planCamera, keepCam = { pos: pc.position.clone(), zoom: pc.zoom, target: v.planControls.target.clone() };
      pc.position.set(mid[0], pc.position.y, mid[2]); v.planControls.target.set(mid[0], 0, mid[2]); pc.zoom = keepCam.zoom * ZOOM; pc.updateProjectionMatrix();
      for (const look of ['venice', 'prussian']) {
        await w.setMapLook(look);
        const t0 = v.time.value;
        v.time.value = 10; const p0 = await v.renderToPixels(W, H);
        v.time.value = 30; const p1 = await v.renderToPixels(W, H);
        v.time.value = t0;
                let water = 0, moved = 0;
        for (let k = 0; k < p0.length; k += 4) {
          const isWater = look === 'venice' ? p0[k + 2] - p0[k] > 60 || p1[k + 2] - p1[k] > 60 : p0[k] > 100 || p1[k] > 100;   // the print's water pale, its ground's red low
          if (!isWater) continue;
          water++;
          if (Math.abs(p0[k] - p1[k]) + Math.abs(p0[k + 1] - p1[k + 1]) + Math.abs(p0[k + 2] - p1[k + 2]) > 30) moved++;
        }
        out[`streaks-${look}`] = { water, moved };
        out[`streakPng-${look}`] = await (async () => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p1.buffer, p1.byteOffset, W * H * 4), W, H), 0, 0); return c.toDataURL('image/png'); })();
      }
      pc.position.copy(keepCam.pos); pc.zoom = keepCam.zoom; v.planControls.target.copy(keepCam.target); pc.updateProjectionMatrix();
    } finally {
      st.flowCallout = null;
      v.setLeafPaths(null); st.leaf = null; st.leafAnim = null;
      w.setRain(false);
      await w.setMapLook('');
      v.setOverlay(keep.overlay);
      w.setView(keep.mode);
      v.setCursorVisible(st.tool !== 'look');
      st.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    out.after = { look: st.mapLook, flow: st.flowCallout, leaf: !!v._leaf, furnitureHidden: document.getElementById('map-furniture').hidden || v.mode === 'plan' };
    return out;
  }, { W, H, STORM_MM_PER_H, STORM_STEPS, ZOOM });

  const fs = await import('node:fs/promises'), path = await import('node:path'), { fileURLToPath } = await import('node:url');
  const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');
  await fs.mkdir(OUT, { recursive: true });
  for (const look of ['venice', 'prussian']) if (r[`streakPng-${look}`]) await fs.writeFile(path.join(OUT, `look-streaks-${look}.png`), Buffer.from(r[`streakPng-${look}`].split(',')[1], 'base64'));
  for (const key of ['orbit', 'plan']) await fs.writeFile(path.join(OUT, `look-callouts-${key}.png`), Buffer.from(r[key].png.split(',')[1], 'base64'));

  const problems = [];
  const f = r.flow;
  if (!f.text) problems.push(`no flow callout on ${f.name} (card: ${JSON.stringify(f.card)})`);
  else if (!/m³\/s, |dry now/.test(f.text)) problems.push(`the flow callout says "${f.text}"`);
  if (f.card && f.card[0] !== f.name) problems.push(`the flow callout reads "${f.card[0]}", not ${f.name}'s main stem`);
  if (!(f.areaKm2 >= FLOW_AREA_SHARE * f.nhdKm2)) problems.push(`the flow callout reads a cell draining ${f.areaKm2?.toFixed(2)} km², the main stem there ${f.nhdKm2.toFixed(1)} km²`);
  const l = r.leaf;
  if (!l.half || !l.end) problems.push('the leaf has no head');
  else {
    if (!(Math.abs(l.half.metres - l.total / 2) < 0.01 * l.total + 1)) problems.push(`half way, the leaf has come ${l.half.metres.toFixed(0)} m of ${l.total.toFixed(0)}`);
    if (!(l.half.seconds > 0 && l.half.seconds < l.end.seconds)) problems.push(`half way, the leaf's time is ${l.half.seconds} s (the end ${l.end.seconds} s)`);
    if (!(Math.abs(l.end.seconds - l.trip.seconds) <= 0.01 * l.trip.seconds + 1)) problems.push(`at the end the leaf's time is ${l.end.seconds} s, the trip's ${l.trip.seconds} s`);
    if (!(Math.abs(l.end.metres - l.trip.metres) <= 0.05 * l.trip.metres + 10)) problems.push(`at the end the leaf has come ${l.end.metres} m, the trip ${l.trip.metres} m`);
  }
  const d = r.orbit.drawn;
  if (!(d?.callouts === 2)) problems.push(`${d?.callouts} callouts drawn in 3D (the flow and the leaf wanted)`);
  if (!(d?.clock && d.clock === r.orbit.clockWanted.toUpperCase())) problems.push(`the clock says "${d?.clock}", the page's "${r.orbit.clockWanted}"`);
  if (!(r.plan.drawn?.contourLabels >= 2)) problems.push(`${r.plan.drawn?.contourLabels ?? 0} labels on the time-to-the-edge lines`);
  if (!(r.plan.drawn?.contourLines >= 4)) problems.push(`${r.plan.drawn?.contourLines ?? 0} time-to-the-edge lines traced on the map`);
  if (r.overlay.hidden || !(r.overlay.inked > 0.002 * r.overlay.of)) problems.push(`the page's overlay canvas drew ${r.overlay.inked} px (hidden: ${r.overlay.hidden})`);
  for (const look of ['venice', 'prussian']) {
    const s = r[`streaks-${look}`];
    if (!(s.water > 500)) problems.push(`${look}: only ${s.water} px of water in the storm`);
    else if (!(s.moved >= STREAK_SHARE * s.water)) problems.push(`${look}: the streaks moved ${s.moved} of ${s.water} water px`);
  }
  if (r.after.look !== '' || r.after.flow || r.after.leaf) problems.push(`not put back: ${JSON.stringify(r.after)}`);
  if (problems.length) throw new Error(problems.join('; '));
  return {
    flow: `${f.name}: "${f.text}" (the cell drains ${f.areaKm2.toFixed(1)} km², NHD ${f.nhdKm2.toFixed(1)} km²)`,
    leaf: `half way ${l.half.metres.toFixed(0)} m in ${l.half.seconds.toFixed(0)} s; end ${l.end.metres.toFixed(0)} m in ${l.end.seconds.toFixed(0)} s (trip ${l.trip.metres.toFixed(0)} m, ${l.trip.seconds.toFixed(0)} s, ${l.trip.end})`,
    orbit: `${d.callouts} callouts, ${d.streams} stream names, ${d.labels} labels (${d.dropped} left out), clock "${d.clock}"`,
    plan: `${r.plan.drawn.contourLines} time lines traced, ${r.plan.drawn.contourLabels} labelled, ${r.plan.drawn.streams} stream names, ${r.plan.drawn.labels} labels`,
    overlay: `${r.overlay.inked} px inked in the page's overlay, ${r.overlay.ms?.toFixed(2)} ms to draw`,
    streaks: ['venice', 'prussian'].map((k) => `${k} ${r[`streaks-${k}`].moved} of ${r[`streaks-${k}`].water} water px moved`).join(', '),
  };
}
