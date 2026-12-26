// The shear the storm erosion works with (model/water.js, makeFlux with SH; decision 141): the friction
// the flow itself felt, rho g n^2 v^2 / R^(1/3). Four things:
// 1. Sheet flow on a plane under steady rain, down the grid, down its diagonal and between: the shear
//    is rho g h S, the weight of the water along the slope, to EVEN_TOL.
// 2. Steady flow in the channel inside the cell (check 97's ground), below and above bankfull: the shear on the
//    channel's bed is rho g R S, R = A / (w + 2 h) (a channel's friction acts on its banks too, so the
//    mean shear is less than rho g h S), and above bankfull the ground beside it rho g h S with
//    the depth over the banks, to EVEN_TOL.
// 3. A deep still pool under a rain-wet valley wall loses nothing. The law before (law 2) must cut it:
//    it read the wall's film as water standing higher, so the test shows the fault it is there for.
// 4. The flows are the same, bit for bit, whether or not the kernel writes the shear.
export const name = 'the shear on the bed is the friction of the moving water';

const EVEN_TOL = 0.03;          // relative; chosen before the first run
const N = 256, DX = 10;         // cells, m
const PLANE = { SLOPE: 0.05, RAIN_MM_PER_H: 50, RUN_S: 4 * 3600, ANGLES_DEG: [0, 22.5, 45] };   // chosen
const CHANNEL = { SLOPE: 0.005, WALL_M: 5, WIDTH_M: 3, BED_M: 0.7, Q_BELOW: 0.5, Q_ABOVE: 8, RUN_S: 4 * 3600 };   // as check 97
const POOL = { DEPTH_M: 5, FLOOR_CELLS: 40, STEP_M: 6, WALL_SLOPE: 0.3, RAIN_MM_PER_H: 30, RUN_S: 2 * 3600, DEEP_M: 1, MORPH: 2000, CUT_M: 0.01 };   // chosen; STEP_M: the bank beside the floor, under the soil's repose over a cell and standing above the water; CUT_M: the least the old law must cut

