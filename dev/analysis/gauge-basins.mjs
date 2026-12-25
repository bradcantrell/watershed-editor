// Gauge basins for the water under the ground (open item 13, part 3; decisions 80, 81): cuts a
// small scene around each USGS gauge's basin from its parent scene (the Moormans River scene, or one
// cut by tools/gauge_scene.py into out/gauge-src/), with the basin's cells as a mask and the gauge's
// cell, for dev/analysis/subsurface-gauges.mjs. Plain Node, not a check:
//   node dev/analysis/gauge-basins.mjs [site ...]   (default all)
// Writes out/gauge-scenes/<site>/ (scene.json, heights.f32, landcover.u8, basin.u8; git-ignored).
//
// Basins: priority-flood fill (Barnes et al. 2014), D8 on the filled surface, the gauge snapped to
// the cell of largest drainage area within SNAP_CELLS; the basin is every cell draining to it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'out', 'gauge-scenes');
const SNAP_CELLS = 10;      // cells; chosen (100 m: gauge coordinates are given to 1 second of arc, about 30 m); a gauge's own `snap` replaces it
const AREA_TOL = 0.03;      // relative; the basin's area against USGS's, chosen (the four gauges are within 1 %; Gooney Run past the tributary below its gauge is 4.6 % over)
const PAD_CELLS = 16;       // cells of ground kept round the basin; chosen
// USGS NWIS site records (drainage areas as published; UTM 17N from their latitude and longitude).
const MOORMANS = path.join(ROOT, 'scenes', 'rivanna-moormans');
const GAUGES = [
  { site: '01628060', name: 'White Oak Run near Grottoes', e: 696978, n: 4235995, area_km2: 5.05, src: MOORMANS },
  { site: '02031500', name: 'North Fork Moormans River near White Hall', e: 697080, n: 4223784, area_km2: 29.0, src: MOORMANS },
  // Decision 127's held-out basin: 38.71400749, -78.1511105 (NAD83).
  { site: '01662500', name: 'Rush River at Washington', e: 747703, n: 4288894, area_km2: 37.8, src: path.join(ROOT, 'out', 'gauge-src', 'rush-river'), pad: 12 },   // 1,000 cells across: 12 cells of pad fit it in 1024
  // The fresh test for a refit of decision 127 (its record not scored before the pick): 38.83511474, -78.2319454 (NAD83).
  { site: '01630700', name: 'Gooney Run near Glen Echo', e: 740266, n: 4302120, area_km2: 53.1, src: path.join(ROOT, 'out', 'gauge-src', 'gooney-run'), pad: 4, snap: 2 },   // 1,014 cells across: 4 cells of pad fit it in 1024; a tributary joins 15 m below the gauge (55.5 km^2), so it snaps two cells at most
];

