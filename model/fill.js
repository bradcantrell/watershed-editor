// Depression filling: raise every pit so that from each cell a path of
// strictly falling ground leads to an open edge. Priority-Flood with an
// epsilon slope (Barnes, Lehman and Mulla 2014, "Priority-Flood: An optimal
// depression-filling and watershed-labeling algorithm", Computers &
// Geosciences 62, Algorithm 3). Runs on the CPU, once, when a landscape is
// made or a DEM is imported (stage 1 part 4 reuses it). No DOM, no GPU.
//
// Connectivity is 4 neighbours (N, S, E, W), the same as the water pipes, so
// water in a filled landscape can always reach an edge. The epsilon is the
// next representable float32 above the parent cell, as in Barnes's
// "nextafter" form, because the heights are stored as float32 on the GPU.

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);

// The next float32 above x (x finite).
export function nextUp32(x) {
  f32[0] = x;
  if (f32[0] !== x) return f32[0] > x ? f32[0] : nextUp32(f32[0]);   // x not a float32: its rounding, or one up
  if (x === 0) { u32[0] = 1; return f32[0]; }
  if (x > 0) u32[0] += 1; else u32[0] -= 1;
  return f32[0];
}

// Min-heap of cell indices keyed by height.
class Heap {
  constructor(cap) { this.k = new Float32Array(cap); this.v = new Int32Array(cap); this.n = 0; }
  push(key, val) {
    let i = this.n++;
    const k = this.k, v = this.v;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], n = --this.n;
    if (n === 0) return top;
    const key = k[n], val = v[n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && k[c + 1] < k[c]) c++;
      if (k[c] >= key) break;
      k[i] = k[c]; v[i] = v[c]; i = c;
    }
    k[i] = key; v[i] = val;
    return top;
  }
}

export const ALL_EDGES_OPEN = Object.freeze({ north: true, south: true, east: true, west: true });

// True if cell (i, j) lies on an open edge. North is row j = 0 (z = 0).
export function onOpenEdge(i, j, N, open = ALL_EDGES_OPEN) {
  return (open.north && j === 0) || (open.south && j === N - 1) || (open.west && i === 0) || (open.east && i === N - 1);
}

// Fill depressions in place. h: Float32Array of N*N heights, row-major, rows along z.
// Returns how many cells were raised and by how much at most.
export function fillDepressions(h, N, open = ALL_EDGES_OPEN) {
  if (h.length !== N * N) throw new Error(`fillDepressions: expected ${N * N} heights, got ${h.length}`);
  if (!open.north && !open.south && !open.east && !open.west) throw new Error('fillDepressions: no open edge for water to leave by');
  const closed = new Uint8Array(N * N);
  const heap = new Heap(N * N);
  const pit = new Int32Array(N * N);
  let pitHead = 0, pitTail = 0;
  let raised = 0, maxRaise = 0;

  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    if (!onOpenEdge(i, j, N, open)) continue;
    const c = j * N + i;
    closed[c] = 1;
    heap.push(h[c], c);
  }

  while (heap.n > 0 || pitHead < pitTail) {
    const c = pitHead < pitTail ? pit[pitHead++] : heap.pop();
    if (pitHead === pitTail) { pitHead = 0; pitTail = 0; }
    const ci = c % N, cj = (c - ci) / N;
    const floor = nextUp32(h[c]);
    for (let k = 0; k < 4; k++) {
      const ni = ci + (k === 0 ? -1 : k === 1 ? 1 : 0), nj = cj + (k === 2 ? -1 : k === 3 ? 1 : 0);
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const n = nj * N + ni;
      if (closed[n]) continue;
      closed[n] = 1;
      if (h[n] <= floor) {
        const rise = floor - h[n];
        if (rise > 0) { raised++; if (rise > maxRaise) maxRaise = rise; }
        h[n] = floor;
        pit[pitTail++] = n;
      } else {
        heap.push(h[n], n);
      }
    }
  }
  return { raised, maxRaise };
}

