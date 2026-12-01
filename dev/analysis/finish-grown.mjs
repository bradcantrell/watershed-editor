// Finishing step for the hills grown by erosion (decision 60), on the CPU, no GPU:
//   node dev/analysis/finish-grown.mjs [--despike] [seeds...]
// Reads out/grown/seed-<n>/ (written by grow-landscapes.mjs) and writes scenes/grown-<n>/.
//   1. Spikes. Before decision 68 a few river cells kept their river's sediment while growing and
//      stood as needles, tens to hundreds of metres tall (about 0.01 % of cells), and this step
//      despiked them. Since decision 68 (open item 6) it is a tripwire: it fails if any cell
//      stands more than DESPIKE_M above the median of its eight neighbours. --despike keeps the
//      old step (any such cell drops to that median, repeated until none is left), to make the
//      seeds shipped before again.
//   2. Vertical scale, about the lowest point, for the single watersheds. With n = 1 the steady
//      state's heights scale linearly with U / K (and U / D for the diffusion), so a scale f is the
//      steady state of U / K = f x 32 with D / f: no regrow needed.
//   3. Condition (breach, then fill) as any landscape is; the counts go in the scene's log.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { conditionDem } = await import(pathToFileURL(path.join(root, 'model/fill.js')).href);
const C = await import(pathToFileURL(path.join(root, 'model/constants.js')).href);

const DESPIKE_M = 30;          // m above the neighbours' median; ridge crests on the 10 m grid stand under 26 m above all eight neighbours after despiking; chosen
const SINGLE_SCALE = 0.8;      // vertical scale of the single watersheds (U / K 32 -> 25.6), bringing their relief into 600-1,000 m; chosen
// Only when run itself: the harness imports the scripts beside its page runs (--dir=dev/analysis).
const MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const DESPIKE = process.argv.includes('--despike');
const seeds = process.argv.slice(2).filter((a) => a !== '--despike').map(Number);
if (!seeds.length) seeds.push(1, 2, 3, 4);

for (const seed of MAIN ? seeds : []) {
  const src = path.join(root, 'out/grown', `seed-${seed}`), dst = path.join(root, 'scenes', `grown-${seed}`);
  const meta = JSON.parse(fs.readFileSync(path.join(src, 'scene.json'), 'utf8'));
  const b = fs.readFileSync(path.join(src, 'heights.f32'));
  const h = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), n = meta.size, h0 = h.slice();
  if (h.length !== n * n) throw new Error(`seed ${seed}: ${h.length} heights for a ${n} x ${n} grid`);
  const walls = meta.walls ?? {}, single = !!(walls.north || walls.east || walls.west || walls.south);
  const open = { north: !walls.north, south: !walls.south, east: !walls.east, west: !walls.west };
  const log = [...(meta.log ?? [])];

  let passes = 0, changed, highest = 0;
  const nb = new Float32Array(8);
  do {
    changed = 0; passes++;
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const c = j * n + i; let k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) nb[k++] = h[c + dy * n + dx];
      nb.sort(); const med = (nb[3] + nb[4]) / 2;
      if (passes === 1) highest = Math.max(highest, h[c] - med);
      if (h[c] - med > DESPIKE_M) { changed++; if (DESPIKE) h[c] = med; }
    }
    if (changed && !DESPIKE) throw new Error(`seed ${seed}: ${changed} cells stand more than ${DESPIKE_M} m above their neighbours' median (highest ${highest.toFixed(0)} m): needles; not shipped (--despike would flatten them)`);
  } while (changed && passes < 100);
  if (changed) throw new Error(`seed ${seed}: despiking did not settle in ${passes} passes`);
  if (DESPIKE) {
    let cells = 0, drop = 0;
    for (let k = 0; k < h.length; k++) if (h[k] !== h0[k]) { cells++; drop = Math.max(drop, h0[k] - h[k]); }
    log.push(`despiked ${cells} cells (${(cells / h.length * 100).toFixed(3)} %) in ${passes} passes, largest drop ${drop.toFixed(0)} m`);
  } else log.push(`no spikes: no cell more than ${DESPIKE_M} m above its neighbours' median (highest ${highest.toFixed(1)} m); not despiked`);

  if (single) {
    let lo = Infinity; for (const x of h) lo = Math.min(lo, x);
    for (let k = 0; k < h.length; k++) h[k] = lo + SINGLE_SCALE * (h[k] - lo);
    log.push(`heights scaled by ${SINGLE_SCALE} about the outlet (U / K ${(32 * SINGLE_SCALE).toFixed(1)} instead of 32)`);
  }

  const r = conditionDem(h, n, open, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
  log.push(`conditioning then changed ${r.changed} cells (${(r.share * 100).toFixed(3)} %): ${r.cutCells} cut (deepest ${r.maxCut.toFixed(2)} m), ${r.fillCells} filled (deepest ${r.maxFill.toFixed(2)} m)`);
  let lo = Infinity, hi = -Infinity; for (const x of h) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  log.push(`shipped relief ${(hi - lo).toFixed(0)} m`);

  fs.mkdirSync(dst, { recursive: true });
  fs.writeFileSync(path.join(dst, 'heights.f32'), Buffer.from(h.buffer));
  fs.writeFileSync(path.join(dst, 'scene.json'), JSON.stringify({ ...meta, heightRange_m: [lo, hi], soilStart: { rule: 'steady-state', thickness_m: 1.02, why: 'soil production P0 exp(-h/h*) against Blue Ridge erosion, h = h* ln(P0/E) (Heimsath et al. 1997, Duxbury et al. 2015); none on slopes steeper than soil-mantled slopes stand (Roering et al. 1999); decision 66' }, log, finished: `dev/analysis/finish-grown.mjs: ${DESPIKE ? 'despiked' : 'checked for spikes (none)'}, scaled (single watersheds), conditioned` }, null, 2) + '\n');
  console.log(`seed ${seed}: ${log.slice(-4).join('; ')}`);
}
