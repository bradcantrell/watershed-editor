// Drop a leaf (stage 4 part 1, model/leaf.js; decision 100).
// On made-up grids (in Node, the walk alone):
// 1. A dry tilted plane: the time is TR-55's by hand, sheet flow over the first 300 ft (eq. 3-3)
//    then shallow concentrated flow (Appendix F), to 1 %.
// 2. A channel of moving water: time = length / speed, to 1 %.
// 3. A pond of known volume and outflow on the way adds V / Q, to 5 %.
// 4. A dry hollow in the way, off the channels, ends the trip there ('hollow').
// In the page:
// 5. A wall across the leaf's way on Doyles River changes its trip (the leaf waits while the hollow
//    behind the wall fills from the base flow, decision 101), and undoing the wall gives the old trip back.
// 6. On every shipped real scene and grown seed, leaves from LEAF_STARTS seeded spots all reach an
//    edge or a pond (never the step cap, never a dry hollow on ground as shipped).
import { walkLeaf, filledGround, drainageArea, sheetSeconds, shallowSpeed, TR55_SHEET_MAX_FT, FT, LEAF_CHANNEL_M2 } from '../../model/leaf.js';

export const name = 'drop a leaf: travel times by TR-55, the live water and ponds';

const LEAF_STARTS = 25;   // spots per landscape; chosen

const OPEN = { north: true, south: true, west: true, east: true };
function plane(N, dx, slope) {   // falling to the east, flat across
  const g = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) g[j * N + i] = 100 + (N - 1 - i) * dx * slope;
  return g;
}
const grid = (N, dx, ground, depth = null, vel = null) => {
  const filled = filledGround(ground, N, OPEN);
  return { N, dx, ground, filled, area: drainageArea(filled, N, dx).area, depth: depth ?? new Float32Array(N * N), vel: vel ?? new Float32Array(2 * N * N), open: OPEN, sheetN: () => 0.24, paved: () => false };
};