// For checks: does a walk of strictly steepest descent (4 neighbours) from
// every cell reach an open edge? Returns the number of cells that do not.
export function countUndrained(h, N, open = ALL_EDGES_OPEN) {
  const state = new Uint8Array(N * N);   // 0 unknown, 1 drains, 2 stuck
  const path = new Int32Array(N * N);
  let stuck = 0;
  for (let s = 0; s < N * N; s++) {
    if (state[s]) continue;
    let len = 0, c = s, result = 0;
    for (;;) {
      if (state[c]) { result = state[c]; break; }
      const ci = c % N, cj = (c - ci) / N;
      if (onOpenEdge(ci, cj, N, open)) { result = 1; path[len++] = c; break; }
      path[len++] = c;
      let best = -1, bh = h[c];
      if (ci > 0 && h[c - 1] < bh) { bh = h[c - 1]; best = c - 1; }
      if (ci < N - 1 && h[c + 1] < bh) { bh = h[c + 1]; best = c + 1; }
      if (cj > 0 && h[c - N] < bh) { bh = h[c - N]; best = c - N; }
      if (cj < N - 1 && h[c + N] < bh) { bh = h[c + N]; best = c + N; }
      if (best < 0) { result = 2; break; }
      c = best;
    }
    for (let k = 0; k < len; k++) { if (!state[path[k]]) { state[path[k]] = result; if (result === 2) stuck++; } }
  }
  return stuck;
}

// The next float32 below x (x finite).
export function nextDown32(x) { return -nextUp32(-x); }

// Least-cost breaching (Lindsay 2016, "Efficient hybrid breaching-filling sink
// removal methods for flow path enforcement in digital elevation models",
// Hydrological Processes 30), constrained: from each pit, look for the path to
// a lower cell (or an open edge) whose deepest cut is smallest; if that cut is
// no deeper than maxDepth and the path no longer than maxLength cells, carve
// the path so it falls steadily from the pit to that cell. Pits that cannot
// be breached within the limits (real basins) are left for the fill.
// 4 neighbours, as the water pipes. Changes h in place.
export function breachDepressions(h, N, open = ALL_EDGES_OPEN, { maxDepth, maxLength }) {
  if (!(maxDepth >= 0) || !(maxLength >= 1)) throw new Error('breachDepressions: maxDepth (m) and maxLength (cells) are required');
  const isPit = (c) => {
    const i = c % N, j = (c - i) / N;
    if (onOpenEdge(i, j, N, open)) return false;
    const z = h[c];
    return !((i > 0 && h[c - 1] < z) || (i < N - 1 && h[c + 1] < z) || (j > 0 && h[c - N] < z) || (j < N - 1 && h[c + N] < z));
  };
  const pits = [];
  for (let c = 0; c < N * N; c++) if (isPit(c)) pits.push(c);
  pits.sort((a, b) => h[a] - h[b]);

  const stamp = new Int32Array(N * N), cost = new Float32Array(N * N), len = new Int32Array(N * N), parent = new Int32Array(N * N);
  const heap = new Heap(N * N);
  const LEN_TIE = 1e-4;   // m per step; prefers the shorter of two equally deep paths
  let breached = 0, unbreached = 0, tooDeep = 0, cells = 0, maxCut = 0, run = 0;
  const path = [];

  for (const p of pits) {
    if (!isPit(p)) continue;   // an earlier breach already drained it
    run++;
    const zp = h[p];
    heap.n = 0;
    stamp[p] = run; cost[p] = 0; len[p] = 0; parent[p] = -1;
    heap.push(0, p);
    let target = -1;
    while (heap.n > 0) {
      const c = heap.pop();
      const ci = c % N, cj = (c - ci) / N;
      if (c !== p && (h[c] < zp || onOpenEdge(ci, cj, N, open))) { target = c; break; }
      const nl = len[c] + 1;
      if (nl > maxLength) continue;
      for (let k = 0; k < 4; k++) {
        const ni = ci + (k === 0 ? -1 : k === 1 ? 1 : 0), nj = cj + (k === 2 ? -1 : k === 3 ? 1 : 0);
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const n = nj * N + ni;
        const nc = Math.max(cost[c], h[n] - zp);
        if (nc > maxDepth) continue;
        if (stamp[n] === run && (cost[n] < nc || (cost[n] === nc && len[n] <= nl))) continue;
        stamp[n] = run; cost[n] = nc; len[n] = nl; parent[n] = c;
        heap.push(nc + nl * LEN_TIE, n);
      }
    }
    if (target < 0) { unbreached++; continue; }
    path.length = 0;
    for (let c = target; c !== -1; c = parent[c]) path.push(c);   // target ... p
    const L = path.length - 1;
    const zt = h[target] < zp ? h[target] : nextDown32(nextDown32(zp));
    // The carved path falls steadily from the pit to the target, so where the target is lower
    // than the pit it cuts below the pit's level: deeper than the search's cost measured. Check
    // the real cut and leave the pit for the fill if it is too deep (the limit is a real limit).
    let realCut = h[target] > zt ? h[target] - zt : 0;
    for (let k = 1; k < L; k++) realCut = Math.max(realCut, h[path[k]] - Math.fround(zt + (zp - zt) * k / L));
    if (realCut > maxDepth) { unbreached++; tooDeep++; continue; }
    if (h[target] > zt) { const cut = h[target] - zt; maxCut = Math.max(maxCut, cut); h[target] = zt; cells++; }
    for (let k = 1; k < L; k++) {          // path[k] is k steps from the target
      const c = path[k];
      const want = Math.fround(zt + (zp - zt) * k / L);
      if (h[c] > want) { maxCut = Math.max(maxCut, h[c] - want); h[c] = want; cells++; }
    }
    breached++;
  }
  return { pits: pits.length, breached, unbreached, tooDeep, cellsCut: cells, maxCut };
}

