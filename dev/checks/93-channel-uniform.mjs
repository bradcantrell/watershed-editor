// The channel inside the cell carries what Manning's equation says (part 2; water.js's flux kernel;
// decision 113). On made ground, a trough one cell wide down a plane of slope SLOPE (walls WALL_M
// high either side, the east edge open), every trough cell a channel cell of width WIDTH_M with its
// bed BED_M below the ground, running east (the field set by hand and frozen), no soaking in or
// evaporation, the plants' effects off (n 0.035 on the floodplain), a spring of Q at the trough's
// west end. Then the same along the diagonal, the trough's cells (i, i) running south-east, the
// slope SLOPE along the channel's length (sqrt 2 dx a cell), out through the south-east corner.
// Once steady, the depth halfway down against uniform flow:
// 1. below bankfull: Q = (1/n_c) A R^(2/3) S^(1/2), A = w h, R = A / (w + 2 h), to TOL;
// 2. above bankfull: the channel's flow at its depth plus the floodplain's beside it,
//    (1/n) b (1 - w / dx) (h - h_bf)^(5/3) S^(1/2), b the pipe's width (model/pipes.js), to TOL;
// 3. the water balance closes (in = stored + out) to 1e-4 of the water in;
// 4. no channels anywhere: the trough's flow is today's sheet flow (the same run, the field cleared),
//    reported for scale.
export const name = 'the channel inside the cell: uniform flow against Manning, below and above bankfull, along an axis and a diagonal';

const N = 256, DX = 10;          // cells, m (the smallest grid)
const SLOPE = 0.005;             // m/m, down to the east; chosen
const WALL_M = 5;                // m; chosen
const WIDTH_M = 3, BED_M = 0.7;       // m, the channel's width and its bed below the ground; chosen (Lotspeich 2009 gives about these at 15 km^2)
const Q_BELOW = 0.5, Q_ABOVE = 8;    // m^3/s; chosen (bankfull here, 0.7 m below the ground, is about 2.6 m^3/s)
const RUN_S = 4 * 3600;          // s of water to reach steady flow; chosen
const TOL = 0.01;                // relative, on the flow at the depth found; the plan's 1 %

