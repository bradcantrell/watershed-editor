// Open water evaporates over the width it lies open to the air (model/water.js's depth kernel;
// decision 138). On check 94's trough (one cell wide down a 0.5 % plane, the channel 3 m wide, the
// field set by hand), nothing soaking in, the plants' effects off, a spring run to steady flow:
// 1. a channel cell within its banks evaporates over the channel's share of the cell: E x w / dx;
// 2. over its banks, over the whole cell: E;
// 3. the same trough with no channel in it, over the whole cell: E.
// On the Rivanna overview the whole cell for every stream took a third of the average flow.
export const name = 'a channel\'s water evaporates over its own width, the whole cell only over its banks';

const N = 256, DX = 10, SLOPE = 0.005, WALL_M = 5, WIDTH_M = 3, BED_M = 0.7;   // as check 94
const Q_BELOW = 0.5, Q_ABOVE = 8;   // m^3/s; as check 94
const EVAP_MM_PER_DAY = 50;         // ten times the page's, so the ledger resolves it; chosen
const RUN_S = 3 * 3600;             // s of water to steady flow; as check 94
const MEASURE_S = 1800;             // s measured once steady; as check 94
const TOL = 0.01;                   // relative; as check 94

export async function run(page) {
  const r = await page.evaluate(async (P) => {
    const { N, DX } = P, w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, y0 = N / 2, n = N * N;
    const heights = new Float32Array(n);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = 100 + (N - i) * DX * P.SLOPE + (j === y0 ? 0 : P.WALL_M);
    const keepEv = w.water.u.evaporation.value;
    try {
      await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
      w.setWalls({ west: true, north: true, south: true });
      w.erosion.setEnabled(false); w.ecology.setFeedbacks(false);
      w.water.setInfiltration(0); w.water.setEvaporation(P.EVAP_MM_PER_DAY); w.water.setRain({ on: false });
      const ch = w.channel, mid = y0 * N + N / 2; ch.frozen = true;
      const runAt = async (Q, channel) => {
        const on = new Uint8Array(n), dir = new Uint8Array(n).fill(1), width = new Float32Array(n), bedDepth = new Float32Array(n);
        if (channel) for (let i = 0; i < N; i++) { const k = y0 * N + i; on[k] = 1; width[k] = P.WIDTH_M; bedDepth[k] = P.BED_M; }
        w.water.reset(); ch.setField({ on, dir, width, bedDepth });
        const sp = new Float32Array(n); sp[y0 * N + 1] = Q; w.water.setSpringField(sp);
        const go = async (s) => { for (let t = 0, b = 0; t < s; t += 60, b++) { w.water.step(Math.round(60 / w.water.dt)); if (b % 50 === 49) await q.onSubmittedWorkDone(); } await q.onSubmittedWorkDone(); };
        await go(P.RUN_S); const a = await w.water.readLedger(), t0 = w.water.time; await go(P.MEASURE_S); const b = await w.water.readLedger(), d = await w.water.readDepthExact();
        return { rate: (b[4 * mid + 2] - a[4 * mid + 2]) / (w.water.time - t0), depth: d[mid] };
      };
      return { within: await runAt(P.Q_BELOW, true), over: await runAt(P.Q_ABOVE, true), none: await runAt(P.Q_BELOW, false) };
    } finally {
      if (w.channel) w.channel.frozen = false;
      w.water.u.evaporation.value = keepEv;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { N, DX, SLOPE, WALL_M, WIDTH_M, BED_M, Q_BELOW, Q_ABOVE, EVAP_MM_PER_DAY, RUN_S, MEASURE_S });
  const E = EVAP_MM_PER_DAY * 1e-3 / 86400, full = WIDTH_M * BED_M / DX, out = {};
  if (!(r.within.depth > 0 && r.within.depth < full)) throw new Error(`the channel within its banks holds ${r.within.depth} m over the cell, not between 0 and ${full}`);
  if (!(r.over.depth > full)) throw new Error(`the channel meant to be over its banks holds ${r.over.depth} m over the cell, under ${full}`);
  if (!(r.none.depth > 0)) throw new Error('no water in the trough without a channel');
  for (const [k, want, what] of [['within', E * WIDTH_M / DX, 'within its banks'], ['over', E, 'over its banks'], ['none', E, 'with no channel']]) {
    const got = r[k].rate; if (!(Math.abs(got - want) <= TOL * want)) throw new Error(`${what} the cell evaporates ${got.toExponential(3)} m/s, want ${want.toExponential(3)}`);
    out[what] = `${got.toExponential(3)} m/s over the cell (want ${want.toExponential(3)}), ${(r[k].depth * 1000).toFixed(0)} mm deep over it`;
  }
  return out;
}
