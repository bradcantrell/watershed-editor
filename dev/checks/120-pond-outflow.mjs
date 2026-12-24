// A pond's way out as the water's own pipes have it (open item 44). The shipped scenes held 20 to 82 %
// of their cells with no way out: ponds counted their outflow through 4 sides while the water runs
// through 8 pipes, a pond's outlet could lead straight back into it, and a pond on an open edge did
// not count the water leaving off the map. In Node, on made ground (a plane down to the open east
// edge, every cell a channel by its drainage), with the pipes' flows given (g.flux):
// 1. A one-cell pond whose water leaves only through a diagonal pipe: a way out, the time to the edge
//    there its V / Q plus the time from the cell it drains to (edgeTimes, to float32), and the walk to
//    the edge too. With velocities alone (no pipes' flows) the same pond keeps the leaf: the case
//    finds the 4 sides' fault.
// 2. Still water touching only across a corner, over a diagonal line of dry dam cells: two ponds
//    where their surfaces differ by more than LEAF_LEVEL_M, one where they are level.
// 3. A pond whose outlet's own way (its channel's direction) leads back into it: the time to the edge
//    has a way out there, as the walk.
// 4. A pond on the open edge whose water leaves off the map, fed what it loses (so full, not
//    filling): the walk reaches the edge with the pond's V / Q counted, and the time to the edge is that V / Q inside the pond.
import { walkLeaf, edgeTimes, pondAround, filledGround, drainageArea, LEAF_LEVEL_M } from '../../model/leaf.js';
import { PIPES } from '../../model/pipes.js';

export const name = 'a pond drains through the water\'s own pipes: across corners, never back into itself, off the open edge';

const N = 40, DX = 10, SLOPE = 0.01;   // cells, m, m/m; chosen
const POND_M = 0.5;                    // m of still water in a pond; chosen (over LEAF_POND_M)
const Q = 0.01;                        // m^3/s leaving a pond; chosen
const FLOW = 0.5;                      // m/s in the moving water; chosen
const STREAM_M = 0.2;                  // m of moving water; chosen
const TOL = 1e-6;                      // relative; float32 times summed; chosen
const SE = PIPES.findIndex((p) => p.ox === 1 && p.oy === 1), E = PIPES.findIndex((p) => p.ox === 1 && p.oy === 0), W = PIPES.findIndex((p) => p.ox === -1 && p.oy === 0);

function land() {
  const n = N * N, ground = new Float32Array(n);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) ground[j * N + i] = 100 + (N - i) * DX * SLOPE;
  const open = { east: true, west: false, north: false, south: false }, filled = filledGround(ground, N, open), { rec } = drainageArea(filled, N, DX);
  return { N, dx: DX, ground, filled, rec, area: new Float32Array(n).fill(1e7), depth: new Float32Array(n), vel: new Float32Array(2 * n), open,
    flux: { i: new Float32Array(8 * n) }, sheetN: () => 0.4, paved: () => false, velKnown: true };
}
const at = (i, j) => j * N + i;
const stream = (g, j, from) => { for (let i = from; i < N; i++) { const k = at(i, j); g.depth[k] = STREAM_M; g.vel[2 * k] = FLOW; g.flux.i[8 * k + E] = STREAM_M * FLOW * DX; } };

