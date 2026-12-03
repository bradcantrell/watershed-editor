// Stream names for the real scenes (stage 4 part 3): NHDPlus HR's GNIS names
// (scenes/<name>/nhd-flowlines.json, from tools/nhd_flowlines.py) put on the model's own channels.
//
// 1. The model's channels: the scene's heights with their pits filled, D8 drainage area
//    (model/leaf.js, as the page routes them with every edge open), channels over LEAF_CHANNEL_M2.
//    This is why the tool is in Node: it uses the page's own routing.
// 2. Each named NHD line's cells are snapped to the channel cell within SNAP_CELLS whose drainage area
//    is nearest NHD's (TotDASqKm, by ratio), so a line beside a larger river is not snapped onto it.
// 3. The name then runs down the model's channel (its D8 receivers) from the line's most upstream
//    snapped cell to its most downstream one, so it follows the model's stream, not NHD's line.
//    Lines are taken largest drainage first, and a cell keeps the first name it gets, so at a
//    confluence the main stem keeps its name.
// 4. Where a name's stretches do not meet (one NHD line ends a little short of the next), the cells
//    between them down the model's channel take the name, up to GAP_CELLS.
// Out: scenes/<name>/names.u16.z (one u16 a cell, 0 no name, k the k-th name; little-endian,
// row-major, row 0 north; deflate-raw), and a "names" entry in scene.json: the table, the source,
// and what was placed. scene.json is written back as the Python tools write it (indent 2, non-ASCII
// as \u escapes), so nothing else in it changes.
// The page says "unnamed tributary of" the next named reach downstream for channel cells with 0.
//
//   node tools/nhd_names.mjs [scene ...]   (default: rivanna-doyles rivanna-moormans)
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
import { filledGround, drainageArea, LEAF_CHANNEL_M2 } from '../model/leaf.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SNAP_CELLS = 3;          // cells an NHD line's cell may move to reach the model's channel (stage 4 plan, part 3); chosen
const RUN_FACTOR = 3;          // a name runs down the model's channel at most this many times the NHD line's own length in cells; chosen (the model's channel wanders where NHD's line is straight)
const GAP_CELLS = 80;          // cells down the model's channel over which a name is joined to itself where two of its NHD lines' snapped stretches do not meet; chosen
const OPEN = { north: true, south: true, west: true, east: true };   // a scene opens with every edge open

