// The channel inside the cell drawn at its width (part 4 of docs/PLAN-SUBGRID-CHANNEL.md; Brad's
// answer 5: streams as narrow water at their real width, on the map and in 3D, not the whole cell
// tinted; view/terrainView.js, buildWaterMesh). On check 93's made ground (a trough one cell wide,
// every trough cell a channel cell WIDTH_M wide, the field set by hand and frozen), the water run to
// steady flow, then the map seen from above with the depth overlay (water in the depth ramp's
// colours, viridis, green or blue over red, over the bare brown ground, red over both), across the
// trough halfway down:
// 1. below bankfull, the water drawn is the channel's width, to TOL_PX on each side; the rest of the
//    cell is not drawn as water;
// 2. above bankfull, the whole cell is water (at least the cell's width), as before;
// 3. zoomed out to four times the map's width (the channel under half a pixel at its width), the
//    strip is still drawn (at least one pixel across), as CHANNEL_DRAW_MIN_PX says.
// 4. in 3D with the water's own look, on the same channel with banks BANK_M high, seen as the video's
//    W4 shot sees Doyles River (40 degrees up,
//    1 km and 2 km away, fov 40; decision 121): the base-flow strip, in its stream colour (blue well
//    over red and green), covers at least STRIP_MIN_PX across, CHANNEL_DRAW_MIN_PX's floor (at 2 km
//    the 3 m channel is under 2 px at its width).
export const name = 'the channel inside the cell is drawn at its width';

const N = 256, DX = 10;            // as check 93
const SLOPE = 0.005, WALL_M = 5;   // as check 93
const WIDTH_M = 3, BED_M = 0.7;    // as check 93
const Q_BELOW = 0.5, Q_ABOVE = 8;  // m^3/s; as check 93
const RUN_S = 4 * 3600;            // s; as check 93
const W = 1600, H = 900;           // px; chosen
const SHOWN_M = 40;                // m across the output close up: 40 px a metre; chosen
const TOL_PX = 3;                  // px each side (the strip's anti-aliased edge and the pixel grid); chosen
const STRIP_MIN_PX = 3;            // px; CHANNEL_DRAW_MIN_PX (view/terrainView.js), the display floor of decision 121
const BANK_M = 0.5;                // m; the floodplain beside the channel in the 3D case, under the channel's bed depth (below bankfull it stays in the channel); chosen
const W4_KM = [1, 2];              // km; the W4 shot's camera distances (40 degrees up, fov 40); the video's
const BLUE_MIN = 60;               // a pixel whose blue is this much over its red, and over its green, is the stream's colour (0-255); chosen
const WATER_MIN = 25;              // a pixel whose green or blue is this much over its red (0-255) is water (the depth ramp; the bare ground is red over green and blue); chosen

