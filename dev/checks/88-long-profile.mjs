// The long profile (stage 4 part 5; longProfile in model/leaf.js, drawProfile in view/sectionView.js).
// In Node, on a made-up valley draining west with a wet channel along its floor:
// 1. The samples lie on the leaf's path, a cell width apart; the ground at each is the height of the
//    cell under it; the time at each of the walk's points is the walk's; the last is the walk's whole
//    trip. On the wet channel the flow is the flux across it by hand (5 cells x 0.5 m x 1 m/s x 30 m).
// In the page, on Doyles River with its streams filled (paused, so the water does not move):
// 2. A click with the look tool opens the card, "follow downstream" draws the profile in the section
//    panel. Its ground equals the page's ground read back at every sample, its travel time equals the
//    leaf's from the same cell (dropLeafAt), and it ends at the map's edge.
// 3. Closing the card hides the profile; the section tool shows the straight section instead.
import { walkLeaf, longProfile, flowAcross, filledGround, drainageArea, LEAF_CHANNEL_M2 } from '../../model/leaf.js';

export const name = 'the long profile: the leaf path sampled, its ground and travel time';

const N = 64, DX = 30;                  // the made-up valley: cells, m a cell
const SLOPE_DOWN = 0.01, SLOPE_SIDE = 0.05;   // m/m down the valley (west) and up its sides; chosen
const WET_ROWS = [30, 34], WET_DEPTH = 0.5, WET_SPEED = 1;   // the channel's rows, m, m/s; chosen

