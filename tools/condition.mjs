// Condition a height grid so every cell drains to an edge, with the same code the page uses
// for generated terrain (model/fill.js: constrained breaching, then filling).
//
//   node tools/condition.mjs <in.f32> <out.f32> <N>
//
// in/out: float32 little-endian, N x N, row-major, row 0 = north. Prints the statistics as JSON.
import fs from 'node:fs';
import { conditionDem, countUndrained, ALL_EDGES_OPEN } from '../model/fill.js';
import * as C from '../model/constants.js';

const [inPath, outPath, nArg] = process.argv.slice(2);
const N = Number(nArg);
if (!inPath || !outPath || !(N > 0)) { console.error('usage: node tools/condition.mjs <in.f32> <out.f32> <N>'); process.exit(2); }
const buf = fs.readFileSync(inPath);
if (buf.length !== N * N * 4) { console.error(`expected ${N * N * 4} bytes, got ${buf.length}`); process.exit(2); }
const h = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
for (const v of h) if (!Number.isFinite(v)) { console.error('input has cells with no height'); process.exit(2); }
const stats = conditionDem(h, N, ALL_EDGES_OPEN, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
const stuck = countUndrained(h, N, ALL_EDGES_OPEN);
if (stuck) { console.error(`${stuck} cells still do not drain`); process.exit(1); }
fs.writeFileSync(outPath, Buffer.from(h.buffer));
console.log(JSON.stringify({ ...stats, stuck, breachMaxDepth_m: C.BREACH_MAX_DEPTH_M, breachMaxLength_cells: C.BREACH_MAX_LENGTH_CELLS }));
