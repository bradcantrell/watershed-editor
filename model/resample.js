// Coarser grids from a scene's tracked heights, at load (decision 63): a phone or a power-saving
// laptop gets the same 10 km at 20 m cells instead of 10 m. No DOM, no GPU.

// Heights: the mean of each f x f block (the block's volume is kept).
export function downsampleHeights(h, n, f) {
  const m = n / f;
  if (!Number.isInteger(m)) throw new Error(`downsampleHeights: ${n} is not a multiple of ${f}`);
  const out = new Float32Array(m * m), inv = 1 / (f * f);
  for (let J = 0; J < m; J++) for (let I = 0; I < m; I++) {
    let s = 0;
    for (let j = 0; j < f; j++) { const row = (J * f + j) * n + I * f; for (let i = 0; i < f; i++) s += h[row + i]; }
    out[J * m + I] = s * inv;
  }
  return out;
}

// Classes (NLCD land cover): the most common class in each block; ties go to the class met first.
export function downsampleClasses(c, n, f) {
  const m = n / f;
  if (!Number.isInteger(m)) throw new Error(`downsampleClasses: ${n} is not a multiple of ${f}`);
  const out = new Uint8Array(m * m), count = new Uint16Array(256);
  for (let J = 0; J < m; J++) for (let I = 0; I < m; I++) {
    let best = 0, bestN = -1;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
      const v = c[(J * f + j) * n + I * f + i], k = ++count[v];
      if (k > bestN) { bestN = k; best = v; }
    }
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) count[c[(J * f + j) * n + I * f + i]] = 0;
    out[J * m + I] = best;
  }
  return out;
}

// Labels on a stream (u16 names, 0 none, stage 4 part 3): each f x f block takes its most common
// label other than 0, so a stream one cell wide keeps its name on the coarser grid; 0 if it has none.
export function downsampleLabels(c, n, f) {
  const m = n / f;
  if (!Number.isInteger(m)) throw new Error(`downsampleLabels: ${n} is not a multiple of ${f}`);
  const out = new Uint16Array(m * m), count = new Map();
  for (let J = 0; J < m; J++) for (let I = 0; I < m; I++) {
    let best = 0, bestN = 0;
    count.clear();
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
      const v = c[(J * f + j) * n + I * f + i];
      if (!v) continue;
      const k = (count.get(v) ?? 0) + 1; count.set(v, k);
      if (k > bestN) { bestN = k; best = v; }
    }
    out[J * m + I] = best;
  }
  return out;
}

// Several values per cell (k a cell, interleaved), each the mean of its f x f block, or the sum
// (sum: true, for amounts per cell such as a spring's m^3/s, so the total is kept). Saved scenes
// opened on a smaller grid (decision 73).
export function downsampleChannels(a, n, f, k = 1, { sum = false } = {}) {
  const m = n / f;
  if (!Number.isInteger(m)) throw new Error(`downsampleChannels: ${n} is not a multiple of ${f}`);
  if (a.length !== k * n * n) throw new Error(`downsampleChannels: ${a.length} values for ${k} x ${n} x ${n}`);
  const out = new Float32Array(k * m * m), w = sum ? 1 : 1 / (f * f);
  for (let J = 0; J < m; J++) for (let I = 0; I < m; I++) for (let c = 0; c < k; c++) {
    let s = 0;
    for (let j = 0; j < f; j++) { const row = ((J * f + j) * n + I * f) * k + c; for (let i = 0; i < f; i++) s += a[row + i * k]; }
    out[(J * m + I) * k + c] = s * w;
  }
  return out;
}
