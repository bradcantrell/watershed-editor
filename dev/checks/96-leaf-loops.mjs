// The leaf's walk does not run away in standing or swirling water (model/leaf.js, LEAF_LOOP_VISITS).
// The video stills (2026-12-04) had leaves end 'cap' after 1,333,110 m and 14 days in a flood on
// Doyles River, and after 1,332,731 m below a chain of beaver ponds: the walk went round in the water.
// In Node, on made ground (a plane down to the open east edge, every cell a channel):
// 1. A flooded valley with a swirl: a sheet FLOOD_M deep running east at FLOW, but across it a band
//    where the water runs back west at FLOW, and just above the band a still strip (the ground takes
//    the leaf down into the band, the water carries it back up: the old walk's loop). A leaf dropped
//    above it reaches the edge.
// 2. A chain of PONDS still ponds joined by moving water, where the water just below each pond's
//    outlet turns back into it (a backwater): a leaf dropped above the first pond reaches the edge,
//    through every pond, not ending in one it has crossed.
// Both within MAX_PATH_SHARE times the straight way to the edge, and in far fewer steps than the cap.
// 3. The stream card stays on a stream in a flood: where sediment has moved the drainage on the filled
//    ground away from a channel cell (its area under the stream threshold), the water's own channel
//    cell (model/channel.js) still gives a card, with the area the channel field is scaled by
//    (2026-12-04: a card on Doyles River said there was no stream there mid-flood). But a flooded
//    floodplain (2026-12-05: "drains 0.00 km², 1188714 times normal, stream order 0"): its cells are
//    in the channel field by the flood's own flow, with a few cells' drainage. Within CARD_SNAP_CELLS
//    of the stream the card is the stream's; beyond, it is flooded ground (no drainage area); dry
//    there, no card. No stream card ever has a drainage area under the stream threshold.
// 4. The channel inside the cell (part 4): a channel one cell wide running east, its water deep in
//    its trench and slow, the cells beside it dry: the leaf follows the channel cell by cell at the
//    cell's own speed to the edge (not into the dry cells beside it), its time the length over that
//    speed, to 1e-6 (float32 speeds). The time to the edge overlay (edgeTimes) follows the channel
//    the same way: its time from that cell is the walk's to the edge's cell, to 1e-6, where the D8 receivers there
//    would take it into the dry cells beside (the made ground falls to the south-east too). And the
//    channel's depth, not the cell's mean, makes a still channel a pond, for the overlay too.
// 5. Just after the depth was set (velKnown false) the walk does not start: 'unknown', not a pond.
import { walkLeaf, dryHollows, streamCard, edgeTimes, CARD_FLOODED_M, filledGround, drainageArea, LEAF_MAX_STEPS, LEAF_CHANNEL_M2, CARD_SNAP_CELLS } from '../../model/leaf.js';

export const name = 'the leaf\'s walk: out of eddies and backwaters to the edge';

const N = 96, DX = 10, SLOPE = 0.01;   // cells, m, m/m; chosen
const FLOW = 0.5;                      // m/s; chosen
const FLOOD_M = 0.05;                  // m: moving, too shallow for a pond (LEAF_POND_M); chosen
const BAND = 30;                       // column of the band running back; chosen
const PONDS = 3;                       // chosen
const MAX_PATH_SHARE = 4;              // chosen

function land() {
  const n = N * N, ground = new Float32Array(n), area = new Float32Array(n).fill(1e7);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) ground[j * N + i] = 100 + (N - i) * DX * SLOPE;
  const g = { N, dx: DX, ground, filled: Float32Array.from(ground), area, depth: new Float32Array(n), vel: new Float32Array(2 * n),
    open: { east: true, west: false, north: false, south: false }, sheetN: () => 0.4, paved: () => false };
  return g;
}

function walk(g, start) {
  g.hollows = dryHollows(g);
  const r = walkLeaf(g, start);
  return { ...r, steps: r.points.length, straight: N * DX - start[0] };
}

