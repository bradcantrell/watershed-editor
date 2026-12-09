// The groundwater zone's recession (decision 123; model/subsurface.js; Scanlon et al. 2000, eqs. 1-2):
// TOPMODEL's exponential store lets out Q = Q0 exp(-S / m), so in a recession with nothing coming in,
// 1/q rises linearly in time at 1/m (Beven and Kirkby 1979). On made ground (a plane of slope SLOPE
// draining to an open south edge, the other edges walled), with the zone under the layer:
// 1. from the zone's steady state under the start's recharge, the recharge stopped and the layer set
//    dry (its deficit mp, so nothing drains down), the zone alone drains for DAYS;
// 2. its daily outflow (seeping up and out through the edge) per unit area, q, gives 1/q linear in
//    time (r^2 at least R2_MIN) with slope 1/m within TOL of 1 / GROUNDWATER_M_M (mgw, 0.0401 m);
// 3. the zone's deficit stays at or above 0 everywhere (what drains down is held to its room).
// 4. the same with the zone's mgw and C set through setGroundwater (decision 127's fits, SET): the
//    recession follows the mgw set, the layer takes the C set, and values at or below 0 throw.
// Reported: the fitted m, and the recession's half-life m / q at its start (Scanlon: 471 h on average).
export const name = 'the groundwater zone recedes as TOPMODEL says: 1/q linear in time at 1/m';

const N = 256, DX = 10, SLOPE = 0.1;   // cells (the smallest grid), m, m/m; chosen
const DAYS = 40, FROM_DAY = 5;         // days drained; days skipped before the fit (the pattern settles); chosen
const TOL = 0.15;                      // relative, on m; chosen (a distributed kinematic store keeps TOPMODEL's steady pattern only roughly as it drains)
const R2_MIN = 0.99;                   // chosen
const SET = { m: 0.015, cPerH: 0.03 }; // m, 1/h: a zone as a fit might set it; chosen (inside decision 127's grid)

export async function run(page) {
  const out = {};
  for (const set of [null, SET]) {
  const r = await page.evaluate(async ({ N, DX, SLOPE, DAYS, set }) => {
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue;
    const heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = 100 + (N - 1 - j) * DX * SLOPE;   // falling to the south
    let threw = 0; for (const bad of [{ m: 0 }, { cPerH: -1 }]) { try { w.setGroundwater(true, bad); } catch { threw++; } }
    if (threw !== 2) return { error: `setGroundwater took ${2 - threw} of 2 values at or below 0` };
    w.setGroundwater(true, set ?? {});
    try {
      await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
      w.setWalls({ west: true, north: true, east: true });   // the steady start below is on these walls
      const S = w.subsurface, Z = S.below;
      if (!Z) return { error: 'no groundwater zone was built' };
      S.startSteady(w.ecology.env);
      S.setRecharge(0);
      S.setDeficit(new Float32Array(N * N).fill(C.SUB_POWER_MAX_DEFICIT_M));   // the layer dry: nothing drains down
      w.water.setRain({ on: false });
      const A = N * N * DX * DX;
      let prev = await Z.readout(); const days = [];
      for (let d = 1; d <= DAYS; d++) {
        S.step(86400); await q.onSubmittedWorkDone();
        const now = await Z.readout();
        days.push(((now.returned + now.outUnder) - (prev.returned + prev.outUnder)) / A);   // m over the day
        prev = now;
      }
      const zd = await Z.readDeficit(); let minD = Infinity; for (const v of zd) minD = Math.min(minD, v);
      return { days, minD, m: set?.m ?? C.GROUNDWATER_M_M, cGw: S.cGw * 3600, cWant: set?.cPerH ?? C.GROUNDWATER_C_PER_H };
    } finally {
      w.setGroundwater(w.constants.GROUNDWATER_ON);
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
  }, { N, DX, SLOPE, DAYS, set });
  if (r.error) throw new Error(r.error);
  if (Math.abs(r.cGw - r.cWant) > 1e-12) throw new Error(`the layer's C is ${r.cGw} /h, not the ${r.cWant} set`);
  const t = [], y = [];
  for (let d = FROM_DAY; d < r.days.length; d++) { if (!(r.days[d] > 0)) throw new Error(`day ${d + 1}: the zone let out ${r.days[d]} m: nothing to fit`); t.push(d + 1); y.push(1 / r.days[d]); }   // q in m/day, t in days
  const n = t.length, mt = t.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
  let sxy = 0, sxx = 0, syy = 0; for (let k = 0; k < n; k++) { sxy += (t[k] - mt) * (y[k] - my); sxx += (t[k] - mt) ** 2; syy += (y[k] - my) ** 2; }
  const slope = sxy / sxx, r2 = sxy * sxy / (sxx * syy), mFit = 1 / slope;   // 1/q in day/m against days: slope 1/m (m)
  if (!(r2 >= R2_MIN)) throw new Error(`1/q against time is not a line: r^2 ${r2.toFixed(4)} (under ${R2_MIN})`);
  if (Math.abs(mFit - r.m) / r.m > TOL) throw new Error(`the recession's m is ${(mFit * 1000).toFixed(1)} mm, not within ${TOL * 100} % of mgw ${(r.m * 1000).toFixed(1)} mm`);
  if (!(r.minD >= 0)) throw new Error(`the zone's deficit went to ${r.minD} m somewhere`);
  out[set ? `set mgw ${set.m * 1000} mm, C ${set.cPerH} /h` : 'recession'] = set ? `m ${(mFit * 1000).toFixed(1)} mm against ${(r.m * 1000).toFixed(1)} (${((mFit / r.m - 1) * 100).toFixed(1)} %, r^2 ${r2.toFixed(4)}); C taken` : `1/q linear in time over days ${FROM_DAY + 1}-${r.days.length} (r^2 ${r2.toFixed(4)}): m ${(mFit * 1000).toFixed(1)} mm against mgw ${(r.m * 1000).toFixed(1)} mm (${((mFit / r.m - 1) * 100).toFixed(1)} %)`;
  if (!set) out.halfLife = `m / q at day ${FROM_DAY + 1}: ${(r.m / r.days[FROM_DAY] * 24).toFixed(0)} h (Scanlon et al. 2000: 471 h on average); q ${(r.days[FROM_DAY] * 1000).toFixed(3)} to ${(r.days.at(-1) * 1000).toFixed(3)} mm/day`;
  }
  return out;
}
