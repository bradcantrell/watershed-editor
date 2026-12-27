// A stream's bed has its own critical shear, the same at every cell size (decision 142). On Doyles River
// at 512 and 1024 cells, with its plants, the exchange with the bed is run on a shear set by hand:
// 1. on a stream (drainage area from CHANNEL_HEAD_AREA_M2), at 5 % under STREAM_BED_CRITICAL_SHEAR_PA
//    no cell picks soil up, at 5 % over every one does, whatever grows in the cell;
// 2. in channel cells above the streams' heads (the threads of a storm's water, set here by hand) the
//    plants' value still holds, the same two ways (developed land and open water are check 135's);
// 3. the test shows what it is there for: at 512 and 1024 the plants' own value on the streams differs.
export const name = "a stream bed's critical shear is its own, at every cell size";

const NEAR = 0.05;           // share under and over the critical shear; chosen
const MIN_CELLS = 1000;      // cells of each kind, or nothing was tested; chosen
const WATER_M = 0.05;        // m of water put on every cell, so each stream is tested and not only those deep at base flow; chosen, over EROSION_MIN_DEPTH_M

const THREAD_M = 0.13;       // m, a storm thread's width on Doyles River's slopes in a 187 mm storm; measured

export async function run(page) {
  return page.evaluate(async ({ NEAR, MIN_CELLS, WATER_M, THREAD_M }) => {
    const { fail } = await import('/dev/lib/helpers.js'), H = await import('/dev/lib/water-helpers.js');
    const { Fn, If, instanceIndex, int, uniform, vec2, select } = await import('three/tsl');
    const w = window.watershed, C = w.constants, keep = w.state.gridCap, out = {}, mean = {};
    try {
      for (const size of [512, 1024]) {
        w.state.gridCap = size;
        await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
        const T = w.terrain, W = w.water, e = w.erosion, n = T.cellCount, N = T.size;
        if (N !== size) fail(`asked for ${size} cells, got ${N}`);
        e.reset(); e.setMorphFactor(1); e.setSpeedup(1); e.setCapacityLaw({ law: 1, tauC: C.CRITICAL_SHEAR_PA, kT: C.SHEAR_TRANSPORT_COEFF });
        // every cell a channel cell, as a storm makes most of a hillslope's, and wet
        const f0 = await w.channel.readField();
        for (let k = 0; k < n; k++) if (!f0.on[k]) { f0.on[k] = 1; f0.width[k] = THREAD_M; }
        w.channel.setField(f0); W.setDepth(new Float32Array(n).fill(WATER_M)); W.step(2);   // the plants' values into the velocity buffer
        const f = uniform(1), stream = new Float32Array(await w.renderer.getArrayBufferAsync(e.stream.value));
        const set = Fn(() => { const i = int(instanceIndex); If(i.lessThan(n), () => { e.sed2.element(i).assign(0); e.step.element(i).assign(vec2(select(e.stream.element(i).x.greaterThan(0.5), C.STREAM_BED_CRITICAL_SHEAR_PA, W.velocity.element(i).z.mul(C.CRITICAL_SHEAR_PA)).mul(f), 0)); }); })().compute(n, [C.WORKGROUP_SIZE]);
        const [field, d, soil, v] = [await w.channel.readField(), await W.readDepth(), await T.readSoil(), await W.readVelocityRaw()];
        const kinds = { stream: [], above: [] };
        for (let k = 0; k < n; k++) {
          const x = k % N, y = (k - x) / N;
          if (!field.on[k] || !(d[k] > C.EROSION_MIN_DEPTH_M) || !(soil[k] > 0.01) || x === 0 || y === 0 || x === N - 1 || y === N - 1) continue;
          if (stream[2 * k] < 0.5 && stream[2 * k + 1] > 1.5) continue;   // developed land and open water have their own (check 135)
          kinds[stream[2 * k] > 0.5 ? 'stream' : 'above'].push(k);
        }
        const picked = {};
        for (const [key, s] of [['under', 1 - NEAR], ['over', 1 + NEAR]]) {
          f.value = s; w.renderer.compute(set); w.renderer.compute(e.k.exchangeFelt);
          const z = new Float32Array(await w.renderer.getArrayBufferAsync(e.step.value));
          for (const kind of ['stream', 'above']) (picked[kind] ??= {})[key] = kinds[kind].filter((k) => z[2 * k] < 0).length;
        }
        mean[size] = kinds.stream.reduce((a, k) => a + v[4 * k + 2] * C.CRITICAL_SHEAR_PA, 0) / kinds.stream.length;
        for (const kind of ['stream', 'above']) {
          const c = kinds[kind].length, p = picked[kind];
          out[`${size}, ${kind === 'stream' ? 'streams' : 'channel cells above the heads'}`] = `${c} cells: ${p.under} pick up at ${1 - NEAR} of the critical shear, ${p.over} at ${1 + NEAR}`;
          if (c < MIN_CELLS) fail(`${size}: only ${c} cells of ${kind}`);
          if (p.under) fail(`${size}, ${kind}: ${p.under} of ${c} cells pick soil up under the critical shear`);
          if (p.over !== c) fail(`${size}, ${kind}: only ${p.over} of ${c} cells pick soil up over it`);
        }
      }
      out.plants = `the plants' value on the streams' cells: ${mean[512].toFixed(1)} Pa at 512, ${mean[1024].toFixed(1)} at 1024; the bed's ${C.STREAM_BED_CRITICAL_SHEAR_PA.toFixed(1)}`;
      if (!(Math.abs(mean[512] - mean[1024]) > 2)) fail(`the plants' value is the same at both sizes (${mean[512]}, ${mean[1024]} Pa): the test shows nothing`);
      return out;
    } catch (err) { throw new Error(`${err.message}\n        so far: ${JSON.stringify(out)}`); } finally {
      H.restore(w); w.state.gridCap = keep;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { NEAR, MIN_CELLS, WATER_M, THREAD_M });
}