export async function run() {
  const out = {};
  // 1. The swirl.
  {
    const g = land();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i;
      g.depth[k] = FLOOD_M;
      g.vel[2 * k] = i === BAND ? -FLOW : i === BAND - 1 ? 0 : FLOW;
    }
    const r = walk(g, [10 * DX, N / 2 * DX]);
    if (r.end !== 'edge') throw new Error(`a leaf in a flood's swirl ended '${r.end}' after ${Math.round(r.metres)} m and ${r.steps} steps`);
    if (!(r.metres < MAX_PATH_SHARE * r.straight)) throw new Error(`a leaf in a flood's swirl went ${Math.round(r.metres)} m to the edge, over ${MAX_PATH_SHARE} times the straight ${r.straight} m`);
    out.swirl = `reached the edge: ${Math.round(r.metres)} m (straight ${r.straight} m), ${r.steps} steps of ${LEAF_MAX_STEPS}, ${(r.seconds / 3600).toFixed(2)} h`;
  }
  // 2. The pond chain with backwaters.
  {
    const g = land(), row = N / 2, ponds = [];
    for (let p = 0; p < PONDS; p++) ponds.push([15 + 25 * p, 25 + 25 * p]);   // [first, last] columns of each pond
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, inPond = Math.abs(j - row) <= 3 && ponds.some(([a, b]) => i >= a && i <= b);
      if (inPond) { g.depth[k] = 1; continue; }   // still
      if (Math.abs(j - row) > 3) continue;        // dry valley sides
      g.depth[k] = 0.2; g.vel[2 * k] = FLOW;
      if (ponds.some(([, b]) => i === b + 2)) g.vel[2 * k] = -FLOW;   // two cells below the pond the water turns back into it
    }
    const r = walk(g, [5 * DX, row * DX]);
    const crossed = ponds.filter(([a, b]) => r.points.some(([x]) => x >= a * DX && x <= (b + 1) * DX)).length;
    if (r.end !== 'edge') throw new Error(`a leaf down a chain of ${PONDS} ponds ended '${r.end}' after ${Math.round(r.metres)} m and ${r.steps} steps`);
    if (crossed !== PONDS) throw new Error(`a leaf down a chain of ${PONDS} ponds crossed ${crossed}`);
    if (!(r.metres < MAX_PATH_SHARE * r.straight)) throw new Error(`a leaf down a chain of ponds went ${Math.round(r.metres)} m, over ${MAX_PATH_SHARE} times the straight ${r.straight} m`);
    if (!(r.parts.pond > 0)) throw new Error('a leaf down a chain of ponds spent no time in them');
    out.ponds = `reached the edge through ${crossed} ponds: ${Math.round(r.metres)} m (straight ${r.straight} m), ${r.steps} steps, ${(r.parts.pond / 3600).toFixed(2)} h in the ponds`;
  }
  // 3. The card.
  {
    const g = land(), row = N / 2, k = row * N + 40, n = N * N;
    g.area.fill(LEAF_CHANNEL_M2 / 10);
    for (let i = 0; i < N; i++) g.area[(row + CARD_SNAP_CELLS + 2) * N + i] = 5e6;   // the drainage moved aside, beyond the snap
    g.rec = new Int32Array(n).fill(-1);
    if (streamCard(g, k) !== null) throw new Error('a card where neither the drainage nor the channel field has a stream');
    g.chan = { on: new Uint8Array(n), dir: new Uint8Array(n), width: new Float32Array(n), bedDepth: new Float32Array(n) }; g.chan.on[k] = 1; g.chanArea = new Float32Array(n).fill(4e6);
    const c = streamCard(g, k);
    if (!c || c.cell !== k) throw new Error(`no card on the water's own channel cell in a flood (${JSON.stringify(c)})`);
    if (c.area !== 4e6) throw new Error(`the card on the channel field's cell drains ${c.area} m2, not the field's 4e6`);
    // The flooded floodplain: the stream (on the D8 network) on row `row`, a flood over the valley,
    // every flooded cell in the channel field with a few cells' drainage.
    const f = land(); f.area.fill(LEAF_CHANNEL_M2 / 10); f.rec = new Int32Array(n).fill(-1);
    f.chan = { on: new Uint8Array(n), dir: new Uint8Array(n), width: new Float32Array(n).fill(1), bedDepth: new Float32Array(n) }; f.chanArea = new Float32Array(n).fill(4 * DX * DX);
    for (let i = 0; i < N; i++) { f.area[row * N + i] = 5e6; f.chanArea[row * N + i] = 5e6; }
    const flood = (j) => Math.abs(j - row) <= 12;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (flood(j)) { const m = j * N + i; f.depth[m] = 0.4; f.vel[2 * m] = FLOW; f.chan.on[m] = 1; }
    const near = streamCard(f, (row + CARD_SNAP_CELLS) * N + 40), far = streamCard(f, (row + 8) * N + 40), dry = streamCard(f, (row + 20) * N + 40);
    if (!near || near.flooded || near.cell !== row * N + 40 || near.area !== 5e6) throw new Error(`a flooded floodplain ${CARD_SNAP_CELLS} cells from the stream: the card is not the stream's (${JSON.stringify(near && { cell: near.cell, area: near.area, flooded: near.flooded })})`);
    if (!far || !far.flooded || far.area !== undefined || !(Math.abs(far.depth - 0.4) < 1e-6)) throw new Error(`a flooded floodplain 8 cells from the stream: not a flooded-ground card (${JSON.stringify(far && { area: far.area, flooded: far.flooded, depth: far.depth })})`);
    if (dry !== null) throw new Error('a card on dry ground off the streams');
    for (let j = 0; j < N; j += 3) for (let i = 0; i < N; i += 7) { const cc = streamCard(f, j * N + i); if (cc && !cc.flooded && !(cc.area >= LEAF_CHANNEL_M2)) throw new Error(`a stream card at ${i},${j} drains ${cc.area} m2, under the stream threshold`); }
    out.card = `on the channel field's cell with the drainage ${CARD_SNAP_CELLS + 2} cells aside: a card, ${(c.area / 1e6).toFixed(2)} km2 (the channel field's area); on a flooded floodplain: the stream's card within ${CARD_SNAP_CELLS} cells, flooded ground (${far.depth.toFixed(2)} m, over ${CARD_FLOODED_M} m) beyond, none on dry ground`;
  }
  // 4. The channel.
  {
    const g = land(), row = N / 2, n = N * N, v = 0.05, w = 2, hb = 0.6;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) g.ground[j * N + i] += (N - j) * DX * SLOPE * 1.5;   // falls south faster than east: D8 leaves the channel
    g.filled = filledGround(g.ground, N, g.open); Object.assign(g, drainageArea(g.filled, N, DX)); g.area.fill(1e7);
    g.chan = { on: new Uint8Array(n), dir: new Uint8Array(n).fill(1), width: new Float32Array(n), bedDepth: new Float32Array(n) };   // pipe 1: east
    for (let i = 0; i < N; i++) { const k = row * N + i; g.chan.on[k] = 1; g.chan.width[k] = w; g.chan.bedDepth[k] = hb; g.depth[k] = 0.05; g.vel[2 * k] = v; }
    const x0 = 10, r = walk(g, [(x0 + 0.5) * DX, (row + 0.5) * DX]);
    const want = (N - x0) * DX / v;
    if (r.end !== 'edge') throw new Error(`a leaf in a channel inside the cell ended '${r.end}'`);
    if (r.points.some(([, pz]) => Math.floor(pz / DX) !== row)) throw new Error('a leaf in a channel inside the cell left the channel');
    if (Math.abs(r.seconds - want) / want > 1e-6) throw new Error(`a leaf in a channel inside the cell took ${r.seconds} s, want the length over the speed, ${want}`);
    const k0 = row * N + x0, T = edgeTimes(g);
    if (g.rec[k0] === k0 + 1) throw new Error("the made ground's D8 receiver already runs along the channel: the overlay's case is not tested");
    const wantT = r.seconds - DX / v;   // the overlay's time is to the edge's cell (0 there), the walk's off the map: one cell less
    if (Math.abs(T[k0] - wantT) / wantT > 1e-6) throw new Error(`the time to the edge from a channel cell is ${T[k0]} s, the walk's to the edge's cell ${wantT} s`);
    for (let i = 0; i < N; i++) g.vel[2 * (row * N + i)] = 0.01;   // still: its channel 0.05 x 10 / 2 = 0.25 m deep, over LEAF_POND_M; the cell's mean 0.05 m is not
    const s = walk(g, [(x0 + 0.5) * DX, (row + 0.5) * DX]);
    if (!(s.parts.pond > 0 || s.end === 'pond')) throw new Error(`a still channel 0.25 m deep was not a pond (${s.end}, ${JSON.stringify(s.parts)})`);
    const Ts = edgeTimes(g), wantS = s.end === 'edge' ? s.seconds : Infinity;
    if (!(Ts[k0] === wantS || Math.abs(Ts[k0] - wantS) / wantS <= 1e-6)) throw new Error(`still, the time to the edge from the channel is ${Ts[k0]} s, the walk's ${wantS} s (${s.end})`);
    out.channel = `along the channel cell by cell to the edge in ${(r.seconds / 3600).toFixed(3)} h (length over speed), the overlay the same; still, it is a pond by its channel's depth (${s.end}), the overlay ${Number.isFinite(Ts[k0]) ? (Ts[k0] / 3600).toFixed(3) + ' h' : 'no way out'}`;
  }
  // 5. Not yet known.
  {
    const g = land(); g.velKnown = false;
    const r = walk(g, [10 * DX, N / 2 * DX]);
    if (r.end !== 'unknown') throw new Error(`just after the depth was set the walk ended '${r.end}', not 'unknown'`);
    out.unknown = 'just after the depth was set: unknown';
  }
  return out;
}
