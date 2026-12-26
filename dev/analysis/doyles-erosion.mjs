// Erosion calibration runs on the Doyles River scene (part 4 B3). Not a check: run with
//   node dev/harness.mjs erosion --dir=dev/analysis --gpu=nvidia --logon-guard=external
// Optional: WATERSHED_CAP_COEFFS="0.5,0.05" (s/m) and WATERSHED_CREEP_D (m2/yr) in the environment;
// WATERSHED_TAU_C (Pa) switches to the excess-shear capacity, and the coefficients are then K_t.
// WATERSHED_LIVE=1 runs it as the app does: from the scene's opening state, with the channels inside
// the cells, the plants (roughness, soaking in, shear strength, splash) and the ground's water.
// Without it, the bare physics K_t was calibrated on (decision 14): from dry, none of those.
// Each run: the app's default storm (30 mm/h, infiltration 6.8 mm/h), ground speed 2000,
// WATER_H hours of water. Basin-average lowering = -(mean change of the ground over the map) /
// ground years; also over the second half only (after the first adjustment).
// This lowering counts the sediment still in the water at the end of the run, so it is not what left the
// map and cannot be set against a measured basin rate (open item 52).
// The change maps go to out/analysis/ours-lowering-<coeff>[-nocreep].f32 (m, positive = lowered).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'erosion calibration runs on Doyles River';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WATER_H = Number(process.env.WATERSHED_WATER_H ?? 6);   // hours of water; chosen (about 330 ground years at ground speed 2000)
const MORPH = Number(process.env.WATERSHED_MORPH ?? 2000);    // ground speed; chosen, to reach centuries quickly

export async function run(page) {
  const coeffs = (process.env.WATERSHED_CAP_COEFFS ?? '0.5').split(',').map(Number);
  const creepD = process.env.WATERSHED_CREEP_D !== undefined ? Number(process.env.WATERSHED_CREEP_D) : null;
  const tauC = process.env.WATERSHED_TAU_C !== undefined ? Number(process.env.WATERSHED_TAU_C) : null;
  const live = process.env.WATERSHED_LIVE === '1';
  const out = {};
  for (const c of coeffs) {
    const r = await page.evaluate(async (P) => {
      const W = await import('/dev/lib/water-helpers.js');
      const w = window.watershed, water = w.water, e = w.erosion, C = w.constants;
      await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
      const t = w.terrain, N = t.size, spun = w.spun;
      if (!P.live) W.quiet(water);
      else if (!w.channel || w.channel.frozen || !(w.ecology.u.act.value > 0)) throw new Error('live run: the channels or the plants are not acting');
      const go = async (n) => {
        if (!P.live) return W.run(water, n, 1000);
        const B = 240;   // water steps a batch (60 s), as check 124
        for (let s = 0, b = 0; s < n; s += B, b++) { const m = Math.min(B, n - s); water.step(m); w.ecology.afterWater(m * water.dt, 0); w.subsurface.afterWater(m * water.dt); if (b % 16 === 15) await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
        await w.renderer.backend.device.queue.onSubmittedWorkDone();
      };
      e.reset(); e.setMorphFactor(P.MORPH); e.setCapacityCoeff(P.c);
      if (P.creepD !== null) e.setCreepDiffusivity(P.creepD);
      if (P.shear) e.setCapacityLaw({ law: 1, tauC: P.shear.tauC, kT: P.shear.kT });
      e.setEnabled(true);
      water.setRain({ on: true, mmPerH: C.RAIN_DEFAULT_MM_PER_H });
      water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H);
      const steps = Math.round(P.WATER_H * 3600 / water.dt), t0 = performance.now();
      const mean = (z) => { let s = 0; for (const v of z) s += v; return s / z.length; };
      await go(steps / 2);
      e.creep(0, { flushAll: true });
      const zHalf = mean(await t.readChange()), yHalf = e.years;
      await go(steps / 2);
      e.creep(0, { flushAll: true });
      const z = await t.readChange(), years = e.years, zEnd = mean(z);
      const low = new Float32Array(z.length); for (let k = 0; k < z.length; k++) low[k] = -z[k];
      const u = new Uint8Array(low.buffer); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      let maxCut = 0, maxFill = 0; for (const v of z) { maxCut = Math.min(maxCut, v); maxFill = Math.max(maxFill, v); }
      W.restore(w);
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      return { grid: N, spun: !!P.live && !!spun, years, yHalf, rate: -zEnd / years, rateSecondHalf: -(zEnd - zHalf) / (years - yHalf), maxCut, maxFill, low: btoa(s), ms: performance.now() - t0 };
    }, { c, creepD, WATER_H, MORPH, live, shear: tauC === null ? null : { tauC, kT: c } });
    const tag = `${tauC === null ? '' : `shear${tauC}-`}${c}${creepD === 0 ? '-nocreep' : ''}${live ? '-live' : ''}`;
    await fs.mkdir(path.join(ROOT, 'out', 'analysis'), { recursive: true });
    await fs.writeFile(path.join(ROOT, 'out', 'analysis', `ours-lowering-${tag}.f32`), Buffer.from(r.low, 'base64'));
    delete r.low;
    out[tag] = r;
  }
  const file = path.join(ROOT, 'out', 'analysis', 'ours-erosion.json');
  let all = {}; try { all = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* first run */ }
  Object.assign(all, out);
  await fs.writeFile(file, JSON.stringify(all, null, 2));
  return Object.fromEntries(Object.entries(out).map(([k, r]) => [`cap${k}`, `grid ${r.grid}${live ? `, live, ${r.spun ? 'spun-up' : 'relaxed'} start` : ''}, ${r.years.toFixed(0)} yr: ${(r.rate * 1e6).toFixed(1)} m/Myr (second half ${(r.rateSecondHalf * 1e6).toFixed(1)}), cut ${r.maxCut.toFixed(2)} m, fill ${r.maxFill.toFixed(2)} m, gpu ${(r.ms / 1000).toFixed(0)} s`]));
}