export async function run(page) {
  const out = {};
  // 1. Dry plane, from x = 5 dx to the east edge, along a row away from the open north and south.
  {
    const N = 64, dx = 10, s = 0.05, g = grid(N, dx, plane(N, dx, s)), j = 32, i0 = 5;
    const tr = walkLeaf(g, [(i0 + 0.5) * dx, (j + 0.5) * dx]);
    if (tr.end !== 'edge') throw new Error(`dry plane: the leaf ended '${tr.end}', not at the edge`);
    // The walk ends a step past the last cell centre; it is timed up to that centre.
    const length = (N - 1 - i0) * dx, sheetL = Math.min(length, TR55_SHEET_MAX_FT * FT);
    const want = sheetSeconds(sheetL, 0.24, s) + (length - sheetL) / shallowSpeed(s);
    if (Math.abs(tr.seconds - want) / want > 0.01) throw new Error(`dry plane: ${tr.seconds.toFixed(0)} s, TR-55 by hand ${want.toFixed(0)} s`);
    out.dryPlane = `${(tr.seconds / 60).toFixed(1)} min over ${length} m at 5 % (TR-55 by hand ${(want / 60).toFixed(1)})`;
  }
  // 2. A channel of moving water: 1 m/s east everywhere, 0.5 m deep, on a plane steep enough that
  //    every cell drains over LEAF_CHANNEL_M2 only far down; so the area is set by hand here.
  {
    const N = 64, dx = 10, g = grid(N, dx, plane(N, dx, 0.01)), j = 32, i0 = 3;
    g.area = new Float32Array(N * N).fill(2 * LEAF_CHANNEL_M2);
    for (let k = 0; k < N * N; k++) { g.depth[k] = 0.5; g.vel[2 * k] = 1; }
    const tr = walkLeaf(g, [(i0 + 0.5) * dx, (j + 0.5) * dx]);
    const want = (N * dx - (i0 + 0.5) * dx) / 1;
    if (tr.end !== 'edge' || Math.abs(tr.seconds - want) / want > 0.01) throw new Error(`moving water: '${tr.end}' after ${tr.seconds.toFixed(1)} s, want the edge after ${want.toFixed(1)} s`);
    out.movingWater = `${tr.seconds.toFixed(1)} s for ${want.toFixed(0)} m at 1 m/s`;
  }
  // 3. A pond in that channel: 10 x 10 cells, 2 m deep and still; it drains east through its outlet
  //    column at 1 m/s, 0.5 m deep: Q = 10 cells x 0.5 m x 1 m/s x 10 m = 50 m^3/s; V = 100 x 2 x 100.
  {
    const N = 64, dx = 10, g = grid(N, dx, plane(N, dx, 0.01));
    g.area = new Float32Array(N * N).fill(2 * LEAF_CHANNEL_M2);
    for (let k = 0; k < N * N; k++) { g.depth[k] = 0.5; g.vel[2 * k] = 1; }
    for (let j = 27; j < 37; j++) for (let i = 20; i < 30; i++) { const k = j * N + i; g.depth[k] = 2; g.vel[2 * k] = 0; }
    const tr = walkLeaf(g, [(10.5) * dx, (32.5) * dx]);
    const V = 100 * 2 * dx * dx, Q = 10 * 0.5 * 1 * dx;
    // The outflow also counts the cells beside the pond's north and south sides that move east
    // (their v . n is 0 there), so Q is the outlet column's alone.
    if (Math.abs(tr.parts.pond - V / Q) / (V / Q) > 0.05) throw new Error(`pond: ${tr.parts.pond.toFixed(0)} s in the pond, V / Q = ${(V / Q).toFixed(0)} s`);
    out.pond = `${tr.parts.pond.toFixed(0)} s in a pond of ${V} m3 with ${Q} m3/s out (V / Q ${(V / Q).toFixed(0)} s)`;
  }
  // 4. A dry hollow on the plane: a pit 3 m deep across the way.
  {
    const N = 64, dx = 10, ground = plane(N, dx, 0.05);
    for (let j = 20; j < 45; j++) for (let i = 30; i < 34; i++) ground[j * N + i] -= 3;
    const tr = walkLeaf(grid(N, dx, ground), [5.5 * dx, 32.5 * dx]);
    if (tr.end !== 'hollow') throw new Error(`dry hollow: the leaf ended '${tr.end}', not in the hollow`);
    out.hollow = `ended in the hollow after ${tr.metres.toFixed(0)} m`;
  }

  // 5. A wall across the way, then undone.
  const wall = await page.evaluate(async () => {
    const w = window.watershed, q = w.renderer.backend.device.queue;
    const { pickDown } = await import('/dev/lib/helpers.js');
    await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: false });   // conditioned ground (the noise hills keep real hollows), from the relaxed start: the spun-up state's still pools would keep the leaf before the wall (decision 107)
    const T = w.terrain, LL = T.extent, start = [0.5 * LL, 0.3 * LL];
    const a = await w.dropLeafAt(...start);
    // Across the path a third of the way along it.
    const p = a.points[Math.floor(a.points.length / 3)], p2 = a.points[Math.floor(a.points.length / 3) + 2];
    const dxp = p2[0] - p[0], dzp = p2[1] - p[1], len = Math.hypot(dxp, dzp) || 1, nx = -dzp / len, nz = dxp / len, half = 400;
    T.setLine({ height: 15, width: 30 }); T.saveUndo();
    await pickDown(T, p[0] - nx * half, p[1] - nz * half); T.lineBegin();
    await pickDown(T, p[0] + nx * half, p[1] + nz * half); T.lineStep('wall');
    await q.onSubmittedWorkDone();
    const b = await w.dropLeafAt(...start);
    w.undo(); await q.onSubmittedWorkDone();
    const c = await w.dropLeafAt(...start);
    return { a: { end: a.end, s: a.seconds, m: a.metres }, b: { end: b.end, s: b.seconds, m: b.metres }, c: { end: c.end, s: c.seconds, m: c.metres } };
  });
  if (wall.a.end !== 'edge') throw new Error(`Doyles River: the leaf ended '${wall.a.end}' before the wall`);
  if (wall.b.end === 'edge' && Math.abs(wall.b.s - wall.a.s) < 0.01 * wall.a.s) throw new Error(`a wall across its way did not change the leaf's trip (${JSON.stringify(wall)})`);
  if (wall.c.end !== wall.a.end || Math.abs(wall.c.s - wall.a.s) > 1e-6 * wall.a.s) throw new Error(`undoing the wall did not give the old trip back (${JSON.stringify(wall)})`);
  out.wall = `${(wall.a.s / 3600).toFixed(2)} h to the edge; with the wall '${wall.b.end}' after ${(wall.b.m / 1000).toFixed(2)} km; undone, ${(wall.c.s / 3600).toFixed(2)} h again`;

  // 6. Every shipped landscape: leaves reach an edge or a pond.
  const ends = await page.evaluate(async (n) => {
    const w = window.watershed, { rng } = await import('/dev/lib/helpers.js'), res = {};
    const lands = [['doyles', { kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' }], ['moormans', { kind: 'scene', scene: 'scenes/rivanna-moormans/scene.json' }], ['overview', { kind: 'scene', scene: 'scenes/rivanna-overview/scene.json' }],
      ...[1, 2, 3, 4].map((s) => [`grown-${s}`, { kind: 'grown', seed: s }])];
    for (const [name, opts] of lands) {
      await w.newLandscape(opts);
      // The water run past the leaf's not-yet-known time (a spun-up start's water is put down at rest).
      const { LEAF_KNOWN_AFTER_S } = await import('/model/leaf.js'), q = w.renderer.backend.device.queue;
      for (let s = 0; s < LEAF_KNOWN_AFTER_S / w.water.dt; s += 200) { w.water.step(200); await q.onSubmittedWorkDone(); }
      const L = w.terrain.extent, r = rng(7), count = {}; let worst = 0, ms = 0;
      for (let k = 0; k < n; k++) {
        const t0 = performance.now();
        const tr = await w.dropLeafAt((0.05 + 0.9 * r()) * L, (0.05 + 0.9 * r()) * L);
        ms = Math.max(ms, performance.now() - t0);
        count[tr.end] = (count[tr.end] ?? 0) + 1; worst = Math.max(worst, tr.seconds);
      }
      res[name] = { count, worstH: +(worst / 3600).toFixed(1), ms: Math.round(ms), size: w.terrain.size };
    }
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    return res;
  }, LEAF_STARTS);
  for (const [name, r] of Object.entries(ends)) {
    const bad = Object.entries(r.count).filter(([e]) => e !== 'edge' && e !== 'pond');
    if (bad.length) throw new Error(`${name}: leaves ended ${JSON.stringify(r.count)} (only the edge or a pond as shipped)`);
  }
  out.shipped = Object.fromEntries(Object.entries(ends).map(([k, r]) => [k, `${JSON.stringify(r.count)}, longest ${r.worstH} h, slowest drop ${r.ms} ms at ${r.size}`]));
  return out;
}
