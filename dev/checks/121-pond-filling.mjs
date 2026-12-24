// A filling pond on a channel holds the leaf while it fills, then sends it on from where it spills
// (decision 131). Before, a pond with more coming in than going out had no way out: 15 to 41 % of the
// overview's cells. In Node, on made ground (a plane down to the open east edge), with the pipes' flows
// given (g.flux): water comes into the pond and none leaves.
// 1. A pit in the ground on a channel: the time to the edge there is the fill time to the rim, the
//    lowest of its neighbours (V_rim - V) / I, plus the full pond's V_rim / I, plus the time from the
//    cell beyond the rim; the walk the same, its wait counted as `fill`, to the edge.
// 2. A pit in a channel's bed (the bed deeper than the next cell's, the ground a plain slope): the
//    rim is the next cell's bed, the water passing through the channel link as model/water.js has
//    it, not the ground, and the volume fills the channel's width.
// 3. Too little coming in (the hold over LEAF_FILL_MAX_S): no way out, the field and the walk.
// 4. Off the channels (a small drainage): no way out, as a dry hollow off the channels.
import { walkLeaf, edgeTimes, filledGround, drainageArea, LEAF_FILL_MAX_S } from '../../model/leaf.js';
import { PIPES } from '../../model/pipes.js';

export const name = 'a filling pond on a channel holds the leaf until it fills, then sends it on from its rim';

const N = 40, DX = 10, SLOPE = 0.01;   // cells, m, m/m; chosen
const PIT_M = 1;                       // m the pit's ground lies below the plane; chosen
const POND_M = 0.5;                    // m of still water in the pit; chosen (over LEAF_POND_M, under PIT_M)
const I = 0.002;                       // m^3/s coming into the pond; chosen
const TOL = 1e-6;                      // relative; float32 times summed; chosen
const E = PIPES.findIndex((p) => p.ox === 1 && p.oy === 0);
const plane = (i) => 100 + (N - i) * DX * SLOPE;

function land(area) {
  const n = N * N, ground = new Float32Array(n);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) ground[j * N + i] = plane(i);
  const open = { east: true, west: false, north: false, south: false };
  return { N, dx: DX, ground, open, area: new Float32Array(n).fill(area), depth: new Float32Array(n), vel: new Float32Array(2 * n),
    flux: { i: new Float32Array(8 * n) }, sheetN: () => 0.4, paved: () => false, velKnown: true };
}
const at = (i, j) => j * N + i;
const finish = (g) => { g.filled = filledGround(g.ground, N, g.open); g.rec = drainageArea(g.filled, N, DX).rec; return g; };
const near = (a, b) => Math.abs(a - b) <= TOL * Math.abs(b);

// The pit at (20, 20), its water coming in from the west through the east pipe of (19, 20).
function pit(area, inflow) {
  const g = land(area), P = at(20, 20);
  g.ground[P] -= PIT_M; g.depth[P] = POND_M; g.flux.i[8 * at(19, 20) + E] = inflow;
  return { g: finish(g), P };
}

