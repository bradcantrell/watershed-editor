// Storms do not wear away what is paved, and a pond's bed resists as a stream's (decision 145). Bands of NLCD
// classes on the generated hills, set as a scene's land cover is, with the shear set by hand and a carrying
// capacity far above what can be loosened. Off the streams, one step picks up:
// 1. on developed land (21-24), grass's K_r x OVER_PA x dt / bulk density over grass's critical shear, times
//    the share that is not paved; on barren ground (31), the bare ground's; on pasture (81), grass's;
// 2. in open water (11), nothing at NEAR under the stream bed's critical shear, and something at NEAR over it.
// 3. Rain splash over a film of water: developed land over pasture as the share not paved, open water none.
// 4. The plant brush clearing developed land and open water makes both ordinary bare ground.
export const name = 'paved ground stays, and open water has a bed';

const OVER_PA = 20, NEAR = 0.05;   // Pa over the critical shear; share under and over it; chosen
const KT = 1.5e-3;                 // m^2/s per Pa^1.5, far over SHEAR_TRANSPORT_COEFF, so carrying capacity never limits; chosen
const WATER_M = 0.5, FILM_M = 0.002;   // m of water for the flow, and for the splash; chosen
const TOLERANCE = 2e-3;            // share; single precision
const MIN_CELLS = 1000;            // cells of each class, or nothing was tested; chosen