// Grade a valley network into generated terrain, so noise hills do not come out as a lake
// district. Priority-Flood (Barnes et al. 2014) visits cells from the open edges inward, lowest
// first; the cell each one is reached from is its receiver, which gives every cell a path to an
// edge, across basins too. Drainage area A is summed down that tree, and then, from the edges
// upstream, each cell's height is kept between
//   z_receiver + minFraction x S(A) x d   and   z_receiver + S(A) x d,
// with S(A) = ks x A^-theta, the steady-state stream-power slope (e.g. Whipple and Tucker 1999).
// Only channels (A >= minArea) are graded; hillslopes only have to fall toward their receiver. Along valleys a
// basin's rim is cut down to a graded gorge and its floor is raised to a gentle grade instead of
// a flat lake. The constants are chosen for looks (GEN_VALLEY_*). 4 neighbours, as the fill.
// Changes h in place.
export function carveValleys(h, N, open = ALL_EDGES_OPEN, { ks, theta, minFraction, cellSize, minArea, sideSlope = 0, maxCut = Infinity, blendPasses = 3 }) {
  const cutMask = new Uint8Array(N * N);
  const closed = new Uint8Array(N * N), rcv = new Int32Array(N * N).fill(-1), order = new Int32Array(N * N);
  const heap = new Heap(N * N);
  let n = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    if (!onOpenEdge(i, j, N, open)) continue;
    const c = j * N + i; closed[c] = 1; heap.push(h[c], c);
  }
  while (heap.n > 0) {
    const c = heap.pop();
    order[n++] = c;
    const ci = c % N, cj = (c - ci) / N;
    for (let k = 0; k < 4; k++) {
      const ni = ci + (k === 0 ? -1 : k === 1 ? 1 : 0), nj = cj + (k === 2 ? -1 : k === 3 ? 1 : 0);
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const m = nj * N + ni;
      if (closed[m]) continue;
      closed[m] = 1; rcv[m] = c;
      heap.push(Math.max(h[m], h[c]), m);   // a basin is visited at its spill level, from its outlet
    }
  }
  const area = new Float64Array(N * N).fill(cellSize * cellSize);
  for (let k = n - 1; k >= 0; k--) { const c = order[k]; if (rcv[c] >= 0) area[rcv[c]] += area[c]; }
  let cut = 0, raised = 0, deepest = 0, maxRaise = 0;
  for (let k = 0; k < n; k++) {
    const c = order[k], r = rcv[c];
    if (r < 0) continue;
    const drop = ks * area[c] ** -theta * cellSize;
    // Channels (A >= minArea) are graded; hillslopes only have to fall toward their receiver.
    const channel = area[c] >= minArea;
    const lo = channel ? Math.fround(h[r] + minFraction * drop) : nextUp32(h[r]);
    const hi = channel ? Math.max(Math.fround(h[r] + drop), h[c] - maxCut) : Infinity;   // no cut deeper than maxCut: what is left is filled afterwards
    const z = h[c], zn = Math.min(Math.max(z, lo > h[r] ? lo : nextUp32(h[r])), Math.max(hi, nextUp32(h[r])));
    if (zn < z) { cut++; deepest = Math.max(deepest, z - zn); cutMask[c] = 1; } else if (zn > z) { raised++; maxRaise = Math.max(maxRaise, zn - z); }
    h[c] = zn;
  }
  // Open the cut channels into V-shaped valleys: every cell is lowered to at most the height of the
  // nearest cut channel cell plus sideSlope x distance (a min-plus distance transform, two chamfer
  // sweeps with 8 neighbours). It only lowers, so the drainage is kept.
  let widened = 0;
  if (sideSlope > 0) {
    const F = new Float32Array(N * N).fill(Infinity);
    for (let c = 0; c < N * N; c++) if (cutMask[c]) F[c] = h[c];
    const a = sideSlope * cellSize, b = sideSlope * cellSize * Math.SQRT2;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const c = j * N + i; let v = F[c];
      if (i > 0) v = Math.min(v, F[c - 1] + a);
      if (j > 0) { v = Math.min(v, F[c - N] + a); if (i > 0) v = Math.min(v, F[c - N - 1] + b); if (i < N - 1) v = Math.min(v, F[c - N + 1] + b); }
      F[c] = v;
    }
    for (let j = N - 1; j >= 0; j--) for (let i = N - 1; i >= 0; i--) {
      const c = j * N + i; let v = F[c];
      if (i < N - 1) v = Math.min(v, F[c + 1] + a);
      if (j < N - 1) { v = Math.min(v, F[c + N] + a); if (i < N - 1) v = Math.min(v, F[c + N + 1] + b); if (i > 0) v = Math.min(v, F[c + N - 1] + b); }
      F[c] = v;
    }
    // Smooth the amount lowered (GEN_VALLEY_BLEND_PASSES passes of 3 x 3 averaging) so the cones' facets and the flow path's grid steps blend in; the
    // fill afterwards (conditionDem) takes care of any small pit this leaves.
    let low = new Float32Array(N * N), tmp = new Float32Array(N * N);
    for (let c = 0; c < N * N; c++) low[c] = F[c] < h[c] ? h[c] - F[c] : 0;
    for (let pass = 0; pass < blendPasses; pass++) {
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        let sum = 0, n = 0;
        for (let y = Math.max(0, j - 1); y <= Math.min(N - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(N - 1, i + 1); x++) { sum += low[y * N + x]; n++; }
        tmp[j * N + i] = sum / n;
      }
      [low, tmp] = [tmp, low];
    }
    for (let c = 0; c < N * N; c++) if (low[c] > 0 && !cutMask[c]) { h[c] = Math.fround(h[c] - low[c]); widened++; }
  }
  return { cut, raised, maxCut: deepest, maxRaise, widened };
}

// Make a DEM drain: breach what can be breached within the limits, then fill
// what is left (Lindsay 2016's hybrid). Shared by generated terrain and DEM import.
// Returns the share of cells changed and the largest cut and fill against the input.
export function conditionDem(h, N, open = ALL_EDGES_OPEN, breach = null) {
  const before = Float32Array.from(h);
  const b = breach ? breachDepressions(h, N, open, breach) : null;
  const f = fillDepressions(h, N, open);
  let changed = 0, cut = 0, fill = 0, cutCells = 0, fillCells = 0;
  for (let k = 0; k < h.length; k++) {
    const d = h[k] - before[k];
    if (d !== 0) changed++;
    if (d < 0) { cutCells++; if (-d > cut) cut = -d; }
    if (d > 0) { fillCells++; if (d > fill) fill = d; }
  }
  return { breach: b, fill: f, changed, cutCells, fillCells, maxCut: cut, maxFill: fill, share: changed / h.length };
}