export async function run(page) {
  const r = await page.evaluate(async ({ N, DX, SLOPE, WALL_M, WIDTH_M, BED_M, Q_BELOW, Q_ABOVE, RUN_S, W, H, SHOWN_M, WATER_MIN, W4_KM, BLUE_MIN, BANK_M }) => {
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, v = w.view, y0 = N / 2;
    const P = await import('/model/pipes.js');
    const heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = 100 + (N - i) * DX * SLOPE + (j === y0 ? 0 : WALL_M);
    const trough = [...Array(N).keys()].map((i) => y0 * N + i);
    const out = {};
    try {
      await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
      w.setWalls({ west: true, north: true, south: true });
      w.erosion.setEnabled(false); w.ecology.setFeedbacks(false);
      w.water.setInfiltration(0); w.water.setEvaporation(0); w.water.setRain({ on: false });
      const ch = w.channel; ch.frozen = true;
      const runs = P.PIPES.findIndex((p) => p.ox === 1 && p.oy === 0);
      const n = N * N, on = new Uint8Array(n), dir = new Uint8Array(n).fill(runs), width = new Float32Array(n), bedDepth = new Float32Array(n);
      for (const k of trough) { on[k] = 1; width[k] = WIDTH_M; bedDepth[k] = BED_M; }
      v.setCursorVisible(false);
      w.setView('plan'); v.setOverlay('depth');
      const L = N * DX, tx = (N / 2 + 0.5) * DX, tz = (y0 + 0.5) * DX;
      // A column of pixels across the trough at the output's middle: the run of water pixels, in px.
      const across = async (shownM) => {
        const cam = v.planCamera, half = L / 2 * 1.04, hw = half * (W / H);
        cam.position.set(tx, 100000, tz); v.planControls.target.set(tx, 0, tz);
        cam.zoom = (2 * hw) / shownM; cam.lookAt(tx, 0, tz); cam.updateProjectionMatrix();
        const px = await v.renderToPixels(W, H), col = W / 2;
        const water = (row) => { const o = 4 * (row * W + col); return Math.max(px[o + 1], px[o + 2]) - px[o]; };
        let run = 0, best = 0;
        for (let row = 0; row < H; row++) { if (water(row) > WATER_MIN) { run++; best = Math.max(best, run); } else run = 0; }
        return { px: best, ground: Math.max(water(0), water(H - 1)), mid: water(H / 2), pxPerM: W / shownM };
      };
      for (const [key, Q] of [['below', Q_BELOW], ['above', Q_ABOVE]]) {
        w.water.reset(); ch.setField({ on, dir, width, bedDepth });
        const sp = new Float32Array(n); sp[trough[1]] = Q; w.water.setSpringField(sp);
        const steps = Math.round(RUN_S / w.water.dt);
        for (let s = 0; s < steps; s += 2000) { w.water.step(Math.min(2000, steps - s)); await q.onSubmittedWorkDone(); }
        out[key] = await across(SHOWN_M);
        if (key === 'below') out.whole = await across(4 * L);
      }
      // 4. In 3D, the water's look, as W4, on the same channel in a valley floor: banks BANK_M high (the
      // trough's 5 m walls make a notch whose near face is seen edge-on from 40 degrees, and hides the
      // strip's near half: not a stream in a valley).
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = 100 + (N - i) * DX * SLOPE + (j === y0 ? 0 : BANK_M);
      await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
      w.setWalls({ west: true, north: true, south: true });
      w.erosion.setEnabled(false); w.ecology.setFeedbacks(false);
      w.water.setInfiltration(0); w.water.setEvaporation(0); w.water.setRain({ on: false });
      w.channel.frozen = true; w.water.reset(); w.channel.setField({ on, dir, width, bedDepth });
      { const sp = new Float32Array(n); sp[trough[1]] = Q_BELOW; w.water.setSpringField(sp); }
      { const steps = Math.round(RUN_S / w.water.dt); for (let s = 0; s < steps; s += 2000) { w.water.step(Math.min(2000, steps - s)); await q.onSubmittedWorkDone(); } }
      v.setOverlay('water'); w.setView('orbit');
      const g = await w.terrain.readGround(), ty = g[y0 * N + N / 2] * v.exaggeration.value, el = 40 * Math.PI / 180, cam = v.orbitCamera;
      out.w4 = [];
      for (const km of W4_KM) {
        const d = km * 1000;
        cam.fov = 40; cam.position.set(tx, ty + d * Math.sin(el), tz + d * Math.cos(el));   // looking north across the channel
        v.orbitControls.target.set(tx, ty, tz); cam.lookAt(tx, ty, tz); cam.updateProjectionMatrix();
        const px = await v.renderToPixels(W, H), col = W / 2;
        const blue = (row) => { const o = 4 * (row * W + col); return Math.min(px[o + 2] - px[o], px[o + 2] - px[o + 1]); };
        let run = 0, best = 0;
        for (let row = 0; row < H; row++) { if (blue(row) > BLUE_MIN) { run++; best = Math.max(best, run); } else run = 0; }
        let top = 0; for (let row = 0; row < H; row++) if (blue(row) > blue(top)) top = row;
        const near = []; for (let row = top - 4; row <= top + 4; row++) { const o = 4 * (row * W + col); near.push(`${px[o]},${px[o + 1]},${px[o + 2]}`); }
        out.w4.push({ km, px: best, real: WIDTH_M / (2 * d * Math.tan(20 * Math.PI / 180)) * H, near: near.join(' '), top });
      }
      return out;
    } finally {
      if (w.channel) w.channel.frozen = false;
      w.view.setOverlay('water'); w.setView('orbit'); w.view.setCursorVisible(true);
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { N, DX, SLOPE, WALL_M, WIDTH_M, BED_M, Q_BELOW, Q_ABOVE, RUN_S, W, H, SHOWN_M, WATER_MIN, W4_KM, BLUE_MIN, BANK_M });
  const want = WIDTH_M * r.below.pxPerM, cellPx = DX * r.above.pxPerM;
  if (!(r.below.mid > WATER_MIN) || !(r.below.ground <= WATER_MIN)) throw new Error(`below bankfull the trough's middle reads ${r.below.mid} and the dry ground ${r.below.ground} (green or blue over red; water over ${WATER_MIN}): nothing measured`);
  if (Math.abs(r.below.px - want) > 2 * TOL_PX) throw new Error(`below bankfull the water drawn is ${r.below.px} px across, the channel ${WIDTH_M} m is ${want} px`);
  if (!(r.above.px >= cellPx - 2 * TOL_PX)) throw new Error(`above bankfull the water drawn is ${r.above.px} px across, under the cell's ${cellPx} px`);
  if (!(r.whole.px >= 1)) throw new Error(`zoomed out (the channel ${(WIDTH_M * r.whole.pxPerM).toFixed(2)} px at its width) the channel is not drawn`);
  for (const s of r.w4) if (!(s.px >= STRIP_MIN_PX)) throw new Error(`in 3D at ${s.km} km (as W4) the base-flow strip is ${s.px} px across in the stream's colour, under the floor's ${STRIP_MIN_PX} (the channel ${s.real.toFixed(1)} px at its width; rows about the bluest, ${s.top}: ${s.near})`);
  return {
    w4: r.w4.map((s) => `${s.km} km: ${s.px} px across (the channel ${s.real.toFixed(1)} px at its width)`).join('; '),
    below: `${r.below.px} px across at ${r.below.pxPerM} px/m: ${(r.below.px / r.below.pxPerM).toFixed(2)} m for a channel ${WIDTH_M} m wide in a cell ${DX} m wide`,
    above: `${r.above.px} px across: ${(r.above.px / r.above.pxPerM).toFixed(1)} m, the cell's ${DX} m and more (the water's surface runs between cell centres)`,
    zoomedOut: `${r.whole.px} px across at ${r.whole.pxPerM.toFixed(3)} px/m (the channel ${(WIDTH_M * r.whole.pxPerM).toFixed(2)} px at its width)`,
  };
}
