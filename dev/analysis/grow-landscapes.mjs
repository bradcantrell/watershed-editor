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
const TRIAL = process.env.GROW_TRIAL === '1';
const SEEDS = TRIAL ? [1] : (process.env.GROW_SEEDS ?? '1,2,3,4,5,6,7,8').split(',').map(Number);
const P = {
  extent: 10240,
  uplift: 1e-3,              // m/yr; chosen (fast, so steady state comes within the run; relief is set by uplift / K)
  kBr: 2.5e-5,               // chosen for about 600-800 m of relief over 10 km at steady state (trial)
  noiseM: 2,                 // m of starting roughness; chosen
  stages: TRIAL
    ? [{ size: 256, dt: 18, years: 40000 }]
    : [{ size: 256, dt: 18, years: 600000, untilSteady: true }, { size: 512, dt: 9, years: 100000 }, { size: 1024, dt: 4.5, years: 25000, creep: true }],
  steadyTolerance: 0.02,     // |mean rise| under 2 % of uplift over a check interval; chosen
};

export async function run(page) {
  const out = {};
  for (const seed of SEEDS) {
    const r = await page.evaluate(async ({ seed, P }) => {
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
        else heights = upsample(heights, size);
        size = st.size;
        await w.newLandscape({ kind: 'heights', data: { heights, size, cellSize: dx, title: `grown ${seed}` }, plants: 'bare' });
        const t = w.terrain, lt = w.longTerm, e = w.erosion;
        W.quiet(w.water);
        t.setSoil(new Float32Array(size * size));
        e.setCreepDiffusivity(st.creep ? C.CREEP_DIFFUSIVITY_M2_PER_YR : 0);
        lt.reset(); lt.setStepYears(st.dt); lt.setUplift(P.uplift); lt.setErodibility({ kBr: P.kBr, kSed: P.kBr });
        const chunk = 500, steps = Math.round(st.years / st.dt);
        let prev = null, done = 0, steady = false;
        for (let s = 0; s < steps && !steady; s += chunk) {
          lt.step(Math.min(chunk, steps - s)); done = s + chunk;
          await w.renderer.backend.device.queue.onSubmittedWorkDone();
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
        lt.reset(); lt.setUplift(0); lt.setErodibility({ kBr: C.LT_K_BR, kSed: C.LT_K_SED }); e.setCreepDiffusivity(C.CREEP_DIFFUSIVITY_M2_PER_YR);
      }
      W.restore(w);
      return { log, shots, heights: Array.from(heights), size, seconds: (performance.now() - t0) / 1000 };
    }, { seed, P });
    const dir = path.join(ROOT, 'out', 'grown', `seed-${seed}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'heights.f32'), Buffer.from(new Float32Array(r.heights).buffer));
    for (const [k, png] of Object.entries(r.shots)) await fs.writeFile(path.join(dir, `${k}.png`), Buffer.from(png.split(',')[1], 'base64'));
    out[`seed${seed}`] = `${r.size} x ${r.size}, ${r.seconds.toFixed(0)} s. ` + r.log.join('; ');
  }
  return out;
}