export async function run(page) {
  return page.evaluate(async ({ OVER_PA, NEAR, KT, WATER_M, FILM_M, TOLERANCE, MIN_CELLS }) => {
    const { fail } = await import('/dev/lib/helpers.js'), H = await import('/dev/lib/water-helpers.js');
    const { Fn, If, instanceIndex, int, uniform, vec2 } = await import('three/tsl');
    const w = window.watershed, C = w.constants, out = {}, CLASSES = [11, 21, 22, 23, 24, 31, 81], GRASS = 2;
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const T = w.terrain, W = w.water, e = w.erosion, n = T.cellCount, N = T.size, read = async (b) => new Float32Array(await w.renderer.getArrayBufferAsync(b.value));
    try {
      H.quiet(W); w.ecology.setFeedbacks(true);
      const codes = new Uint8Array(n), band = (k) => Math.floor((k % N) * CLASSES.length / N); for (let k = 0; k < n; k++) codes[k] = CLASSES[band(k)];
      await w.ecology.startFromLandcover(codes); w.ecology.setLanduseFromLandcover(codes);
      const f = await w.channel.readField(); f.on.fill(0); w.channel.setField(f);
      e.reset(); e.setMorphFactor(1); e.setSpeedup(1); e.setCapacityLaw({ law: 1, tauC: C.CRITICAL_SHEAR_PA, kT: KT });
      W.setDepth(new Float32Array(n).fill(WATER_M)); W.step(1);
      const pa = uniform(0), set = Fn(() => { const i = int(instanceIndex); If(i.lessThan(n), () => { e.sed2.element(i).assign(0); e.step.element(i).assign(vec2(0, pa)); }); })().compute(n, [C.WORKGROUP_SIZE]);
      const pick = async (v) => { pa.value = v; w.renderer.compute(set); w.renderer.compute(e.k.exchangeFelt); return read(e.step); };
      const st = await read(e.stream), soil = await T.readSoil(), cells = CLASSES.map(() => []);
      for (let k = 0; k < n; k++) { const x = k % N, y = (k - x) / N; if (x > 0 && y > 0 && x < N - 1 && y < N - 1 && st[2 * k] < 0.5 && soil[k] > 0.05) cells[band(k)].push(k); }
      const range = (z, c, o = 0, s = 2) => { let lo = Infinity, hi = -Infinity; for (const k of cells[c]) { const v = z[s * k + o]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; };
      const held = C.SPLASH_GC[GRASS] / Math.max(...C.SPLASH_GC), kr = (h) => Math.exp((1 - h) * Math.log(C.RILL_ERODIBILITY_BARE_S_PER_M) + h * Math.log(C.RILL_ERODIBILITY_ROOTED_S_PER_M));
      const step = (h, over) => kr(h) * over * W.dt / C.SOIL_BULK_DENSITY_KG_PER_M3, grassPa = C.ECO_TAUC_PA[GRASS] + OVER_PA, z = await pick(grassPa);
      const want = { 21: step(held, OVER_PA), 81: step(held, OVER_PA), 31: step(0, grassPa - C.ECO_TAUC_PA[5]) };
      for (const c of [21, 22, 23, 24]) want[c] = step(held, OVER_PA) * (1 - C.PAVED_SHARE[c]);
      CLASSES.forEach((c, b) => {
        if (cells[b].length < MIN_CELLS) fail(`class ${c}: only ${cells[b].length} cells`);
        if (c === 11) return;
        const [lo, hi] = range(z, b).map((v) => -v);
        if (!(Math.abs(lo / want[c] - 1) < TOLERANCE && Math.abs(hi / want[c] - 1) < TOLERANCE)) fail(`class ${c}: ${hi} to ${lo} m a step, expected ${want[c]}`);
        out[`class ${c}`] = `${cells[b].length} cells, ${(want[c] * 1e9).toPrecision(3)} nm a step`;
      });
      const bed = C.STREAM_BED_CRITICAL_SHEAR_PA, under = range(await pick(bed * (1 - NEAR)), 0), over = range(await pick(bed * (1 + NEAR)), 0);
      if (under[0] !== 0 || under[1] !== 0) fail(`open water gives ${-under[0]} m under the bed's critical shear`);
      if (!(over[1] < 0)) fail('some open water gives nothing over the bed\'s critical shear');
      out.water = `nothing at ${(bed * (1 - NEAR)).toFixed(0)} Pa, all of it at ${(bed * (1 + NEAR)).toFixed(0)}`;
      // Splash.
      e.reset(); W.setDepth(new Float32Array(n).fill(FILM_M)); W.setRain({ on: true, mmPerH: C.RAIN_DEFAULT_MM_PER_H }); e.u.splashSeconds.value = 60; w.renderer.compute(e.k.splash);
      const s = await e.readSuspended(), sp = CLASSES.map((c, b) => range(s, b, 0, 1)), grass = sp[CLASSES.indexOf(81)][0];
      if (!(grass > 0)) fail('no splash on pasture: the test shows nothing');
      for (const c of [21, 22, 23, 24]) for (const v of sp[CLASSES.indexOf(c)]) if (!(Math.abs(v / grass / (1 - C.PAVED_SHARE[c]) - 1) < TOLERANCE)) fail(`class ${c} splashes ${v} m, pasture ${grass}`);
      if (sp[0][1] !== 0) fail(`open water splashes ${sp[0][1]} m`);
      if (!(sp[CLASSES.indexOf(31)][0] > 10 * grass)) fail('barren ground splashes no more than pasture');
      out.splash = `developed land over pasture ${[21, 22, 23, 24].map((c) => (sp[CLASSES.indexOf(c)][0] / grass).toFixed(2)).join(', ')}; open water none`;
      // The brush.
      const L = T.extent, r0 = T.brush.radius, s0 = T.brush.strength, at = [CLASSES.indexOf(24), 0].map((b) => cells[b][cells[b].length >> 1]);
      try {
        T.brush.radius = 5 * T.cellSize; T.brush.strength = 1;
        for (const k of at) { T.pick.value.array.set([(k % N + 0.5) * T.cellSize, 0, (Math.floor(k / N) + 0.5) * T.cellSize, 1]); T.pick.value.needsUpdate = true; for (let q = 0; q < 200; q++) w.ecology.applyBrush('clear', 0, 0.1); }
        const y = await read(e.stream); for (const k of at) if (!(y[2 * k + 1] < 0.01)) fail(`cleared ground still counts as ${y[2 * k + 1]} at cell ${k}`);
        out.brush = 'cleared, both are bare ground';
      } finally { T.brush.radius = r0; T.brush.strength = s0; }
      return out;
    } finally { H.restore(w); await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED }); }
  }, { OVER_PA, NEAR, KT, WATER_M, FILM_M, TOLERANCE, MIN_CELLS });
}