export async function run() {
  const out = {};
  // 1. Out through a diagonal pipe only.
  {
    const g = land(), P = at(20, 20), O = at(21, 21);
    g.depth[P] = POND_M; g.flux.i[8 * P + SE] = Q;
    stream(g, 21, 21);
    const T = edgeTimes(g), want = POND_M * DX * DX / Q + T[O];
    if (!Number.isFinite(T[P])) throw new Error('a pond whose water leaves through a diagonal pipe has no way out in the time to the edge');
    if (!(Math.abs(T[P] - want) <= TOL * want)) throw new Error(`the pond's time to the edge is ${T[P]} s, its V / Q plus the cell below gives ${want} s`);
    const r = walkLeaf(g, [20.5 * DX, 20.5 * DX]);
    if (r.end !== 'edge') throw new Error(`the leaf in a pond draining through a diagonal pipe ended '${r.end}'`);
    const v = { ...g, flux: undefined }, Tv = edgeTimes(v);
    if (Number.isFinite(Tv[P])) throw new Error('with velocities alone the diagonal pond had a way out: the case does not test the diagonal pipe');
    out.diagonal = `a one-cell pond out through its south-east pipe: ${Math.round(T[P])} s to the edge (V / Q ${Math.round(POND_M * DX * DX / Q)} s plus ${Math.round(T[O])} s), the leaf to the edge in ${Math.round(r.seconds)} s; with velocities alone no way out`;
  }
  // 2. Across a corner, over a diagonal line of dam cells.
  {
    const parts = [];
    for (const [step, one] of [[0.3, false], [0, true]]) {
      const g = land(), A = at(10, 10), B = at(11, 11);
      for (let d = -3; d <= 3; d++) { const dam = at(11 + d, 10 - d); g.ground[dam] += 2; g.filled[dam] += 2; }   // the dam: a diagonal line through (11, 10) and (10, 11)
      g.ground[B] = g.ground[A];   // the same ground, so the surfaces differ by the water's step alone
      g.depth[A] = POND_M; g.depth[B] = POND_M + step;
      const p = pondAround(g, A), joined = p.list.includes(B);
      if (joined !== one) throw new Error(`two pools across a corner, their surfaces ${step} m apart (LEAF_LEVEL_M ${LEAF_LEVEL_M} m): ${joined ? 'one pond' : 'two ponds'}`);
      parts.push(`${step} m apart: ${joined ? 'one pond' : 'two ponds'}`);
    }
    out.corner = parts.join('; ');
  }
  // 3. An outlet whose own way leads back into the pond.
  {
    const g = land(), P = at(20, 20), O = at(21, 20), n = N * N;
    g.chan = { on: new Float32Array(n), dir: new Uint8Array(n), width: new Float32Array(n), bedDepth: new Float32Array(n), flow: new Float32Array(n) };
    g.depth[P] = POND_M; g.flux.i[8 * P + E] = Q;
    g.chan.on[O] = 1; g.chan.dir[O] = W; g.chan.width[O] = DX; g.depth[O] = STREAM_M; g.vel[2 * O] = -FLOW;   // the channel at the outlet runs back west, into the pond
    const T = edgeTimes(g), r = walkLeaf(g, [20.5 * DX, 20.5 * DX]);
    if (r.end !== 'edge') throw new Error(`the leaf from a pond whose outlet leads back into it ended '${r.end}'`);
    if (!Number.isFinite(T[P]) || !Number.isFinite(T[O])) throw new Error(`a pond whose outlet leads back into it: the time to the edge has no way out (pond ${T[P]}, outlet ${T[O]})`);
    out.loop = `the outlet's channel back into the pond: the time to the edge ${Math.round(T[P])} s from the pond, the leaf ${Math.round(r.seconds)} s`;
  }
  // 4. A pond on the open edge.
  {
    const g = land(), j = 20, cells = [];
    for (let i = N - 3; i < N; i++) { const k = at(i, j); g.depth[k] = POND_M; cells.push(k); }
    g.flux.i[8 * at(N - 1, j) + E] = Q;   // off the map through the east edge
    stream(g, j, 5); for (const k of cells) { g.depth[k] = POND_M; g.vel[2 * k] = 0; g.flux.i[8 * k + E] = k === at(N - 1, j) ? Q : 0; }
    g.flux.i[8 * at(N - 4, j) + E] = Q;   // the stream brings the pond what it loses: a full pond, not a filling one (decision 131)
    const T = edgeTimes(g), vq = cells.length * POND_M * DX * DX / Q, r = walkLeaf(g, [10.5 * DX, (j + 0.5) * DX]);
    if (r.end !== 'edge') throw new Error(`the leaf in a pond on the open edge ended '${r.end}'`);
    if (!(Math.abs(r.parts.pond - vq) <= TOL * vq)) throw new Error(`the leaf waited ${r.parts.pond} s in the pond on the edge, its V / Q is ${vq} s`);
    const inner = at(N - 3, j);
    if (!(Math.abs(T[inner] - vq) <= TOL * vq)) throw new Error(`the time to the edge inside the pond on the edge is ${T[inner]} s, its V / Q ${vq} s`);
    out.edge = `a pond on the open edge, out off the map: the leaf to the edge, ${Math.round(r.parts.pond)} s in the pond (V / Q ${Math.round(vq)} s); the time to the edge inside it ${Math.round(T[inner])} s`;
  }
  return out;
}
