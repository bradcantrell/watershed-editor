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
