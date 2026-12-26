// Erosion on the channel inside the cell (part 4 of docs/PLAN-SUBGRID-CHANNEL.md; model/erosion.js,
// chanDepth and the exchange; Brad's answer 6: the shear from the channel's depth, the bed change
// spread over the cell). On check 93's made ground (a trough one cell wide down a plane of slope
// SLOPE, every trough cell a channel cell WIDTH_M wide with its bed BED_M below the ground, the field
// set by hand and frozen, a spring of Q at the west end), the water run to steady flow with erosion
// off, then one water step with erosion on (the excess-shear law on the surface's slope, its critical shear lowered to
// TAU_C_PA so the film beside it would erode too). Halfway down, the bed's change in that step is
// what the exchange's formula gives from the depths, speeds and slopes read back, worked out here:
//   tau = rho g h S on the water surface's slope; q_s = K_t (tau - tau_c)^1.5;
//   capacity = (share q_s(h_c) + (1 - share) q_s(overbank)) / speed, share = w / dx;
//   the change = -M x the pick-up, (capacity - 0) x EROSION_RATE_PER_S x dt (no sediment yet),
// to TOL, below bankfull (h_c = d dx / w, no overbank) and above (h_c = hb + overbank).
// Reported for scale: what the same water would pick up as a film over the whole cell (h = d, the
// erosion before part 4), and the change at a dry wall cell beside the trough (none).
// This is the shear law before decision 141 (law 2, on the surface's slope, kept in dev for comparisons);
// the law the page runs is check 131's.
export const name = 'the shear law before decision 141 (law 2): the channel inside the cell, from its depth, spread over the cell';

const N = 256, DX = 10;            // cells, m (check 93's ground)
const SLOPE = 0.005;               // m/m; chosen
const WALL_M = 5;                  // m; under the soil's angle of repose over a cell (no slumping); chosen
const WIDTH_M = 3, BED_M = 0.7;    // m; as check 93
const Q_BELOW = 0.5, Q_ABOVE = 8;  // m^3/s; as check 93
const RUN_S = 4 * 3600;            // s of water to steady flow; as check 93
const TAU_C_PA = 2;                // Pa; chosen low, so the film would erode too and the two compare
const TOL = 2e-3;                  // relative; chosen (float32 on the GPU, double here)

