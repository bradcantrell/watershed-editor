// Landscapes grown by erosion (open item 6; decision 29's "real fix"): from low noise, the
// long-term mode with uplift runs to a steady state where erosion balances uplift, on a coarse grid
// first, then refined. Stages (each grid covers the same 10.24 km):
//   1. 256 x 256 cells of 40 m, bare rock, uplift, until the mean change per year is within
//      STEADY_TOLERANCE of zero (or MAX_YEARS);
//   2. upsampled to 512 x 512 cells of 20 m, more years so channels sharpen at the finer grid;
//   3. upsampled to 1024 x 1024 cells of 10 m, a short run with soil creep, then conditioned.
// Writes out/grown/seed-<n>/heights.f32 and a picture per stage. Not a check (a long GPU job: run
// under the GPU lease). GROW_TRIAL=1 runs only a short first stage of one seed, to time it.
//   node dev/harness.mjs grow --dir=dev/analysis --gpu=nvidia --logon-guard=external
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'grow landscapes by erosion';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TRIAL = process.env.GROW_TRIAL === '1', STAGE1_ONLY = process.env.GROW_STAGE1 === '1';
const SEEDS = TRIAL || STAGE1_ONLY ? [1] : (process.env.GROW_SEEDS ?? '1,2,3,4,5,6,7,8').split(',').map(Number);
const P = {
  extent: 10240,
  uplift: Number(process.env.GROW_U ?? 4e-3),   // m/yr; chosen (fast, so steady state comes within the run; relief is set by uplift / K; this is a generator, not the Blue Ridge's real rate)
  kBr: Number(process.env.GROW_K ?? 1.25e-4),   // chosen with the uplift for about 600-800 m of relief over 10 km at steady state (relief is set by U / K)
  noiseM: 2,                 // m of starting roughness; chosen
  refineNoiseM: Number(process.env.GROW_REFINE_NOISE ?? 1),   // m of white noise added at each finer grid (seeded), so the finer stages have something to start new side channels on (Claude (hub)); chosen
  diffusivity: Number(process.env.GROW_D ?? 0.5),   // m^2/yr: linear diffusion of the land surface itself (rock and soil alike; Tucker and Bras 1998's hillslope term), applied between long-term chunks, so hilltops round and valleys space out; chosen
  stages: TRIAL
    ? [{ size: 256, dt: 18, years: 40000 }]
    : STAGE1_ONLY ? [{ size: 256, dt: 18, years: 600000, untilSteady: true }]
    : [{ size: 256, dt: 18, years: 600000, untilSteady: true, d: 1 }, { size: 512, dt: 9, years: 100000, d: 0.5 }, { size: 1024, dt: 4.5, years: 25000, creep: true, d: 0.2 }],   // d: the diffusivity's share in each stage (finer grids keep finer channels)
  outletShare: 0.25,         // single-watershed seeds: base level only along this middle share of the south edge (one trunk river); the north, west and east edges walled (ridgelines); chosen (Claude (hub))
  openEdgeSeeds: [1],        // seeds grown with every edge open (the 'open edges' variant); the rest are single watersheds
  steadyTolerance: 0.02,
  spikeM: 100,               // m: a cell this far above all eight neighbours after a chunk is a numerical spike (a river cell that kept its sediment); the seed is abandoned. Seed 1's finished map had none over 75 m; chosen     // |mean rise| under 2 % of uplift over a check interval; chosen
};

