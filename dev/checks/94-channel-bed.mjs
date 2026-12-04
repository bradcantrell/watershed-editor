// The channel's water soaks in through its bed (part 3; model/channel.js soak; decision 114).
// On check 93's trough (one cell wide down a 0.5 % plane, the channel 3 m wide and 1 m deep at
// bankfull, the field set by hand), the water's soaking in at its default rate, the plants' effects
// off (the ground's own rate is the default's), a spring of Q_BELOW, run to steady flow:
// 1. over a deep water table (the deficit 1 m), a channel cell below bankfull soaks in at the bed's
//    conductivity over the channel's share of the cell, CHANNEL_BED_K x w / dx, to TOL;
// 2. a gaining reach (the ground saturated to the surface, the deficit 0) soaks in nothing at all;
// 3. over bankfull (Q_ABOVE), the floodplain beside the channel soaks in too, at the ground's rate
//    over 1 - w / dx;
// 4. a cell beside the trough with no channel keeps the ground's own rate (the multiplier -1).
export const name = 'the channel\'s bed: soaking in over its width, nothing in a gaining reach';

const N = 256, DX = 10, SLOPE = 0.005, WALL_M = 5, WIDTH_M = 3, BANKFULL_M = 1;   // as check 93
const Q_BELOW = 0.5, Q_ABOVE = 8;   // m^3/s; chosen
const RUN_S = 3 * 3600;             // s of water to steady flow; chosen
const MEASURE_S = 1800;             // s over which the soaking in is measured once steady; chosen
const TOL = 0.01;                   // relative; chosen

export async function run(page) {
  const r = await page.evaluate(async ({ N, DX, SLOPE, WALL_M, WIDTH_M, BANKFULL_M, Q_BELOW, Q_ABOVE, RUN_S, MEASURE_S }) => {
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, y0 = N / 2;
    const heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = 100 + (N - i) * DX * SLOPE + (j === y0 ? 0 : WALL_M);
    try {
      await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
      w.setWalls({ west: true, north: true, south: true });
      w.erosion.setEnabled(false); w.ecology.setFeedbacks(false);
      w.water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H); w.water.setEvaporation(0); w.water.setRain({ on: false });
      const ch = w.channel; ch.frozen = true;
      const n = N * N, on = new Uint8Array(n), dir = new Uint8Array(n).fill(1), width = new Float32Array(n), bankfullDepth = new Float32Array(n);
      for (let i = 0; i < N; i++) { const k = y0 * N + i; on[k] = 1; width[k] = WIDTH_M; bankfullDepth[k] = BANKFULL_M; }
      const mid = y0 * N + N / 2;
      const runAt = async (Q, deficit) => {
        w.water.reset(); w.subsurface.reset(deficit);
        ch.setField({ on, dir, width, bankfullDepth });
        const sp = new Float32Array(n); sp[y0 * N + 1] = Q; w.water.setSpringField(sp);
        const per = Math.round(C.SUB_STEP_S / w.water.dt);
        const go = async (s) => { for (let t = 0; t < s; t += C.SUB_STEP_S) { w.water.step(per); ch.afterLayerStep(C.SUB_STEP_S); if ((t / C.SUB_STEP_S) % 50 === 49) await q.onSubmittedWorkDone(); } await q.onSubmittedWorkDone(); };
        await go(RUN_S);
        const L0 = await w.water.readLedger(); await go(MEASURE_S); const L1 = await w.water.readLedger();
        const src = new Float32Array(await w.renderer.getArrayBufferAsync(w.water.sources.value)), d = await w.water.readDepthExact();
        const rate = (k) => (L1[4 * k + 1] - L0[4 * k + 1]) / MEASURE_S;   // m/s over the cell
        return { rate: rate(mid), mult: src[4 * mid + 3], depth: d[mid], beside: src[4 * (mid + N) + 3] };
      };
      const out = {};
      out.deep = await runAt(Q_BELOW, 1);
      out.gaining = await runAt(Q_BELOW, 0);
      out.over = await runAt(Q_ABOVE, 1);
      return out;
    } finally {
      if (w.channel) w.channel.frozen = false;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { N, DX, SLOPE, WALL_M, WIDTH_M, BANKFULL_M, Q_BELOW, Q_ABOVE, RUN_S, MEASURE_S });
  const { CHANNEL_BED_K_M_PER_S: K, INFILTRATION_DEFAULT_MM_PER_H: I0 } = await page.evaluate(() => window.watershed.constants);
  const share = WIDTH_M / DX, ground = I0 * 1e-3 / 3600, out = {};
  const want = K * share;
  if (Math.abs(r.deep.rate - want) / want > TOL) throw new Error(`over a deep water table the channel cell soaks in ${r.deep.rate.toExponential(3)} m/s over the cell, want K w / dx = ${want.toExponential(3)}`);
  out.deep = `${r.deep.rate.toExponential(3)} m/s over the cell (K w / dx = ${want.toExponential(3)}), against the ground's ${ground.toExponential(3)} m/s: the bed takes ${(r.deep.rate / ground * 100).toFixed(2)} % of what the ground would`;
  if (r.gaining.rate !== 0) throw new Error(`in a gaining reach the channel cell soaks in ${r.gaining.rate.toExponential(3)} m/s, not 0`);
  out.gaining = 'nothing soaks in where the ground is saturated to the bed (0 exactly)';
  const wantOver = K * share + ground * (1 - share);
  if (Math.abs(r.over.rate - wantOver) / wantOver > TOL) throw new Error(`over bankfull the channel cell soaks in ${r.over.rate.toExponential(3)} m/s, want ${wantOver.toExponential(3)} (the bed, and the floodplain over 1 - w / dx)`);
  out.over = `${r.over.rate.toExponential(3)} m/s over bankfull (the bed plus the floodplain beside it: ${wantOver.toExponential(3)})`;
  if (r.deep.beside !== -1) throw new Error(`a cell with no channel has the soaking multiplier ${r.deep.beside}, not -1`);
  return out;
}