export async function run() {
  const out = {};
  // 1. A pit in the ground.
  {
    const { g, P } = pit(1e7, I), T = edgeTimes(g);
    const rim = g.ground[at(21, 20)], V = POND_M * DX * DX, need = (rim - (g.ground[P] + POND_M)) * DX * DX,   // the grounds as stored (float32)
      hold = need / I + (V + need) / I;
    const beyond = [at(22, 19), at(22, 20), at(22, 21)].map((k) => T[k]);
    if (!beyond.every((t) => near(t, beyond[0]))) throw new Error(`the cells beyond the rim differ in their time to the edge (${beyond.join(', ')} s): the case cannot say which the pond spills into`);
    if (!Number.isFinite(T[P])) throw new Error('a filling pond on a channel has no way out in the time to the edge');
    if (!near(T[P], hold + beyond[0])) throw new Error(`the filling pond's time to the edge is ${T[P]} s; its fill to the rim, ${need / I} s, the full pond's ${(V + need) / I} s and ${beyond[0]} s from beyond the rim give ${hold + beyond[0]} s`);
    const r = walkLeaf(g, [20.5 * DX, 20.5 * DX]);
    if (r.end !== 'edge') throw new Error(`the leaf in a filling pond on a channel ended '${r.end}'`);
    if (!near(r.parts.fill, hold)) throw new Error(`the leaf waited ${r.parts.fill} s for the pond to fill, its hold is ${hold} s`);
    out.ground = `a pit 1 m deep, ${POND_M} m of water, ${I} m3/s in: held ${Math.round(hold)} s (fill ${Math.round(need / I)} s, full ${Math.round((V + need) / I)} s), ${Math.round(T[P])} s to the edge; the leaf to the edge, ${Math.round(r.parts.fill)} s waiting`;
  }
  // 2. A pit in a channel's bed: the channel runs east through (20..23, 20), its bed 1 m deep at
  //    (20, 20) and 0.5 m below that; the ground is the plain slope.
  {
    const g = finish(land(1e7)), n = N * N, j = 20, P = at(20, j), O = at(21, j), W_M = 2, HB = 1, HB_NEXT = 0.5, H = 0.2;   // m: the channel's width, the bed's depths, the water in P's channel; chosen
    g.chan = { on: new Uint8Array(n), dir: new Uint8Array(n), width: new Float32Array(n), bedDepth: new Float32Array(n), flow: new Float32Array(n) };
    for (let i = 20; i <= 23; i++) { const k = at(i, j); g.chan.on[k] = 1; g.chan.dir[k] = E; g.chan.width[k] = W_M; g.chan.bedDepth[k] = i === 20 ? HB : HB_NEXT; }
    g.depth[P] = H * W_M / DX; g.flux.i[8 * at(19, j) + E] = I;
    const T = edgeTimes(g), rim = g.ground[O] - HB_NEXT, bed = g.ground[P] - HB, V = g.depth[P] * DX * DX, need = (rim - bed) * W_M * DX - V, hold = need / I + (V + need) / I;
    if (!(rim > bed + H && rim < g.ground[at(21, j - 1)])) throw new Error('the bed pit is not one: the next bed must be over the water and under the ground beside it');
    const into = at(22, j);
    if (!Number.isFinite(T[P])) throw new Error('a filling pond in a channel\'s bed has no way out in the time to the edge');
    if (!near(T[P], hold + T[into])) throw new Error(`the bed pit's time to the edge is ${T[P]} s; filled to the next cell's bed (${need} m3 at ${I} m3/s) it is ${hold + T[into]} s`);
    const r = walkLeaf(g, [20.5 * DX, (j + 0.5) * DX]);
    if (r.end !== 'edge' || !near(r.parts.fill, hold)) throw new Error(`the leaf in the bed pit ended '${r.end}' after ${r.parts.fill} s waiting, its hold ${hold} s`);
    out.bed = `a channel's bed 0.5 m deeper than the next: the rim is the next bed, ${need.toFixed(1)} m3 to fill over the channel's ${W_M} m, held ${Math.round(hold)} s, ${Math.round(T[P])} s to the edge; the leaf the same`;
  }
  // 3. Too little coming in.
  {
    const V = POND_M * DX * DX, need = (plane(21) - (plane(20) - PIT_M + POND_M)) * DX * DX, tiny = (2 * need + V) / (1.01 * LEAF_FILL_MAX_S);   // m^3/s: the hold, (need + V + need) / I, 1 % over the cut-off
    const { g, P } = pit(1e7, tiny), T = edgeTimes(g), r = walkLeaf(g, [20.5 * DX, 20.5 * DX]);
    if (Number.isFinite(T[P]) || r.end !== 'pond') throw new Error(`a pond filling at ${tiny} m3/s (the hold over ${LEAF_FILL_MAX_S} s): the time to the edge ${T[P]} s, the leaf ended '${r.end}'`);
    const { g: g2, P: P2 } = pit(1e7, (2 * need + V) / (0.99 * LEAF_FILL_MAX_S));   // and 1 % under it
    if (!Number.isFinite(edgeTimes(g2)[P2])) throw new Error('a pond whose hold is just under LEAF_FILL_MAX_S has no way out');
    out.cutoff = `filling at ${tiny.toExponential(2)} m3/s (the hold 1 % over a year): no way out, the leaf kept; 1 % under: a way out`;
  }
  // 4. Off the channels.
  {
    const { g, P } = pit(1e3, I), T = edgeTimes(g), r = walkLeaf(g, [20.5 * DX, 20.5 * DX]);
    if (Number.isFinite(T[P]) || r.end !== 'pond') throw new Error(`a filling pond off the channels: the time to the edge ${T[P]} s, the leaf ended '${r.end}'`);
    out.offChannel = 'a filling pond with 0.001 km2 draining to it: no way out, the leaf kept';
  }
  return out;
}
