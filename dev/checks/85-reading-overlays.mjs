// Reading the watershed on the map (stage 4 part 2; model/leaf.js edgeTimes and strahler,
// model/reading.js, model/readingWorker.js; decision 101).
// In Node:
// 1. On made-up ground with no water (a tilted plane with ripples, with no hollows), every cell's time
//    to the edge equals the leaf walk's from it, to 1 %; on a channel of moving water it is length / speed.
// 2. Strahler's order on a made-up binary tree of streams: 4 at its root; a stream of order 1 joining
//    it there leaves it 4; cells under the threshold are not streams.
// In the page:
// 3. On Doyles River with the water taken away, the time to the edge equals the walk's from 40 seeded
//    cells, to 1 %. With the water, the worker's times beside the leaf's are reported.
// 4. The overlay's pass: on Doyles (1024) and Moormans River (2048), the worker's time is reported and
//    the frames go on meanwhile (no frame waits longer than LONGEST_FRAME_MS for it).
// 5. No readback each frame: with streams on the map, the page reads back no whole grid;
//    with the time to the edge shown, it refreshes no more often than every few seconds.
// 6. Streams on the map: the network's cells draw at base flow, and more cells once widened on the map.
// 7. The model's stream orders against NHDPlus HR's (each NHD cell snapped within SNAP_CELLS to the drainage area nearest NHD's) (scenes/<name>/nhd-flowlines.json, from
//    tools/nhd_flowlines.py) on Doyles River and Moormans River, reported: the order on each NHD line's
//    cells, the named reaches at their lowest cell, and the network's density, with the threshold that
//    would match NHD's.
import { walkLeaf, filledGround, drainageArea, edgeTimes, strahler, LEAF_CHANNEL_M2 } from '../../model/leaf.js';

export const name = "reading the watershed: time to the edge, stream order, streams on the map";

const SEEDED_CELLS = 40;       // cells compared on Doyles; chosen
const LONGEST_FRAME_MS = 250;  // ms; a frame waiting longer than this for the worker fails; chosen (the readback's copy runs on the page)
const SNAP_CELLS = 3;          // cells an NHD line's cell may be moved to the model's largest drainage nearby (the plan's snap, part 3); chosen

const OPEN = { north: true, south: true, west: true, east: true };
const NOWATER = (N) => ({ depth: new Float32Array(N * N), vel: new Float32Array(2 * N * N) });