// scene.json is edited as text (as tools/compact_scene.mjs does), so the rest of it stays as the
// Python tools wrote it: the "names" entry goes last, replacing one from an earlier run. Written in
// Python's style (indent 2, non-ASCII as \u escapes).
const pyJson = (o) => JSON.stringify(o, null, 2).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
function writeNames(file, info) {
  let text = fs.readFileSync(file, 'utf8');
  const at = text.indexOf(',\n  "names": {');
  if (at >= 0) text = text.slice(0, at) + '\n}\n';
  if (!text.endsWith('\n}\n')) throw new Error(`${file} does not end as a JSON object written by the tools`);
  text = text.slice(0, -3) + ',\n  "names": ' + pyJson(info).replace(/\n/g, '\n  ') + '\n}\n';
  JSON.parse(text);
  fs.writeFileSync(file, text);
}
const scenes = process.argv.slice(2).length ? process.argv.slice(2) : ['rivanna-doyles', 'rivanna-moormans'];
for (const name of scenes) {
  const dir = path.join(ROOT, 'scenes', name), meta = JSON.parse(fs.readFileSync(path.join(dir, 'scene.json'), 'utf8'));
  const N = meta.size, dx = meta.cellSize_m, n = N * N;
  const raw = fs.readFileSync(path.join(dir, 'heights.f32'));
  const h = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  if (h.length !== n) throw new Error(`${name}: ${h.length} heights for a ${N} grid`);
  const fl = JSON.parse(fs.readFileSync(path.join(dir, 'nhd-flowlines.json'), 'utf8'));
  const { area, rec } = drainageArea(filledGround(h, N, OPEN), N, dx);
  const channel = (k) => area[k] >= LEAF_CHANNEL_M2;
  const snap = (i, j, km2) => {
    const want = Math.log(km2 * 1e6); let best = -1, bestD = Infinity;
    for (let dj = -SNAP_CELLS; dj <= SNAP_CELLS; dj++) for (let di = -SNAP_CELLS; di <= SNAP_CELLS; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
      const k = jj * N + ii;
      if (!channel(k)) continue;
      const d = Math.abs(Math.log(area[k]) - want);
      if (d < bestD) { bestD = d; best = k; }
    }
    return best;
  };
  const named = fl.lines.filter((l) => l.name && l.areaKm2 > 0).sort((a, b) => b.areaKm2 - a.areaKm2);
  const table = [...new Set(named.map((l) => l.name))].sort();
  const index = new Map(table.map((t, q) => [t, q + 1]));
  const grid = new Uint16Array(n), placed = {}, missed = [];
  for (const l of named) {
    const id = index.get(l.name), cells = [];
    for (let q = 0; q < l.cells.length; q += 2) { const k = snap(l.cells[q], l.cells[q + 1], l.areaKm2); if (k >= 0) cells.push(k); }
    if (!cells.length) { missed.push(`${l.name} (${l.id}, ${l.areaKm2.toFixed(1)} km2)`); continue; }
    // From the snapped cell with the least drainage down the model's channel to the one with the most.
    let top = cells[0], low = cells[0];
    for (const k of cells) { if (area[k] < area[top]) top = k; if (area[k] > area[low]) low = k; }
    let k = top, steps = 0, count = 0;
    const limit = RUN_FACTOR * (l.cells.length / 2) + 2 * SNAP_CELLS;
    for (;;) {
      if (!grid[k]) { grid[k] = id; count++; }
      else if (grid[k] !== id) break;   // reached a reach named already (a larger one)
      if (k === low || ++steps > limit) break;
      k = rec[k];
      if (k < 0) break;
    }
    if (steps > limit) {
      // The model's channel from the top never met the line's lowest cell: name the snapped cells alone.
      for (const c of cells) if (!grid[c]) { grid[c] = id; count++; }
    }
    placed[l.name] = (placed[l.name] ?? 0) + count;
  }
  // 4. Gaps: from each named cell whose next cell down is unnamed, follow the channel; if the same
  // name comes again within GAP_CELLS, the cells between take it.
  let joined = 0;
  for (let k0 = 0; k0 < n; k0++) {
    const id = grid[k0], r0 = rec[k0];
    if (!id || r0 < 0 || grid[r0]) continue;
    const between = [];
    let k = r0;
    while (k >= 0 && !grid[k] && between.length < GAP_CELLS) { between.push(k); k = rec[k]; }
    if (k >= 0 && grid[k] === id) { for (const c of between) grid[c] = id; joined += between.length; placed[table[id - 1]] += between.length; }
  }
  const z = zlib.deflateRawSync(Buffer.from(grid.buffer), { level: 9 });
  if (Buffer.compare(zlib.inflateRawSync(z), Buffer.from(grid.buffer)) !== 0) throw new Error(`${name}: the names do not decode`);
  fs.writeFileSync(path.join(dir, 'names.u16.z'), z);
  // A name with no cell whose lines reach the map's edge flows in from beyond it: the model takes no
  // water in at its edges, so that stream is not on the model's map (its catchment is outside).
  const onEdge = (l) => { for (let q = 0; q < l.cells.length; q += 2) { const i = l.cells[q], j = l.cells[q + 1]; if (i === 0 || j === 0 || i === N - 1 || j === N - 1) return true; } return false; };
  const none = table.filter((t) => !placed[t]);
  const fromBeyond = none.filter((t) => named.some((l) => l.name === t && onEdge(l)));
  const notPlaced = none.filter((t) => !fromBeyond.includes(t));
  const info = {
    file: 'names.u16.z', encoding: 'deflate-raw',
    format: 'uint16 little-endian, row-major, row 0 north, column 0 west. 0 no name, k the k-th entry of "table" (1-based)',
    source: `GNIS names of NHDPlus High Resolution network flowlines (nhd-flowlines.json: ${meta.nhdFlowlines?.source ?? 'see scene.json'}), snapped within ${SNAP_CELLS} cells to the model's D8 channels over ${LEAF_CHANNEL_M2 / 1e6} km2 by the drainage area nearest NHD's, and run down the model's channel (tools/nhd_names.mjs)`,
    table, cells: placed, fromBeyondTheMap: fromBeyond, namesNotPlaced: notPlaced, linesMissed: missed,
  };
  writeNames(path.join(dir, 'scene.json'), info);
  console.log(`${name}: ${table.length} names, ${Object.values(placed).reduce((a, b) => a + b, 0)} cells named (${joined} joining gaps); from beyond the map (no cell): ${fromBeyond.join(', ') || 'none'}; not placed: ${notPlaced.join(', ') || 'none'}; lines missed ${missed.length}; ${(z.length / 1024).toFixed(0)} KB`);
}
