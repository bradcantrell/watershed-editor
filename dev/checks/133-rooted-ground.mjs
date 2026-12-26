// Flowing water loosens rooted ground slowly (Erosion.setDetachment, decision 143). On the generated hills,
// with the shear set by hand OVER_PA over each cell's own critical shear and a carrying capacity far above
// what can be loosened:
// 1. outside the streams' beds one step picks up K_r x OVER_PA x dt / bulk density, with the full forest's
//    K_r under forest and the bare ground's where nothing grows;
// 2. on a stream's bed (no shear beside it) the pick-up is the same as with the setting off, and with it off the forest's ground
//    gives far more than the law allows (so the check shows something);
// 3. the setting is on as the page opens, and what holds the ground follows each change of the plants.
export const name = 'rooted ground loosens slowly, a stream bed as before';

const OVER_PA = 40;            // Pa over the critical shear; chosen
const KT = 1.5e-3;             // m^2/s per Pa^1.5, far over SHEAR_TRANSPORT_COEFF, so carrying capacity never limits; chosen
const TOLERANCE = 1e-3;        // share; single precision through an exponential
const MIN_CELLS = 100;         // cells of each kind, or nothing was tested; chosen
const WATER_M = 0.5;           // m of water on every cell, so the concentration cap does not limit; chosen

export async function run(page) {
  return page.evaluate(async ({ OVER_PA, KT, TOLERANCE, MIN_CELLS, WATER_M }) => {
    const { fail } = await import('/dev/lib/helpers.js'), H = await import('/dev/lib/water-helpers.js');
    const { Fn, If, instanceIndex, int, vec2, select } = await import('three/tsl');
    const w = window.watershed, C = w.constants, out = {};
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const T = w.terrain, W = w.water, e = w.erosion, n = T.cellCount, N = T.size, read = async (b) => new Float32Array(await w.renderer.getArrayBufferAsync(b.value));
    try {
      if (e.u.detach.value !== 1) fail('the setting is off as the page opens');
      const held = async () => { const s = await read(e.stream); let lo = Infinity, hi = -Infinity; for (let k = 0; k < n; k++) { lo = Math.min(lo, s[2 * k + 1]); hi = Math.max(hi, s[2 * k + 1]); } return [lo, hi]; };
      const h0 = await held(); if (!(h0[1] > 0.5)) fail(`a new landscape's plants hold no ground (${h0})`);
      w.ecology.setUniformCover([0, 0, 0, 0, 0]); const h1 = await held(); if (h1[0] !== 0 || h1[1] !== 0) fail(`bare ground is held (${h1})`);
      w.ecology.grow(20); const h2 = await held(); if (!(h2[1] > 0)) fail(`ground where plants grew again is not held (${h2})`);
      out.follows = `held 0-1: a new landscape ${h0.map((v) => v.toFixed(2)).join('-')}, cleared ${h1.join('-')}, after 20 years' growth ${h2.map((v) => v.toFixed(2)).join('-')}`;
      e.reset(); e.setMorphFactor(1); e.setSpeedup(1); e.setCapacityLaw({ law: 1, tauC: C.CRITICAL_SHEAR_PA, kT: KT });
      const f = await w.channel.readField(); f.on.fill(0); for (let k = 0; k < n; k += 7) { f.on[k] = 1; f.width[k] = T.cellSize; } w.channel.setField(f);   // some cells all channel
      const run = async (cover) => {   // one state of the water, the exchange run with the setting on and then off
        w.ecology.setUniformCover(cover); W.setDepth(new Float32Array(n).fill(WATER_M)); W.step(1); e.setDetachment({ on: true });
        const st = e.stream, set = Fn(() => { const i = int(instanceIndex); If(i.lessThan(n), () => { const plants = W.velocity.element(i).z.mul(C.CRITICAL_SHEAR_PA); e.sed2.element(i).assign(0); const s = st.element(i).x.greaterThan(0.5); e.step.element(i).assign(select(s, vec2(C.STREAM_BED_CRITICAL_SHEAR_PA + OVER_PA, 0), vec2(plants, plants).add(OVER_PA))); }); })().compute(n, [C.WORKGROUP_SIZE]);
        const soil = await T.readSoil(); w.renderer.compute(set); w.renderer.compute(e.k.exchangeFelt);
        const z = await read(e.step); e.setDetachment({ on: false }); w.renderer.compute(set); w.renderer.compute(e.k.exchangeFelt);
        return { soil, z, off: await read(e.step), st: await read(st) };
      };
      const forest = [1, 0, 0, 0, 0], bare = [0, 0, 0, 0, 0], R = { forest: await run(forest), bare: await run(bare) };
      const want = (kr) => kr * OVER_PA * W.dt / C.SOIL_BULK_DENSITY_KG_PER_M3;
      const inside = (k) => { const x = k % N, y = (k - x) / N; return x > 0 && y > 0 && x < N - 1 && y < N - 1; };
      for (const [key, kr] of [['forest', C.RILL_ERODIBILITY_ROOTED_S_PER_M], ['bare', C.RILL_ERODIBILITY_BARE_S_PER_M]]) {
        let c = 0, worst = 0; const { z, st, soil } = R[key];
        for (let k = 0; k < n; k++) if (inside(k) && st[2 * k] < 0.5 && soil[k] > 0.05) { c++; worst = Math.max(worst, Math.abs(-z[2 * k] / want(kr) - 1)); }
        if (c < MIN_CELLS) fail(`${key}: only ${c} cells outside the streams`);
        if (!(worst < TOLERANCE)) fail(`${key}: pick-up is off by ${(100 * worst).toFixed(3)} % of K_r x ${OVER_PA} Pa`);
        out[key] = `${c} cells, ${(want(kr) * 1e6).toPrecision(3)} micrometres a step, off by at most ${(100 * worst).toFixed(4)} %`;
      }
      let beds = 0, ground = 0, least = Infinity;
      for (let k = 0; k < n; k++) if (inside(k) && R.forest.soil[k] > 0.05) {
        const a = R.forest.z[2 * k], b = R.forest.off[2 * k];
        if (R.forest.st[2 * k] > 0.5) { if (k % 7 === 0) { beds++; if (a !== b || !(b < 0)) fail(`a stream bed picks up ${-a} m with the setting on, ${-b} off`); } }
        else { ground++; least = Math.min(least, b / a); }
      }
      if (beds < MIN_CELLS) fail(`only ${beds} stream beds`);
      if (!(least > 10)) fail(`with the setting off the forest's ground gives only ${least.toFixed(1)} times as much: the test shows nothing`);
      out.streams = `${beds} beds as with the setting off; ${ground} ground cells give at least ${least.toFixed(0)} times more with it off`;
      return out;
    } finally {
      H.restore(w);
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { OVER_PA, KT, TOLERANCE, MIN_CELLS, WATER_M });
}