export async function run(page) {
  const r = await page.evaluate(async ({ N, DX, SLOPE, WALL_M, WIDTH_M, BED_M, Q_BELOW, Q_ABOVE, RUN_S, TAU_C_PA }) => {
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, y0 = N / 2;
    const P = await import('/model/pipes.js');
    const heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = 100 + (N - i) * DX * SLOPE + (j === y0 ? 0 : WALL_M);
    const trough = [...Array(N).keys()].map((i) => y0 * N + i);
    const out = {};
    let E = w.erosion;
    const law0 = { law: E.u.law.value, tauC: E.u.tauC.value, kT: E.u.kT.value }, M0 = E.morphFactor;
    try {
      await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
      E = w.erosion;   // a new grid builds a new erosion model
      w.setWalls({ west: true, north: true, south: true });
      E.setEnabled(false); w.ecology.setFeedbacks(false);
      w.water.setInfiltration(0); w.water.setEvaporation(0); w.water.setRain({ on: false });
      const ch = w.channel; ch.frozen = true;
      const runs = P.PIPES.findIndex((p) => p.ox === 1 && p.oy === 0);
      const n = N * N, on = new Uint8Array(n), dir = new Uint8Array(n).fill(runs), width = new Float32Array(n), bedDepth = new Float32Array(n);
      for (const k of trough) { on[k] = 1; width[k] = WIDTH_M; bedDepth[k] = BED_M; }
      const read = async (node) => new Float32Array(await w.renderer.getArrayBufferAsync(node.value));
      for (const [key, Q] of [['below', Q_BELOW], ['above', Q_ABOVE]]) {
        E.setEnabled(false); E.reset(); w.water.reset(); ch.setField({ on, dir, width, bedDepth });
        const sp = new Float32Array(n); sp[trough[1]] = Q; w.water.setSpringField(sp);
        const steps = Math.round(RUN_S / w.water.dt);
        for (let s = 0; s < steps; s += 2000) { w.water.step(Math.min(2000, steps - s)); await q.onSubmittedWorkDone(); }
        E.setCapacityLaw({ law: 2, tauC: TAU_C_PA }); E.setMorphFactor(1); E.setEnabled(true);
        const g0 = await w.terrain.readGround(), z0 = await read(w.terrain.change), soil = await read(w.terrain.soil);
        w.water.step(1); await q.onSubmittedWorkDone();
        const z1 = await read(w.terrain.change), d = await w.water.readDepth(), V = await w.water.readVelocityRaw();
        const ks = [N / 2 - 8, N / 2, N / 2 + 8].map((i) => trough[i]);
        out[key] = { cells: ks.map((k) => ({ k, d: [d[k - 1], d[k], d[k + 1], d[k - N], d[k + N]], g: [g0[k - 1], g0[k], g0[k + 1], g0[k - N], g0[k + N]], v: [V[4 * k], V[4 * k + 1], V[4 * k + 2]], soil: soil[k], dz: z1[k] - z0[k] })),
          wall: z1[trough[N / 2] + N] - z0[trough[N / 2] + N] };
        E.setEnabled(false);
      }
      out.k = { kT: E.u.kT.value, speedup: E.u.speedup.value, M: E.morphFactor, dt: w.water.dt, rate: C.EROSION_RATE_PER_S, minDepth: C.EROSION_MIN_DEPTH_M, maxConc: C.CAPACITY_MAX_CONCENTRATION, minSpeed: C.SHEAR_CAPACITY_MIN_SPEED_M_PER_S, rhoG: C.WATER_DENSITY_KG_PER_M3 * C.GRAVITY_M_PER_S2 };
      return out;
    } finally {
      E.setEnabled(false);
      if (w.channel) w.channel.frozen = false;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      w.erosion.setCapacityLaw(law0); w.erosion.setMorphFactor(M0);
    }
  }, { N, DX, SLOPE, WALL_M, WIDTH_M, BED_M, Q_BELOW, Q_ABOVE, RUN_S, TAU_C_PA });

  const K = r.k, out = {};
  // The exchange's pick-up from a depth h over a share of the cell, worked out here (double).
  const qs = (h, S, tauC) => { const ex = Math.max(K.rhoG * h * S - tauC, 0); return K.kT * ex ** 1.5; };
  for (const key of ['below', 'above']) {
    const res = r[key], lines = [];
    for (const c of res.cells) {
      const [dW, d, dE, dN, dS] = c.d, [gW, g, gE, gN, gS] = c.g, own = g + d, ok = 1e-3;
      const eta = (gk, dk) => (dk > K.minDepth ? gk + dk : own);
      const sx = (eta(gE, dE) - eta(gW, dW)) / (2 * DX), sz = (eta(gS, dS) - eta(gN, dN)) / (2 * DX), S = Math.hypot(sx, sz);
      const speed = Math.hypot(c.v[0], c.v[1]), tauC = TAU_C_PA * c.v[2];
      const full = WIDTH_M * BED_M / DX, hc = d <= full ? d * DX / WIDTH_M : BED_M + d - full, ob = Math.max(d - full, 0), share = WIDTH_M / DX;
      const capOf = (q) => Math.min(q * K.speedup / Math.max(speed, K.minSpeed), d * K.maxConc);
      const cap = capOf(share * qs(hc, S, tauC) + (1 - share) * qs(ob, S, tauC)), film = capOf(qs(d, S, tauC));
      const want = -K.M * Math.min(cap * K.rate * K.dt, c.soil / K.M), wantFilm = -K.M * Math.min(film * K.rate * K.dt, c.soil / K.M);
      if (!(want < 0)) throw new Error(`${key} bankfull: the channel ${hc.toFixed(3)} m deep would not erode (shear ${(K.rhoG * hc * S).toFixed(2)} Pa): nothing measured`);
      const off = Math.abs(c.dz - want) / Math.abs(want);
      if (off > TOL) throw new Error(`${key} bankfull: the bed changed ${c.dz.toExponential(4)} m in a step, the channel's depth ${hc.toFixed(3)} m gives ${want.toExponential(4)} (${(off * 100).toFixed(3)} % off; as a film over the cell ${wantFilm.toExponential(4)})`);
      lines.push({ hc, ob, d, S, dz: c.dz, want, wantFilm, off });
    }
    if (res.wall !== 0) throw new Error(`${key} bankfull: the dry wall beside the channel changed ${res.wall} m`);
    const m = lines[1];
    out[key] = `channel ${m.hc.toFixed(3)} m deep${m.ob ? ` (${m.ob.toFixed(3)} m over the floodplain)` : ''}, surface slope ${m.S.toFixed(4)}: the bed ${m.dz.toExponential(3)} m in a step, the formula ${m.want.toExponential(3)} (worst of 3 cells ${(Math.max(...lines.map((l) => l.off)) * 100).toFixed(3)} %); as a film ${m.d.toFixed(4)} m over the cell ${m.wantFilm.toExponential(3)}, the channel's ${(m.want / m.wantFilm).toFixed(1)} times that`;
  }
  return out;
}