export async function run(page) {
  const out = {};
  for (const seed of SEEDS) {
    const single = !P.openEdgeSeeds.includes(seed);
    let r;
    try { r = await page.evaluate(async ({ seed, P, single }) => {
      const w = window.watershed, C = w.constants, v = w.view;
      const W = await import('/dev/lib/water-helpers.js');
      const { rng } = await import('/dev/lib/helpers.js');
      const t0 = performance.now(), log = [], shots = {};
      let heights = null, size = 0;
      const upsample = (h, n) => {
        const m = 2 * n, o = new Float32Array(m * m);
        for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
          const x = Math.min(n - 1.001, Math.max(0, (i + 0.5) / 2 - 0.5)), y = Math.min(n - 1.001, Math.max(0, (j + 0.5) / 2 - 0.5));
          const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, k = y0 * n + x0;
          o[j * m + i] = (h[k] * (1 - fx) + h[k + 1] * fx) * (1 - fy) + (h[k + n] * (1 - fx) + h[k + n + 1] * fx) * fy;
        }
        return o;
      };
      for (const [si, st] of P.stages.entries()) {
        const dx = P.extent / st.size;
        if (!heights) { const r = rng(seed), n = st.size; heights = new Float32Array(n * n); for (let k = 0; k < n * n; k++) heights[k] = 100 + r() * P.noiseM; }
        else { heights = upsample(heights, size); const r2 = rng(seed * 100 + si); for (let k = 0; k < heights.length; k++) heights[k] += (r2() - 0.5) * 2 * P.refineNoiseM; }
        size = st.size;
        await w.newLandscape({ kind: 'heights', data: { heights, size, cellSize: dx, title: `grown ${seed}` }, plants: 'bare' });
        if (single) w.setWalls({ north: true, west: true, east: true });
        const t = w.terrain, lt = w.longTerm, e = w.erosion;
        W.quiet(w.water);
        t.setSoil(new Float32Array(size * size));
        e.setCreepDiffusivity(st.creep ? C.CREEP_DIFFUSIVITY_M2_PER_YR : 0);
        // One watershed: flow paths wind to the single outlet, longer than an open map's (about 2 x the
        // side), so the routing fill and the discharge need more sweeps to converge; with the defaults,
        // trunk cells became pits that kept a river's sediment and grew spikes (first single-outlet run).
        lt.fillSweeps = single ? 4 * size : undefined; lt.warmSweeps = single ? 2 * size : undefined;
        lt.reset(); lt.setStepYears(st.dt); lt.setUplift(P.uplift); lt.setErodibility({ kBr: P.kBr, kSed: P.kBr });
        lt.setProduction?.(false);   // the shipped scenes were grown without soil production (decision 117); their soil is set from its steady state when loaded
        const chunk = 500, steps = Math.round(st.years / st.dt);
        let prev = null, done = 0, steady = false;
        for (let s = 0; s < steps && !steady; s += chunk) {
          lt.step(Math.min(chunk, steps - s)); done = s + chunk;
          await w.renderer.backend.device.queue.onSubmittedWorkDone();
          if (P.diffusivity > 0) {
            // Hillslope diffusion over the chunk's years, explicit, in sub-steps within D dt / dx^2 <= 0.2.
            const g = await t.readGround(), n = size, years = Math.min(chunk, steps - s) * st.dt;
            const D = P.diffusivity * (st.d ?? 1);
            const sub = Math.max(1, Math.ceil(years * D / (0.2 * dx * dx))), k = years * D / sub / (dx * dx);
            const tmp = new Float32Array(g.length);
            for (let q = 0; q < sub; q++) {
              for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
                const c = j * n + i;
                if (!single && (i === 0 || j === 0 || i === n - 1 || j === n - 1)) { tmp[c] = g[c]; continue; }   // open edges hold their height
                if (single && j === n - 1) { tmp[c] = g[c]; continue; }   // the south edge: its outlet holds base level, its rim is set below
                // Walled edges: no flux across them (the missing neighbour mirrors this cell).
                const wv = i > 0 ? g[c - 1] : g[c], ev = i < n - 1 ? g[c + 1] : g[c], nv = j > 0 ? g[c - n] : g[c], sv = j < n - 1 ? g[c + n] : g[c];
                tmp[c] = g[c] + k * (wv + ev + nv + sv - 4 * g[c]);
              }
              g.set(tmp);
            }
            if (single) {
              // The south edge outside the outlet stretch: kept above its inland neighbour by more than a
              // chunk's uplift, so nothing drains there (it stands as ridge, not base level).
              const a0 = Math.floor(n * (0.5 - P.outletShare / 2)), a1 = Math.ceil(n * (0.5 + P.outletShare / 2));
              const margin = P.uplift * years + 5;
              for (let i = 0; i < n; i++) if (i < a0 || i >= a1) { const c = (n - 1) * n + i; g[c] = g[c - n] + margin; }
            }
            // Spike guard: abandon the seed rather than ship a needle.
            for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
              const c = j * n + i;
              let m = -Infinity; for (let dy = -1; dy <= 1; dy++) for (let dx2 = -1; dx2 <= 1; dx2++) if (dx2 || dy) m = Math.max(m, g[c + dy * n + dx2]);
              if (g[c] - m > P.spikeM) throw new Error(`spike: cell (${i}, ${j}) stands ${(g[c] - m).toFixed(0)} m above its neighbours at stage ${si + 1}, year ${Math.round((s + chunk) * st.dt)}`);
            }
            const z0 = await t.readChange();
            t.setHeights(g); t.setSoil(new Float32Array(n * n)); lt.groundChanged();   // the ground moved: a cold start, its routing fill from the top (decision 68)
            // setHeights starts a new landscape (change 0): keep the running mean change for the steady test.
            if (prev !== null) { let m0 = 0; for (const x of z0) m0 += x; prev -= m0 / z0.length; }
          }
          if (st.untilSteady && (s / chunk) % 20 === 19) {
            const z = await t.readChange(); let m = 0; for (const x of z) m += x; m /= z.length;
            if (prev !== null) { const rate = (m - prev) / (20 * chunk * st.dt); steady = Math.abs(rate) < P.steadyTolerance * P.uplift; log.push(`stage ${si + 1} year ${Math.round(done * st.dt)}: mean change ${(rate * 1000).toFixed(3)} mm/yr`); }
            prev = m;
          }
        }
        heights = await t.readGround();
        let lo = Infinity, hi = -Infinity; for (const x of heights) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
        log.push(`stage ${si + 1}: ${size} x ${size} at ${dx} m, ${Math.round(Math.min(done, steps) * st.dt).toLocaleString('en')} yr${steady ? ' (steady)' : ''}, relief ${(hi - lo).toFixed(0)} m, ${((performance.now() - t0) / 1000).toFixed(0)} s so far`);
        w.setView('orbit'); v.setOverlay('water'); v.setCursorVisible(false);
        const px = await v.renderToPixels(1280, 720);
        const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), 1280, 720), 0, 0);
        shots[`stage${si + 1}`] = c.toDataURL('image/png');
        lt.reset(); lt.setUplift(0); lt.setErodibility({ kBr: C.LT_K_BR, kSed: C.LT_K_SED }); e.setCreepDiffusivity(C.CREEP_DIFFUSIVITY_M2_PER_YR); lt.setProduction?.(true);
      }
      if (single) {
        // The rim settles to just above its inland neighbours: a ridge, not a wall.
        const n = size, a0 = Math.floor(n * (0.5 - P.outletShare / 2)), a1 = Math.ceil(n * (0.5 + P.outletShare / 2));
        for (let i = 0; i < n; i++) if (i < a0 || i >= a1) { const c = (n - 1) * n + i; heights[c] = heights[c - n] + 2; }
      }
      // Condition as any landscape is (breach, then fill): with grown valleys it should change little.
      const { conditionDem } = await import('/model/fill.js');
      const before = heights.slice();
      const cond = conditionDem(heights, size, w.terrain.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
      log.push(`conditioning changed ${cond.changed} cells (${(cond.share * 100).toFixed(3)} %): ${cond.cutCells} cut (deepest ${cond.maxCut.toFixed(2)} m), ${cond.fillCells} filled (deepest ${cond.maxFill.toFixed(2)} m)`);
      let lo2 = Infinity, hi2 = -Infinity; for (const x of heights) { lo2 = Math.min(lo2, x); hi2 = Math.max(hi2, x); }
      log.push(`final relief ${(hi2 - lo2).toFixed(0)} m`);
      // Map picture of the final landscape.
      w.terrain.setHeights(heights);
      w.setView('plan'); v.setOverlay('water');
      { const px = await v.renderToPixels(1280, 720); const c = document.createElement('canvas'); c.width = 1280; c.height = 720; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), 1280, 720), 0, 0); shots.finalMap = c.toDataURL('image/png'); }
      W.restore(w);
      return { log, shots, heights: Array.from(heights), size, seconds: (performance.now() - t0) / 1000 };
    }, { seed, P, single }); } catch (e) { console.log(`        seed${seed}: abandoned: ${String(e.message ?? e).split(String.fromCharCode(10))[0]}`); await page.evaluate(() => window.watershed && import('/dev/lib/water-helpers.js').then((W) => W.restore?.(window.watershed))).catch(() => {}); continue; }
    const dir = path.join(ROOT, 'out', 'grown', `seed-${seed}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'heights.f32'), Buffer.from(new Float32Array(r.heights).buffer));
    let lo = Infinity, hi = -Infinity; for (const x of r.heights) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    await fs.writeFile(path.join(dir, 'scene.json'), JSON.stringify({
      format: 'watershed-scene/1', name: `grown-${seed}`, title: `hills, seed ${seed} (grown by erosion${single ? ', one watershed' : ', draining to every edge'})`, size: r.size, cellSize_m: P.extent / r.size,
      walls: single ? { north: true, west: true, east: true } : {}, outlet: single ? `the middle ${P.outletShare * 100} % of the south edge` : 'every edge',
      heights: 'heights.f32', heightsFormat: 'float32 little-endian, row-major, row 0 north, column 0 west', heightRange_m: [lo, hi],
      source: `grown by erosion from seeded noise (dev/analysis/grow-landscapes.mjs): uplift ${P.uplift} m/yr, K ${P.kBr}, surface diffusion ${P.diffusivity} m^2/yr; a stylised steady-state landscape, not a reconstruction of a real place (decision 60)`,
      log: r.log,
    }, null, 2) + String.fromCharCode(10));
    for (const [k, png] of Object.entries(r.shots)) await fs.writeFile(path.join(dir, `${k}.png`), Buffer.from(png.split(',')[1], 'base64'));
    out[`seed${seed}`] = `${r.size} x ${r.size}, ${r.seconds.toFixed(0)} s. ` + r.log.join('; ');
  }
  // Finishing step (despike, scale the single watersheds, condition) into scenes/grown-<seed>/.
  const { execFileSync } = await import('node:child_process');
  const grown = SEEDS.filter((s) => out[`seed${s}`]);
  if (grown.length) out.finished = execFileSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'finish-grown.mjs'), ...grown.map(String)], { encoding: 'utf8' }).trim();
  return out;
}