export async function run(page) {
  const out = {};
  // 1. Made-up ground: a tilt to the east with ripples, its hollows filled (and a little tilt kept so the fill leaves none).
  {
    const N = 128, dx = 10, g0 = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) g0[j * N + i] = 100 + (N - 1 - i) * dx * 0.03 + 3 * Math.sin(i / 7) * Math.sin(j / 5);
    const ground = filledGround(g0, N, OPEN), filled = filledGround(ground, N, OPEN), { area, rec } = drainageArea(filled, N, dx);
    const g = { N, dx, ground, filled, area, rec, ...NOWATER(N), open: OPEN, sheetN: (k) => (k % 2 ? 0.4 : 0.15), paved: () => false };
    const T = edgeTimes(g);
    let worst = 0, n = 0;
    for (let k = 0; k < N * N; k += 37) {
      const i = k % N, j = (k - i) / N, w = walkLeaf(g, [(i + 0.5) * dx, (j + 0.5) * dx]);
      if (w.end !== 'edge' || !Number.isFinite(T[k])) throw new Error(`made-up ground: cell ${i},${j} the walk ended '${w.end}', the field ${T[k]}`);
      worst = Math.max(worst, Math.abs(T[k] - w.seconds) / Math.max(w.seconds, 1)); n++;
    }
    if (worst > 0.01) throw new Error(`made-up ground: the time to the edge is ${(100 * worst).toFixed(2)} % off the walk's`);
    // A channel of moving water: 1 m/s east, 0.5 m deep, every cell a channel; the plane falls east.
    const P = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) P[j * N + i] = 100 + (N - 1 - i) * dx * 0.01;
    const f2 = filledGround(P, N, OPEN), d2 = drainageArea(f2, N, dx), c = { N, dx, ground: P, filled: f2, area: new Float32Array(N * N).fill(2 * LEAF_CHANNEL_M2), rec: d2.rec, ...NOWATER(N), open: OPEN, sheetN: () => 0.24, paved: () => false };
    for (let k = 0; k < N * N; k++) { c.depth[k] = 0.5; c.vel[2 * k] = 1; }
    const T2 = edgeTimes(c), k2 = 64 * N + 10, want = (N - 1 - 10) * dx;
    if (Math.abs(T2[k2] - want) > 0.01 * want) throw new Error(`moving water: ${T2[k2].toFixed(1)} s from 10 cells in, want ${want} s (length / speed)`);
    out.madeUp = `${n} cells within ${(100 * worst).toExponential(1)} % of the walk; moving water ${T2[k2].toFixed(1)} s for ${want} m at 1 m/s`;
  }
  // 2. Strahler on a binary tree: cells 0..14 as a heap (cell k drains to (k - 1) / 2), on a 4 x 4 grid.
  {
    const N = 4, rec = new Int32Array(16).fill(-1), area = new Float32Array(16).fill(1e6);
    for (let k = 1; k < 15; k++) rec[k] = (k - 1) >> 1;
    rec[15] = 0;   // an order-1 stream joining at the root
    let o = strahler(rec, area, N, 1e5);
    const want = [4, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    if (want.some((v, k) => o[k] !== v)) throw new Error(`Strahler on a binary tree: ${[...o].join(' ')}, want ${want.join(' ')}`);
    area[15] = 1e4; area[14] = 1e4;   // two cells under the threshold: not streams, and cell 6 is then order 1
    o = strahler(rec, area, N, 1e5);
    if (o[15] !== 0 || o[14] !== 0 || o[6] !== 1 || o[2] !== 2 || o[0] !== 3) throw new Error(`Strahler with cells under the threshold: ${[...o].join(' ')}`);
    out.strahler = 'a binary tree of 8 headwaters is order 4 at its root; an order 1 joining it leaves it 4';
  }

  // 3-6 in the page.
  const page1 = await page.evaluate(async ({ seeded, snap }) => {
    const w = window.watershed, L = await import('/model/leaf.js'), { rng } = await import('/dev/lib/helpers.js');
    const res = {};
    w.resume();   // the harness pauses the page (checks drive frames); the overlays' refresh is the page's own loop
    try {
    await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
    const T = w.terrain, N = T.size, dx = T.cellSize, open = T.openEdges;
    // 3. Dry: the field against the walk.
    const ground = await T.readGround(), filled = L.filledGround(ground, N, open), { area, rec } = L.drainageArea(filled, N, dx);
    const g = { N, dx, ground, filled, area, rec, depth: new Float32Array(N * N), vel: new Float32Array(2 * N * N), open, sheetN: (k) => [0.15, 0.4, 0.8][k % 3], paved: () => false };
    const Tf = L.edgeTimes(g), r = rng(11);
    let worst = 0, worstAt = null, ends = {};
    for (let q = 0; q < seeded; q++) {
      const i = Math.floor((0.05 + 0.9 * r()) * N), j = Math.floor((0.05 + 0.9 * r()) * N), k = j * N + i, tr = L.walkLeaf(g, [(i + 0.5) * dx, (j + 0.5) * dx]);
      ends[tr.end] = (ends[tr.end] ?? 0) + 1;
      if (tr.end !== 'edge') { if (Number.isFinite(Tf[k])) return { error: `Doyles dry: the walk from ${i},${j} ended '${tr.end}' but the field gives ${Tf[k]} s` }; continue; }
      const e = Math.abs(Tf[k] - tr.seconds) / tr.seconds;
      if (e > worst) { worst = e; worstAt = [i, j, Tf[k], tr.seconds]; }
    }
    res.dry = { worst, worstAt, ends };
    // With the water: the worker's times beside the leaf's.
    w.sidebar.choose('overlay', 'edgetime');
    const t0 = performance.now(), info = await w.updateReading();
    res.doyles = { ms: info.ms, wallMs: Math.round(performance.now() - t0), stats: info.stats, maxOrder: info.maxOrder, size: N };
    for (let q = 0; q < 3; q++) await new Promise((r) => requestAnimationFrame(r));   // the buffer is sent with the next frame's overlay pass
    const times = new Float32Array(await w.renderer.getArrayBufferAsync(w.reading.data.value));
    const ratios = [];
    for (let q = 0; q < 10; q++) {
      const i = Math.floor((0.1 + 0.8 * r()) * N), j = Math.floor((0.1 + 0.8 * r()) * N), tr = await w.dropLeafAt((i + 0.5) * dx, (j + 0.5) * dx);
      if (tr.end === 'edge') ratios.push(+(times[4 * (j * N + i)] / tr.seconds).toFixed(2));
    }
    res.doyles.fieldOverLeaf = ratios.sort((a, b) => a - b);

    await w.fillStreams();   // the streams filled on base flow, as a landscape opens in the app (decision 96)
    // 5. Readbacks: count them over 2 s on the map, with and without streams, the overlay 'water'.
    const rb = w.renderer, orig = rb.getArrayBufferAsync.bind(rb);
    let reads = 0;
    rb.getArrayBufferAsync = (a, ...more) => { if ((a?.array?.length ?? 0) >= N * N) reads++; return orig(a, ...more); };   // whole-grid readbacks only (the readout's small ones go on as before)
    const count = async (ms) => { const r0 = reads; const until = performance.now() + ms; while (performance.now() < until) await new Promise((r) => requestAnimationFrame(r)); return reads - r0; };
    w.setView('plan'); w.sidebar.choose('overlay', 'water'); w.wakeSim();
    const without = await count(2000);
    w.setStreams(true); w.wakeSim();
    const t9 = performance.now();
    while (!w.reading.hasOrder) { if (performance.now() - t9 > 20000) throw new Error('streams on the map: the network never came'); await new Promise((r) => requestAnimationFrame(r)); }
    const withStreams = await count(2000);   // the network is worked out once; then nothing is read back
    // 6. Streams: the cells' own flow and the widened one in the overlay buffer.
    const D = new Float32Array(await orig(w.reading.data.value)), O = new Float32Array(await orig(w.ecology.overlayData.value));
    const { STREAM_FLOW_MIN_M3_PER_S } = await import('/model/reading.js');
    let own = 0, wide = 0, maxQ = 0;
    for (let k = 0; k < N * N; k++) { if (D[4 * k + 2] >= STREAM_FLOW_MIN_M3_PER_S) own++; if (O[4 * k + 2] >= STREAM_FLOW_MIN_M3_PER_S) wide++; maxQ = Math.max(maxQ, D[4 * k + 2]); }
    res.streams = { own, wide, maxQ, waterMeshShown: w.view.waterMesh.visible };
    w.setStreams(false);
    // The time to the edge shown with the water running: refreshes over 7 s.
    w.sidebar.choose('overlay', 'edgetime'); w.wakeSim();
    const n0 = w.readingState.next;
    await count(7000);
    res.refreshes = w.readingState.next - n0;
    rb.getArrayBufferAsync = orig;
    res.reads = { without, withStreams };

    // 7. NHD: Doyles' orders and density.
    const nhd = async (sceneName, gr, ar, rc) => {
      const fl = await (await fetch(`/scenes/${sceneName}/nhd-flowlines.json`)).json();
      const order = L.strahler(rc, ar, N2(gr));
      function N2(a) { return Math.round(Math.sqrt(a.length)); }
      const n = N2(gr);
      // To the cell within `snap` whose drainage area is nearest NHD's (by ratio), so a line beside a
      // larger river is not snapped onto it.
      const snapTo = (i, j, km2) => { const want = Math.log(km2 * 1e6); let best = j * n + i, bestD = Infinity; for (let dj = -snap; dj <= snap; dj++) for (let di = -snap; di <= snap; di++) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue; const k = jj * n + ii, d = Math.abs(Math.log(ar[k]) - want); if (d < bestD) { bestD = d; best = k; } } return best; };
      const byOrder = {}, named = {};
      let cells = 0, agree = 0;
      for (const l of fl.lines) {
        if (!l.order || l.order < 1) continue;
        const got = [];
        for (let q = 0; q < l.cells.length; q += 2) got.push(order[snapTo(l.cells[q], l.cells[q + 1], l.areaKm2)]);
        const hist = {}; for (const v of got) hist[v] = (hist[v] ?? 0) + 1;
        const mode = +Object.entries(hist).sort((a, b) => b[1] - a[1])[0][0];
        (byOrder[l.order] ??= []).push(mode);
        cells += got.length; agree += got.filter((v) => v === l.order).length;
        if (l.name) {
          // The named reach's lowest line (the largest drainage), at its middle cell.
          const mid = 2 * Math.floor(l.cells.length / 4), at = snapTo(l.cells[mid], l.cells[mid + 1], l.areaKm2);
          if (!named[l.name] || l.areaKm2 > named[l.name].nhdKm2) named[l.name] = { nhd: l.order, model: order[at], nhdKm2: +l.areaKm2.toFixed(1), modelKm2: +(ar[at] / 1e6).toFixed(1) };
        }
      }
      const med = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
      const summary = Object.fromEntries(Object.entries(byOrder).map(([o, a]) => [`NHD ${o}`, `${a.length} lines, the model's median ${med(a)}`]));
      // Density: NHD's line cells against the model's channel cells; the threshold giving as many.
      const nhdCells = fl.lines.reduce((s, l) => s + l.cells.length / 2, 0), chan = ar.filter((a) => a >= 1e5).length;
      const sorted = Float32Array.from(ar).sort().reverse(), match = sorted[Math.min(sorted.length - 1, Math.round(nhdCells))];
      return { summary, named, cellsAgree: +(agree / cells).toFixed(3), nhdCells: Math.round(nhdCells), modelCells: chan, thresholdMatchingKm2: +(match / 1e6).toFixed(3) };
    };
    res.nhdDoyles = await nhd('rivanna-doyles', ground, area, rec);

    // 4. Moormans River at 2048: the worker's time, and the frames meanwhile.
    await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-moormans/scene.json' });
    const T2 = w.terrain, gm = await T2.readGround(), fm = L.filledGround(gm, T2.size, T2.openEdges), dm = L.drainageArea(fm, T2.size, T2.cellSize);
    res.nhdMoormans = await nhd('rivanna-moormans', gm, dm.area, dm.rec);
    w.setView('orbit'); w.sidebar.choose('overlay', 'edgetime');
    let longest = 0, last = performance.now(), going = true;
    const watch = (async () => { while (going) { await new Promise((r) => requestAnimationFrame(r)); const now = performance.now(); longest = Math.max(longest, now - last); last = now; } })();
    const t1 = performance.now(), m = await w.updateReading();
    going = false; await watch;
    res.moormans = { ms: m.ms, wallMs: Math.round(performance.now() - t1), stats: m.stats, maxOrder: m.maxOrder, size: T2.size, longestFrameMs: Math.round(longest) };
    return res;
    } finally {
      w.setStreams(false); w.setView('orbit'); w.sidebar.choose('overlay', 'water'); w.pause();
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
  }, { seeded: SEEDED_CELLS, snap: SNAP_CELLS });
  if (page1.error) throw new Error(page1.error);
  const p = page1;
  if (p.dry.worst > 0.01) throw new Error(`Doyles dry: the time to the edge is ${(100 * p.dry.worst).toFixed(2)} % off the walk's at ${JSON.stringify(p.dry.worstAt)}`);
  if (!(p.dry.ends.edge > SEEDED_CELLS / 2)) throw new Error(`Doyles dry: only ${p.dry.ends.edge} of ${SEEDED_CELLS} walks reached the edge (${JSON.stringify(p.dry.ends)})`);
  if (!(p.doyles.stats.farthest > 0) || p.doyles.maxOrder < 3) throw new Error(`Doyles: no times or orders came back (${JSON.stringify(p.doyles)})`);
  if (p.reads.withStreams > 0 || p.reads.without > 0) throw new Error(`whole-grid readbacks on the map in 2 s: ${p.reads.without} without streams, ${p.reads.withStreams} with (none wanted)`);
  if (p.refreshes < 1 || p.refreshes > 2) throw new Error(`the time to the edge refreshed ${p.refreshes} times in 7 s with the water running (every 5 s wanted)`);
  if (!(p.streams.own > 0) || !(p.streams.wide >= p.streams.own) || p.streams.waterMeshShown) throw new Error(`streams on the map: ${JSON.stringify(p.streams)}`);
  if (p.moormans.longestFrameMs > LONGEST_FRAME_MS) throw new Error(`Moormans River: a frame waited ${p.moormans.longestFrameMs} ms while the time to the edge was worked out`);
  const fmt = (r) => `${r.size}: worker ${Object.entries(r.ms).map(([k, v]) => `${k} ${typeof v === 'number' ? Math.round(v) : v}`).join(', ')} ms, ${r.wallMs} ms with the readback; half the map within ${(r.stats.half / 3600).toFixed(1)} h, the farthest ${(r.stats.farthest / 3600).toFixed(1)} h, no way out ${(100 * r.stats.noWayOut).toFixed(2)} %; highest order ${r.maxOrder}`;
  out.doylesDry = `${SEEDED_CELLS} cells, worst ${(100 * p.dry.worst).toExponential(1)} % off the walk (${JSON.stringify(p.dry.ends)})`;
  out.doyles = fmt(p.doyles) + `; field / leaf with the water ${p.doyles.fieldOverLeaf.join(', ')}`;
  out.moormans = fmt(p.moormans) + `; longest frame meanwhile ${p.moormans.longestFrameMs} ms`;
  out.readbacks = `whole-grid readbacks in 2 s on the map: ${p.reads.without} without streams, ${p.reads.withStreams} with; the time to the edge refreshed ${p.refreshes} times in 7 s`;
  out.streams = `${p.streams.own} cells carry a stream, ${p.streams.wide} drawn once widened; largest flow ${p.streams.maxQ.toExponential(2)} m3/s`;
  for (const [k, r] of [['nhdDoyles', p.nhdDoyles], ['nhdMoormans', p.nhdMoormans]]) {
    out[k] = `${JSON.stringify(r.summary)}; cells agreeing ${r.cellsAgree}; named ${JSON.stringify(r.named)}; density: NHD ${r.nhdCells} cells, the model ${r.modelCells} at 0.1 km2, NHD's matched at ${r.thresholdMatchingKm2} km2`;
  }
  return out;
}