export async function run(page) {
  const out = {};
  // 1. Node.
  const ground = new Float32Array(N * N), depth = new Float32Array(N * N), vel = new Float32Array(2 * N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    ground[k] = 100 + SLOPE_DOWN * i * DX + SLOPE_SIDE * Math.abs(j - 32) * DX;
    if (j >= WET_ROWS[0] && j <= WET_ROWS[1]) { depth[k] = WET_DEPTH; vel[2 * k] = -WET_SPEED; }
  }
  const open = { north: false, south: false, west: true, east: false };
  const filled = filledGround(ground, N, open), { area, rec } = drainageArea(filled, N, DX);
  const g = { N, dx: DX, ground, filled, area, rec, depth, vel, open, sheetN: () => 0.4, paved: () => false };
  const start = [50.5 * DX, 12.5 * DX];
  const walk = walkLeaf(g, start), p = longProfile(g, start);
  if (walk.end !== 'edge' || p.end !== 'edge') throw new Error(`the made-up valley's walk ended at ${walk.end}, the profile at ${p.end}`);
  if (Math.abs(p.seconds - walk.seconds) > 1e-9 * walk.seconds || p.t[p.n - 1] !== Math.fround(walk.seconds)) throw new Error(`the profile's trip ${p.seconds} s against the walk's ${walk.seconds} s`);
  const P = walk.points, cum = [0];
  for (let q = 1; q < P.length; q++) cum.push(cum[q - 1] + Math.hypot(P[q][0] - P[q - 1][0], P[q][1] - P[q - 1][1]));
  let worstOff = 0, worstT = 0, wetFlow = null;
  for (let s = 0; s < p.n; s++) {
    if (s > 0 && s < p.n - 1 && Math.abs(p.along[s] - p.along[s - 1] - DX) > 1e-3) throw new Error(`samples ${s - 1} and ${s} are ${p.along[s] - p.along[s - 1]} m apart, not a cell (${DX} m)`);
    // On the path: the distance to the walk's polyline.
    let near = Infinity;
    for (let q = 1; q < P.length; q++) {
      const ax = P[q - 1][0], az = P[q - 1][1], bx = P[q][0] - ax, bz = P[q][1] - az, L2 = bx * bx + bz * bz;
      const f = L2 > 0 ? Math.max(0, Math.min(1, ((p.x[s] - ax) * bx + (p.z[s] - az) * bz) / L2)) : 0;
      near = Math.min(near, Math.hypot(p.x[s] - ax - f * bx, p.z[s] - az - f * bz));
    }
    worstOff = Math.max(worstOff, near);
    const i = Math.min(N - 1, Math.max(0, Math.floor(p.x[s] / DX))), j = Math.min(N - 1, Math.max(0, Math.floor(p.z[s] / DX))), k = j * N + i;
    if (p.ground[s] !== ground[k]) throw new Error(`sample ${s}: ground ${p.ground[s]} m, the cell under it ${ground[k]} m`);
    if (wetFlow === null && j === 32 && i < 40 && area[k] >= LEAF_CHANNEL_M2) wetFlow = { got: p.flow[s], byFn: flowAcross(g, k).discharge };
  }
  if (worstOff > 1e-3) throw new Error(`a sample lies ${worstOff} m off the leaf's path`);
  // The time at each of the walk's points: the profile's, interpolated at that distance.
  for (let q = 0; q < P.length; q++) {
    let s = 0; while (s < p.n - 2 && p.along[s + 1] <= cum[q]) s++;
    const f = p.along[s + 1] > p.along[s] ? Math.min(1, (cum[q] - p.along[s]) / (p.along[s + 1] - p.along[s])) : 1;
    const t = p.t[s] + (p.t[s + 1] - p.t[s]) * f;
    if (!(q < P.length - 1 && cum[q + 1] === cum[q])) worstT = Math.max(worstT, Math.abs(t - P[q][2]));   // a wait in place is a jump: skip its first point
  }
  if (worstT > 1e-3 * Math.max(1, walk.seconds)) throw new Error(`the profile's time differs from the walk's by ${worstT} s at a point`);
  const want = (WET_ROWS[1] - WET_ROWS[0] + 1) * WET_DEPTH * WET_SPEED * DX;
  if (!wetFlow || Math.abs(wetFlow.got - want) > 1e-3 * want) throw new Error(`the flow on the wet channel is ${wetFlow?.got} m3/s, want ${want}`);
  out.node = `${p.n} samples over ${p.metres.toFixed(0)} m, all on the walk's path (worst ${worstOff.toExponential(1)} m), its time at every point to ${worstT.toExponential(1)} s, trip ${p.seconds.toFixed(0)} s as the walk's; flow on the channel ${wetFlow.got.toFixed(2)} m3/s (${want} by hand)`;

  // 2. The page.
  const q = await page.evaluate(async () => {
    const w = window.watershed, L = await import('/model/leaf.js'), { Vector3 } = await import('three'), res = {};
    await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
    w.resume();
    try {
      w.setRain(false); await w.fillStreams();
    } finally { w.pause(); }
    // The water run past the leaf's not-yet-known time (a spun-up start's water is put down at rest).
    { const q = w.renderer.backend.device.queue; for (let s = 0; s < L.LEAF_KNOWN_AFTER_S / w.water.dt; s += 200) { w.water.step(200); await q.onSubmittedWorkDone(); } }
    const T = w.terrain, N = T.size, dx = T.cellSize, nm = w.names, id = nm.table.indexOf('Doyles River') + 1;
    const ground = await T.readGround(), { area } = L.drainageArea(L.filledGround(ground, N, T.openEdges), N, dx);
    let best = -1; for (let k = 0; k < N * N; k++) if (nm.grid[k] === id && (best < 0 || area[k] > area[best])) best = k;
    let mid = best; for (let k = 0; k < N * N; k++) if (nm.grid[k] === id && Math.abs(area[k] - area[best] / 2) < Math.abs(area[mid] - area[best] / 2)) mid = k;
    w.setTool('look'); w.setView('plan'); w.view.resetView();
    w.resume(); for (let f = 0; f < 3; f++) await new Promise((r) => requestAnimationFrame(r)); w.pause();
    const v = new Vector3(((mid % N) + 0.5) * dx, ground[mid] * w.view.exaggeration.value, (Math.floor(mid / N) + 0.5) * dx).project(w.view.camera), r = w.renderer.domElement.getBoundingClientRect();
    res.click = [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
    res.size = N;
    return res;
  });
  await page.mouse.click(...q.click);
  await page.waitForFunction(() => !document.getElementById('stream-card').hidden, null, { timeout: 15000 }).catch(() => {});
  if (await page.evaluate(() => document.getElementById('stream-card').hidden)) throw new Error('a click on Doyles River showed no card');
  const t0 = Date.now();
  await page.click('#stream-card-follow');
  await page.waitForFunction(() => !!window.watershed.profile, null, { timeout: 30000 }).catch(() => {});
  const ms = Date.now() - t0;
  const r = await page.evaluate(async () => {
    const w = window.watershed, p = w.profile, T = w.terrain, N = T.size, dx = T.cellSize;
    if (!p) return { error: '"follow downstream" drew no profile' };
    const shown = !document.getElementById('section').hidden;
    const ground = await T.readGround();
    let worst = 0, at = -1;
    for (let s = 0; s < p.n; s++) {
      const i = Math.min(N - 1, Math.max(0, Math.floor(p.x[s] / dx))), j = Math.min(N - 1, Math.max(0, Math.floor(p.z[s] / dx)));
      const d = Math.abs(p.ground[s] - ground[j * N + i]); if (d > worst) { worst = d; at = s; }
    }
    const c = w.card, from = [(c.cell % N + 0.5) * dx, (Math.floor(c.cell / N) + 0.5) * dx];
    const trip = await w.dropLeafAt(...from);
    let qMax = 0; for (let s = 0; s < p.n; s++) qMax = Math.max(qMax, p.flow[s]);
    const res = { shown, n: p.n, metres: p.metres, seconds: p.seconds, end: p.end, worst, at, leaf: { seconds: trip.seconds, end: trip.end, metres: trip.metres }, qMax, cardLine: c.lines[0], cardTrip: c.trip.seconds };
    // 3. Closing the card hides it; the section tool shows the straight one.
    document.getElementById('stream-card-close').click();
    res.afterClose = { hidden: document.getElementById('section').hidden, profile: !!w.profile };
    w.setTool('section'); res.sectionTool = { hidden: document.getElementById('section').hidden, profile: !!w.profile };
    w.setTool('look');
    return res;
  });
  if (r.error) throw new Error(r.error);
  if (!r.shown) throw new Error('the profile was worked out but the section panel is hidden');
  if (r.worst !== 0) throw new Error(`the profile's ground differs from the page's by ${r.worst} m at sample ${r.at} of ${r.n}`);
  if (r.end !== 'edge' || r.leaf.end !== 'edge') throw new Error(`from Doyles River the profile ends at ${r.end}, the leaf at ${r.leaf.end}`);
  if (Math.abs(r.seconds - r.leaf.seconds) > 1e-6 * r.leaf.seconds) throw new Error(`the profile's travel time ${r.seconds} s against the leaf's ${r.leaf.seconds} s`);
  if (r.n < 2) throw new Error(`the profile has ${r.n} samples`);
  if (!r.afterClose.hidden || r.afterClose.profile) throw new Error(`closing the card left the profile shown (${JSON.stringify(r.afterClose)})`);
  if (r.sectionTool.hidden || r.sectionTool.profile) throw new Error(`the section tool did not show the straight section (${JSON.stringify(r.sectionTool)})`);
  out.page = `${r.cardLine}: ${r.n} samples over ${(r.metres / 1000).toFixed(2)} km to the edge in ${(r.seconds / 3600).toFixed(2)} h, the leaf's ${(r.leaf.seconds / 3600).toFixed(2)} h exactly; ground equal at every sample; flow up to ${r.qMax.toFixed(3)} m3/s; shown ${ms} ms after the click`;
  out.panel = 'closing the card hides the profile; the section tool shows the straight section';
  return out;
}
