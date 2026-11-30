// Water under the ground on a planar hillslope matches the kinematic wave's steady answer (open item
// 13, part 1). A slope of gradient G falls south from a divide for LP_ROWS cells to an open edge
// (the other edges walled), over soil of uniform depth D, with steady recharge R and no leakage.
// At distance x below the divide the flow per unit width is R x, so the saturated layer's
// transmissivity is T(h) = R x / G: h = D + f ln(R x / (G K0 f) + exp(-D / f)), until the layer
// fills the soil at x_sat = G T_max / R; below that the rest comes out of the ground (return flow).
// R is set so x_sat falls at SAT_SHARE of the slope.
export const name = 'water under the ground on a hillslope (analytic)';

const G = 0.5;                 // m/m; chosen (steep, still soil-mantled), so steady comes sooner
const SOIL_M = 1;              // m; chosen (about the steady soil, SOIL_STEADY_THICKNESS_M)
const LP_ROWS = 100;           // cells from the divide to the open edge (1 km at 10 m); chosen
const SAT_SHARE = 0.6;         // chosen
const CHUNK_S = 1e7, MAX_S = 3e9;            // s; chosen
const STEADY_CHANGE = 1e-5;    // largest change of h / D over a chunk counted as steady; chosen
const H_TOL = 0.01;            // largest |h - analytic| / D on the slope; chosen
const FLUX_TOL = 0.01;         // outflow and return flow against the analytic, relative; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'flat' });
    const t = w.terrain, sub = w.subsurface, N = t.size, dx = t.cellSize;
    if (!sub) fail('no subsurface model on the page');
    const y0 = N - P.LP_ROWS, top = 100 + P.G * N * dx;
    const bed = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      const z = y >= y0 ? top - P.G * (y - y0 + 0.5) * dx : top - P.G * (y0 - 1 - y + 0.5) * dx;
      for (let x = 0; x < N; x++) bed[y * N + x] = z;
    }
    t.setHeights(bed);
    t.setSoil(new Float32Array(N * N).fill(P.SOIL_M));
    w.setWalls({ north: true, west: true, east: true });
    const K0 = C.SUB_KSAT0_M_PER_S, f = C.SUB_DECAY_M, phi = C.SUB_DRAINABLE_POROSITY, D = P.SOIL_M;
    const Tmax = K0 * f * (1 - Math.exp(-D / f)), Lp = P.LP_ROWS * dx, R = P.G * Tmax / (P.SAT_SHARE * Lp);
    sub.reset(); sub.setLeak(0); sub.setRecharge(R);
    // Rows' mean h over the middle half of the columns.
    const profile = async () => {
      const S = await sub.readStore(), h = new Float64Array(P.LP_ROWS);
      for (let k = 0; k < P.LP_ROWS; k++) { let s = 0; for (let x = N / 4; x < 3 * N / 4; x++) s += S[(y0 + k) * N + x]; h[k] = s / (N / 2) / phi; }
      return h;
    };
    let prev = await profile(), time = 0, change = Infinity;
    while (time < P.MAX_S) {
      sub.step(P.CHUNK_S); time += P.CHUNK_S;
      const h = await profile();
      change = 0; for (let k = 0; k < h.length; k++) change = Math.max(change, Math.abs(h[k] - prev[k]) / D);
      prev = h;
      if (change < P.STEADY_CHANGE) break;
    }
    // Fluxes at steady state over one more chunk.
    sub.clearLedger(); sub.step(P.CHUNK_S);
    const [lg, h] = await Promise.all([sub.readLedger(), profile()]);
    let out = 0, exf = 0;
    for (let y = y0; y < N; y++) for (let x = N / 4; x < 3 * N / 4; x++) { const k = y * N + x; out += lg[4 * k + 3]; exf += lg[4 * k + 1]; }
    const width = (N / 2) * dx, cellsToM3 = dx * dx;
    out *= cellsToM3; exf *= cellsToM3;
    sub.reset(); sub.setLeak(); sub.setRecharge(0);
    w.setWalls({});
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    if (change >= P.STEADY_CHANGE) fail(`not steady after ${time.toExponential(1)} s (h changed ${change.toExponential(1)} of D in the last chunk)`);
    let worst = 0, at = -1, satRows = 0;
    for (let k = 0; k < P.LP_ROWS; k++) {
      const q = R * (k + 1) * dx;
      const exact = Math.min(D, D + f * Math.log(q / (P.G * K0 * f) + Math.exp(-D / f)));
      if (exact >= D) satRows++;
      const e = Math.abs(h[k] - exact) / D;
      if (e > worst) { worst = e; at = k; }
    }
    if (!(worst <= P.H_TOL)) fail(`the saturated layer is off the analytic by ${(worst * 100).toFixed(2)} % of the soil depth at row ${at}`);
    const outExact = Tmax * P.G * width * P.CHUNK_S, exfExact = R * Lp * width * P.CHUNK_S - outExact;
    const eo = (out - outExact) / outExact, ee = (exf - exfExact) / exfExact;
    if (Math.abs(eo) > P.FLUX_TOL) fail(`outflow at the foot is off the analytic by ${(eo * 100).toFixed(2)} %`);
    if (Math.abs(ee) > P.FLUX_TOL) fail(`return flow is off the analytic by ${(ee * 100).toFixed(2)} %`);
    return {
      steady: `after ${(time / 86400 / 365).toFixed(1)} years of water time`,
      recharge: `${(R * 1000 * 86400 * 365).toFixed(1)} mm/yr, saturated to the surface below ${(P.SAT_SHARE * Lp).toFixed(0)} m (${satRows} of ${P.LP_ROWS} rows)`,
      h: `worst ${(worst * 100).toFixed(3)} % of D off the analytic (row ${at})`,
      fluxes: `outflow ${(eo * 100).toFixed(3)} %, return flow ${(ee * 100).toFixed(3)} % off the analytic`,
    };
  }, { G, SOIL_M, LP_ROWS, SAT_SHARE, CHUNK_S, MAX_S, STEADY_CHANGE, H_TOL, FLUX_TOL });
}