export async function run(page) {
  return page.evaluate(async ({ EVEN_TOL, N, DX, PLANE, CHANNEL, POOL }) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const H = await import('/dev/lib/water-helpers.js'), { PIPES } = await import('/model/pipes.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, n = N * N, rhoG = C.WATER_DENSITY_KG_PER_M3 * C.GRAVITY_M_PER_S2;
    const out = {}, off = (a, b) => Math.abs(a / b - 1), pct = (v) => `${(100 * v).toFixed(2)} %`;
    const ground = async (f) => {
      const heights = new Float32Array(n);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = f(i, j);
      await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
      H.quiet(w.water);
    };
    try {
      // 1. Sheet flow.
      for (const deg of PLANE.ANGLES_DEG) {
        const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
        await ground((i, j) => 500 - PLANE.SLOPE * DX * (i * c + j * s));
        const W = w.water, E = w.erosion;
        W.setRain({ on: true, mmPerH: PLANE.RAIN_MM_PER_H });
        await H.run(W, Math.round(PLANE.RUN_S / W.dt), 2000);
        const [d, tau] = [await W.readDepth(), await E.readShear()];
        let worst = 0, mid = null;
        for (let j = N / 2 - 20; j < N / 2 + 20; j++) for (let i = N / 2 - 20; i < N / 2 + 20; i++) {
          const k = j * N + i, want = rhoG * d[k] * PLANE.SLOPE, o = off(tau[2 * k + 1], want);
          if (tau[2 * k] !== 0) fail(`plane at ${deg} degrees: shear on a channel's bed where there is no channel`);
          if (!(o <= worst)) worst = o; mid = { d: d[k], want, got: tau[2 * k + 1] };
        }
        if (!(mid.d > 5 * C.EROSION_MIN_DEPTH_M)) fail(`plane at ${deg} degrees: only ${mid.d} m of water, nothing measured`);
        out[`sheet ${deg} degrees`] = `${(mid.d * 1000).toFixed(1)} mm deep: ${mid.got.toFixed(3)} Pa, rho g h S ${mid.want.toFixed(3)}, worst of 1,600 cells ${pct(worst)}`;
        if (!(worst <= EVEN_TOL)) fail(`sheet flow at ${deg} degrees: the shear is ${pct(worst)} off rho g h S (${JSON.stringify(mid)})`);
      }
      // 2. The channel inside the cell.
      const y0 = N / 2, G = CHANNEL;
      await ground((i, j) => 100 + (N - i) * DX * G.SLOPE + (j === y0 ? 0 : G.WALL_M));
      w.setWalls({ west: true, north: true, south: true });
      const trough = [...Array(N).keys()].map((i) => y0 * N + i), east = PIPES.findIndex((p) => p.ox === 1 && p.oy === 0);
      const on = new Uint8Array(n), dir = new Uint8Array(n).fill(east), width = new Float32Array(n), bedDepth = new Float32Array(n);
      for (const k of trough) { on[k] = 1; width[k] = G.WIDTH_M; bedDepth[k] = G.BED_M; }
      for (const [key, Q] of [['below bankfull', G.Q_BELOW], ['above bankfull', G.Q_ABOVE]]) {
        const W = w.water, E = w.erosion;
        W.reset(); w.channel.setField({ on, dir, width, bedDepth });
        const sp = new Float32Array(n); sp[trough[1]] = Q; W.setSpringField(sp);
        await H.run(W, Math.round(G.RUN_S / W.dt), 2000);
        const [d, tau] = [await W.readDepth(), await E.readShear()], full = G.WIDTH_M * G.BED_M / DX, res = [];
        for (const i of [N / 2 - 8, N / 2, N / 2 + 8]) {
          const k = trough[i], hc = d[k] <= full ? d[k] * DX / G.WIDTH_M : G.BED_M + d[k] - full, ob = Math.max(d[k] - full, 0), R = G.WIDTH_M * hc / (G.WIDTH_M + 2 * hc);
          res.push({ hc, ob, R, tc: tau[2 * k], tf: tau[2 * k + 1], oc: off(tau[2 * k], rhoG * R * G.SLOPE), of: ob > C.EROSION_MIN_DEPTH_M ? off(tau[2 * k + 1], rhoG * ob * G.SLOPE) : 0 });
        }
        if (key.startsWith('above') && !(res[1].ob > 0.05)) fail(`${key}: only ${res[1].ob} m over the banks`);
        const m = res[1], wc = Math.max(...res.map((r) => r.oc)), wf = Math.max(...res.map((r) => r.of));
        out[`channel ${key}`] = `${m.hc.toFixed(3)} m deep, R ${m.R.toFixed(3)}: ${m.tc.toFixed(2)} Pa, rho g R S ${(rhoG * m.R * G.SLOPE).toFixed(2)} (rho g h S ${(rhoG * m.hc * G.SLOPE).toFixed(2)}), worst ${pct(wc)}${m.ob ? `; beside it ${m.ob.toFixed(3)} m: ${m.tf.toFixed(2)} Pa, rho g h S ${(rhoG * m.ob * G.SLOPE).toFixed(2)}, worst ${pct(wf)}` : ''}`;
        if (!(wc <= EVEN_TOL && wf <= EVEN_TOL)) fail(`channel ${key}: the shear is ${pct(wc)} off rho g R S, beside the channel ${pct(wf)} off rho g h S (${JSON.stringify(res)})`);
      }
      // 3. The still pool under a wet wall.
      const half = POOL.FLOOR_CELLS / 2, wall = (i) => { const past = Math.abs(i - (N - 1) / 2) - half; return past > 0 ? POOL.STEP_M + past * DX * POOL.WALL_SLOPE : 0; };
      const cut = {};
      for (const law of [1, 2]) {
        await ground((i) => 100 + wall(i));
        w.setWalls({ west: true, east: true, north: true, south: true });
        const W = w.water, E = w.erosion, d0 = new Float32Array(n), deep = [];
        for (let k = 0; k < n; k++) { const h = POOL.DEPTH_M - wall(k % N); if (h > 0) d0[k] = h; if (h > POOL.DEEP_M) deep.push(k); }
        W.setDepth(d0);
        E.reset(); E.setMorphFactor(POOL.MORPH); E.setCreepDiffusivity(0); E.setCapacityLaw({ law, tauC: C.CRITICAL_SHEAR_PA, kT: C.SHEAR_TRANSPORT_COEFF }); E.setEnabled(true);
        W.setRain({ on: true, mmPerH: POOL.RAIN_MM_PER_H });
        await H.run(W, Math.round(POOL.RUN_S / W.dt), 1000);
        const [z, d] = [await w.terrain.readChange(), await W.readDepth()];
        let film = 0; for (let k = 0; k < n; k++) if (d0[k] === 0 && d[k] > C.EROSION_MIN_DEPTH_M) film++;
        if (film < 1000) fail(`the wall over the pool is not wet (${film} cells)`);
        let lost = 0, worst = 0; for (const k of deep) { if (z[k] < 0) lost++; worst = Math.min(worst, z[k]); }
        cut[law] = { lost, worst, cells: deep.length, film };
      }
      out['still pool'] = `${cut[1].cells} cells over ${POOL.DEEP_M} m deep under ${cut[1].film} wet wall cells: ${cut[1].lost} lose ground; by the law before, ${cut[2].lost}, up to ${(-cut[2].worst).toFixed(3)} m`;
      if (cut[1].lost) fail(`the still pool lost ground in ${cut[1].lost} cells, up to ${-cut[1].worst} m`);
      if (!(-cut[2].worst > POOL.CUT_M)) fail(`the law before did not cut the pool (${-cut[2].worst} m): the test does not show the fault`);
      // 4. The flows with and without the shear.
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      const W = w.water, E = w.erosion, bits = async (node) => new Uint32Array(await w.renderer.getArrayBufferAsync(node.value));
      let moving = 0, differ = 0;
      W.setRain({ on: true, mmPerH: 60 }); E.setEnabled(false);
      for (const steps of [301, 300]) {   // odd and even: either buffer
        W.step(steps); await q.onSubmittedWorkDone();
        const to = W.cur ? W.flux : W.flux2, [plain, felt] = W.cur ? [W.k.fluxBA, E.shearFlux.A] : [W.k.fluxAB, E.shearFlux.B];
        w.renderer.compute(plain); const a = await bits(to);
        w.renderer.compute(felt); const b = await bits(to);
        for (let k = 0; k < a.length; k++) { if (a[k] !== 0) moving++; if (a[k] !== b[k]) differ++; }
      }
      out.flows = `${moving} flows compared, ${differ} differ`;
      if (moving < 1e5) fail(`only ${moving} flows: nothing compared`);
      if (differ) fail(`${differ} flows differ when the shear is written`);
      return out;
    } catch (e) { throw new Error(`${e.message}\n        so far: ${JSON.stringify(out)}`); } finally {
      H.restore(w); if (w.channel) w.channel.frozen = false;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { EVEN_TOL, N, DX, PLANE, CHANNEL, POOL });
}