// Only when run itself: the harness imports the scripts beside its page runs (--dir=dev/analysis).
const MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (MAIN) {
const want = process.argv.slice(2);
for (const SRC of [...new Set(GAUGES.filter((g) => !want.length || want.includes(g.site)).map((g) => g.src))]) {
const meta = JSON.parse(fs.readFileSync(path.join(SRC, 'scene.json'), 'utf8'));
const N = meta.size, dx = meta.cellSize_m, [E0, N0] = meta.northWest_m;
const hb = fs.readFileSync(path.join(SRC, meta.heights)), h = new Float32Array(hb.buffer, hb.byteOffset, N * N);
const lc = fs.readFileSync(path.join(SRC, meta.landcover.file));

// Priority-flood fill with a small rise so flats drain, then D8 and drainage area.
const z = new Float64Array(h), done = new Uint8Array(N * N), heap = [];
const less = (a, b) => z[a] < z[b];
const push = (k) => { heap.push(k); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (!less(heap[i], heap[p])) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && less(heap[l], heap[m])) m = l; if (r < heap.length && less(heap[r], heap[m])) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
for (let k = 0; k < N * N; k++) { const x = k % N, y = (k / N) | 0; if (x === 0 || y === 0 || x === N - 1 || y === N - 1) { done[k] = 1; push(k); } }
const D8 = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
const order = [];
while (heap.length) {
  const k = pop(); order.push(k); const x = k % N, y = (k / N) | 0;
  for (const [ox, oy] of D8) { const X = x + ox, Y = y + oy; if (X < 0 || Y < 0 || X >= N || Y >= N) continue; const j = Y * N + X; if (done[j]) continue; done[j] = 1; if (z[j] <= z[k]) z[j] = z[k] + 1e-4; push(j); }
}
const rcv = new Int32Array(N * N).fill(-1);
for (let k = 0; k < N * N; k++) {
  const x = k % N, y = (k / N) | 0; let best = 0;
  for (const [ox, oy] of D8) { const X = x + ox, Y = y + oy; if (X < 0 || Y < 0 || X >= N || Y >= N) continue; const j = Y * N + X, s = (z[k] - z[j]) / Math.hypot(ox, oy); if (s > best) { best = s; rcv[k] = j; } }
}
const acc = new Float64Array(N * N).fill(1);
for (let q = order.length - 1; q >= 0; q--) { const k = order[q]; if (rcv[k] >= 0) acc[rcv[k]] += acc[k]; }

for (const g of GAUGES.filter((x) => x.src === SRC && (!want.length || want.includes(x.site)))) {
  const gx = (g.e - E0) / dx, gy = (N0 - g.n) / dx;
  let bk = -1;
  for (let y = Math.floor(gy) - (g.snap ?? SNAP_CELLS); y <= Math.floor(gy) + (g.snap ?? SNAP_CELLS); y++) for (let x = Math.floor(gx) - (g.snap ?? SNAP_CELLS); x <= Math.floor(gx) + (g.snap ?? SNAP_CELLS); x++) {
    if (x < 0 || y < 0 || x >= N || y >= N || Math.hypot(x - gx, y - gy) > (g.snap ?? SNAP_CELLS)) continue;
    const k = y * N + x; if (bk < 0 || acc[k] > acc[bk]) bk = k;
  }
  const memo = new Int8Array(N * N); memo[bk] = 1;
  const inBasin = (k) => { const p = []; let c = k; while (c >= 0 && memo[c] === 0) { p.push(c); c = rcv[c]; } const v = c >= 0 && memo[c] === 1 ? 1 : -1; for (const q of p) memo[q] = v; return v === 1; };
  let x0 = N, y0 = N, x1 = 0, y1 = 0, cells = 0;
  for (let k = 0; k < N * N; k++) if (inBasin(k)) { cells++; const x = k % N, y = (k / N) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const km2 = cells * dx * dx / 1e6;
  if (Math.abs(km2 / g.area_km2 - 1) > AREA_TOL) throw new Error(`${g.site} ${g.name}: the basin drains ${km2.toFixed(2)} km^2 against USGS's ${g.area_km2}: the gauge snapped to the wrong cell`);
  // A square cut of one of the page's grid sizes (256, 512, 1024, 2048), centred on the basin.
  const span = Math.max(x1 - x0, y1 - y0) + 1 + 2 * (g.pad ?? PAD_CELLS), M = [256, 512, 1024, 2048].find((s) => s >= span);
  const cx = Math.round((x0 + x1) / 2), cy = Math.round((y0 + y1) / 2);
  const ox = Math.min(Math.max(cx - M / 2, 0), N - M), oy = Math.min(Math.max(cy - M / 2, 0), N - M);
  const H = new Float32Array(M * M), L = new Uint8Array(M * M), B = new Uint8Array(M * M);
  let lo = Infinity, hi = -Infinity;
  for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
    const k = (oy + y) * N + ox + x, j = y * M + x;
    H[j] = h[k]; L[j] = lc[k]; B[j] = memo[k] === 1 ? 1 : 0;
    lo = Math.min(lo, h[k]); hi = Math.max(hi, h[k]);
  }
  const gauge = [bk % N - ox, ((bk / N) | 0) - oy];
  const dir = path.join(OUT, g.site); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'heights.f32'), Buffer.from(H.buffer));
  fs.writeFileSync(path.join(dir, 'landcover.u8'), Buffer.from(L.buffer));
  fs.writeFileSync(path.join(dir, 'basin.u8'), Buffer.from(B.buffer));
  const nw = [E0 + ox * dx, N0 - oy * dx];
  const scene = {
    ...meta, name: `gauge-${g.site}`, title: `${g.name} (USGS ${g.site}), cut from ${meta.title}`, size: M,
    northWest_m: nw, centre_m: [nw[0] + M * dx / 2, nw[1] - M * dx / 2], heightRange_m: [lo, hi],
    landcover: { ...meta.landcover, file: 'landcover.u8' }, outline: undefined, basin: undefined, georeference: undefined,
    gauge: { site: g.site, name: g.name, area_km2_usgs: g.area_km2, area_km2_dem: +(cells * dx * dx / 1e6).toFixed(3), cell: gauge, mask: 'basin.u8', snapped_m: +(Math.hypot(bk % N - gx, ((bk / N) | 0) - gy) * dx).toFixed(0) },
  };
  fs.writeFileSync(path.join(dir, 'scene.json'), JSON.stringify(scene, null, 2));
  const lcB = {}; let nB = 0; for (let j = 0; j < M * M; j++) if (B[j]) { lcB[L[j]] = (lcB[L[j]] ?? 0) + 1; nB++; }
  const forest = ((lcB[41] ?? 0) + (lcB[42] ?? 0) + (lcB[43] ?? 0)) / nB;
  scene.gauge.basinLandcover = Object.fromEntries(Object.entries(lcB).map(([c, n]) => [c, +(n / nB).toFixed(4)]));
  scene.gauge.forestShare = +forest.toFixed(4);
  fs.writeFileSync(path.join(dir, 'scene.json'), JSON.stringify(scene, null, 2));
  console.log(`  NLCD in the basin: forest (41-43) ${(forest * 100).toFixed(1)} %; ${JSON.stringify(scene.gauge.basinLandcover)}`);
  console.log(`${g.site} ${g.name}: basin ${(cells * dx * dx / 1e6).toFixed(2)} km^2 (USGS ${g.area_km2}), gauge cell ${gauge} of a ${M} x ${M} cut, snapped ${scene.gauge.snapped_m} m`);
}
}
}