export async function run(page) {
  const one = (diag) => page.evaluate(async ({ N, DX, SLOPE, WALL_M, WIDTH_M, BED_M, Q_BELOW, Q_ABOVE, RUN_S, diag }) => {
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, y0 = N / 2;
    const P = await import('/model/pipes.js');
    const inTrough = (i, j) => (diag ? i === j : j === y0);
    const heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = 100 + (N - i) * DX * SLOPE * (diag ? Math.SQRT2 : 1) + (inTrough(i, j) ? 0 : WALL_M);
    const trough = [...Array(N).keys()].map((i) => (diag ? i * N + i : y0 * N + i));
    const out = {};
    try {
      await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
      w.setWalls(diag ? { west: true, north: true } : { west: true, north: true, south: true });
      w.erosion.setEnabled(false); w.ecology.setFeedbacks(false);
      w.water.setInfiltration(0); w.water.setEvaporation(0); w.water.setRain({ on: false });
      const ch = w.channel; ch.frozen = true;
      const runs = P.PIPES.findIndex((p) => p.ox === 1 && p.oy === (diag ? 1 : 0));
      const set = (channels) => {
        const n = N * N, on = new Uint8Array(n), dir = new Uint8Array(n).fill(runs), width = new Float32Array(n), bedDepth = new Float32Array(n);
        if (channels) for (const k of trough) { on[k] = 1; width[k] = WIDTH_M; bedDepth[k] = BED_M; }
        ch.setField({ on, dir, width, bedDepth });
      };
      const runAt = async (Q, channels) => {
        w.water.reset(); set(channels);
        const sp = new Float32Array(N * N); sp[trough[1]] = Q; w.water.setSpringField(sp);
        const ledger0 = await w.water.readout();
        const steps = Math.round(RUN_S / w.water.dt);
        for (let s = 0; s < steps; s += 2000) { w.water.step(Math.min(2000, steps - s)); await q.onSubmittedWorkDone(); }
        const d = await w.water.readDepthExact(), ro = await w.water.readout();
        const mid = [N / 2 - 8, N / 2, N / 2 + 8].map((i) => d[trough[i]]);
        return { mid, out: ro.discharge.total, stored: ro.stored, rainIn: ro.rainIn, outV: ro.out, t0: ledger0.time };
      };
      out.below = await runAt(Q_BELOW, true);
      out.above = await runAt(Q_ABOVE, true);
      if (!diag) out.plain = await runAt(Q_BELOW, false);
      out.pipeWidth = P.AXIS_WIDTH * DX / (diag ? Math.SQRT2 : 1);
      out.nc = C.CHANNEL_N_S_PER_M_1_3; out.nf = C.MANNING_N_S_PER_M_1_3;
      return out;
    } finally {
      if (w.channel) w.channel.frozen = false;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { N, DX, SLOPE, WALL_M, WIDTH_M, BED_M, Q_BELOW, Q_ABOVE, RUN_S, diag });
  const out = {};
  for (const diag of [false, true]) Object.assign(out, judge(await one(diag), diag ? 'diagonal ' : ''));
  return out;
}

function judge(r, along) {
  const S = Math.sqrt(SLOPE), w = WIDTH_M, hb = BED_M, dFull = w * hb / DX;
  const depthOf = (d) => (d <= dFull ? d * DX / w : hb + (d - dFull));
  const qChannel = (h) => { const A = w * h, R = A / (w + 2 * h); return A * R ** (2 / 3) * S / r.nc; };
  const qPlain = (h) => (h > hb ? r.pipeWidth * (1 - w / DX) * (h - hb) ** (5 / 3) * S / r.nf : 0);
  const out = {};
  for (const [key, Q] of [['below', Q_BELOW], ['above', Q_ABOVE]]) {
    const name = `${along}${key}`;
    const run = r[key], d = run.mid[1], h = depthOf(d), got = qChannel(Math.min(h, Infinity)) + qPlain(h);
    const spread = Math.max(...run.mid) - Math.min(...run.mid);
    if (key === 'below' && !(h < hb)) throw new Error(`${along}below bankfull the channel's depth came out ${h.toFixed(3)} m, over bankfull ${hb.toFixed(3)} m`);
    if (key === 'above' && !(h > hb)) throw new Error(`${along}above bankfull the channel's depth came out ${h.toFixed(3)} m, under bankfull ${hb.toFixed(3)} m`);
    if (Math.abs(got - Q) / Q > TOL) throw new Error(`${name} bankfull: depth ${h.toFixed(4)} m carries ${got.toFixed(4)} m3/s by Manning, the spring gives ${Q} (${((got / Q - 1) * 100).toFixed(2)} %)`);
    if (Math.abs(run.out - Q) / Q > TOL) throw new Error(`${name} bankfull: ${run.out.toFixed(4)} m3/s leaves the east edge, the spring gives ${Q}: not steady`);
    const bal = Math.abs(run.rainIn - run.stored - run.outV) / run.rainIn;
    if (bal > 1e-4) throw new Error(`${name} bankfull: the water balance is off by ${(bal * 100).toFixed(4)} % (in ${run.rainIn.toFixed(1)}, stored ${run.stored.toFixed(1)}, out ${run.outV.toFixed(1)} m3)`);
    out[name] = `Q ${Q} m3/s: channel depth ${h.toFixed(3)} m (cell-mean ${d.toFixed(4)} m, ${(spread * 1000).toFixed(2)} mm across 16 cells), Manning gives ${got.toFixed(4)} m3/s (${((got / Q - 1) * 100).toFixed(2)} %), ${qPlain(h) ? `${(qPlain(h) / got * 100).toFixed(1)} % of it over the floodplain, ` : ''}balance within ${(bal * 100).toExponential(1)} %`;
  }
  if (!r.plain) return out;
  const dp = r.plain.mid[1];
  out.noChannel = `the same ${Q_BELOW} m3/s with no channel: ${(dp * 1000).toFixed(1)} mm over the cell, ${(Q_BELOW / (dp * r.pipeWidth)).toFixed(2)} m/s, against ${(Q_BELOW / (w * depthOf(r.below.mid[1]))).toFixed(2)} m/s in the channel`;
  return out;
}
