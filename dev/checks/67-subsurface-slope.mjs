// Water under the ground on a planar hillslope matches TOPMODEL's steady answer (open item 13). A
// slope of gradient G falls south from a divide for LP_ROWS cells to an open edge (the other
// edges walled), with steady recharge R and no leakage. At distance x below the divide the flow
// per unit width is R x, and T0 exp(-d / m) G = R x gives the deficit d = -m ln(R x / (T0 G)),
// until the ground saturates (d = 0) at x_sat = T0 G / R; below that the rest comes out of the
// ground (return flow). R is set so x_sat falls at SAT_SHARE of the slope.
export const name = 'water under the ground on a hillslope (analytic)';

const G = 0.05;                // m/m; chosen (gentle, so R stays near the Blue Ridge's recharge)
const LP_ROWS = 500;           // cells from the divide to the open edge (5 km at 10 m); chosen
const SAT_SHARE = 0.6;         // chosen
const CHUNK_S = 30 * 86400, MAX_S = 20 * 365 * 86400;   // s; chosen
const STEADY_CHANGE = 1e-4;    // largest change of the deficit over a chunk, / m, counted as steady; chosen
const D_TOL = 0.01;            // largest |d - analytic| / m on the slope; chosen
const FLUX_TOL = 0.01;         // outflow and return flow against the analytic, relative; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'flat' });
    const t = w.terrain, sub = w.subsurface, N = t.size, dx = t.cellSize, dev = w.renderer.backend.device;
    if (!sub) fail('no subsurface model on the page');
    const y0 = N - P.LP_ROWS, top = 100 + P.G * N * dx;
    const bed = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      const z = y >= y0 ? top - P.G * (y - y0 + 0.5) * dx : top - P.G * (y0 - 1 - y + 0.5) * dx;
      for (let x = 0; x < N; x++) bed[y * N + x] = z;
    }
    t.setHeights(bed);
    w.setWalls({ north: true, west: true, east: true });
    const T0 = C.SUB_T0_M2_PER_S, m = C.SUB_M_M, Lp = P.LP_ROWS * dx, R = T0 * P.G / (P.SAT_SHARE * Lp);
    // The wave's speed on this slope allows sub-steps this long (the kernel's own limit holds anywhere).
    const maxStep = C.SUB_COURANT * dx * m / (T0 * P.G);
    sub.reset(0); sub.setLeak(0); sub.setRecharge(R);
    // Rows' mean deficit over the middle half of the columns.
    const profile = async () => {
      const d = await sub.readDeficit(), p = new Float64Array(P.LP_ROWS);
      for (let k = 0; k < P.LP_ROWS; k++) { let s = 0; for (let x = N / 4; x < 3 * N / 4; x++) s += d[(y0 + k) * N + x]; p[k] = s / (N / 2); }
      return p;
    };
    let prev = await profile(), time = 0, change = Infinity;
    while (time < P.MAX_S) {
      sub.step(P.CHUNK_S, maxStep); time += P.CHUNK_S;
      const p = await profile();
      change = 0; for (let k = 0; k < p.length; k++) change = Math.max(change, Math.abs(p[k] - prev[k]) / m);
      prev = p;
      if (change < P.STEADY_CHANGE) break;
    }
    // Fluxes at steady state over one more chunk.
    sub.clearLedger(); sub.step(P.CHUNK_S, maxStep);
    const [lg, d] = await Promise.all([sub.readLedger(), profile()]);
    await dev.queue.onSubmittedWorkDone();
    let out = 0, exf = 0;
    for (let y = y0; y < N; y++) for (let x = N / 4; x < 3 * N / 4; x++) { const k = y * N + x; out += lg[4 * k + 3]; exf += lg[4 * k + 1]; }
    const width = (N / 2) * dx;
    out *= dx * dx; exf *= dx * dx;
    sub.setLeak(); sub.setRecharge(0); sub.reset();
    w.setWalls({});
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    if (change >= P.STEADY_CHANGE) fail(`not steady after ${(time / 86400).toFixed(0)} days (the deficit changed ${change.toExponential(1)} of m in the last chunk)`);
    let worst = 0, at = -1, satRows = 0;
    for (let k = 0; k < P.LP_ROWS; k++) {
      const exact = Math.max(0, -m * Math.log(R * (k + 1) * dx / (T0 * P.G)));
      if (exact === 0) satRows++;
      const e = Math.abs(d[k] - exact) / m;
      if (e > worst) { worst = e; at = k; }
    }
    if (!(worst <= P.D_TOL)) fail(`the deficit is off the analytic by ${(worst * 100).toFixed(2)} % of m at row ${at}`);
    const outExact = T0 * P.G * width * P.CHUNK_S, exfExact = R * Lp * width * P.CHUNK_S - outExact;
    const eo = (out - outExact) / outExact, ee = (exf - exfExact) / exfExact;
    if (Math.abs(eo) > P.FLUX_TOL) fail(`outflow at the foot is off the analytic by ${(eo * 100).toFixed(2)} %`);
    if (Math.abs(ee) > P.FLUX_TOL) fail(`return flow is off the analytic by ${(ee * 100).toFixed(2)} %`);
    return {
      steady: `after ${(time / 86400).toFixed(0)} days of water time`,
      recharge: `${(R * 1000 * 86400 * 365).toFixed(0)} mm/yr, saturated to the surface below ${(P.SAT_SHARE * Lp).toFixed(0)} m (${satRows} of ${P.LP_ROWS} rows)`,
      deficit: `worst ${(worst * 100).toFixed(3)} % of m off the analytic (row ${at})`,
      fluxes: `outflow ${(eo * 100).toFixed(3)} %, return flow ${(ee * 100).toFixed(3)} % off the analytic`,
    };
  }, { G, LP_ROWS, SAT_SHARE, CHUNK_S, MAX_S, STEADY_CHANGE, D_TOL, FLUX_TOL });
}
