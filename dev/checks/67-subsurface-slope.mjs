// Water under the ground on a planar hillslope matches the steady answer (open item 13), for both
// transmissivity forms. A slope of gradient G falls south from a divide for LP_ROWS cells to an
// open edge (the other edges walled), with steady recharge R and no leakage. At distance x below
// the divide the flow per unit width is R x, so T(d) G = R x gives the deficit:
//   exponential (TOPMODEL), T0 exp(-d / m):        d = -m ln(R x / (T0 G));
//   power law (Ambroise, Beven and Freer 1996), T0 (1 - d / mp)^n:   d = mp (1 - (R x / (T0 G))^(1 / n));
// until the ground saturates (d = 0) at x_sat = T0 G / R; below that the rest comes out of the
// ground (return flow). R is set so x_sat falls at SAT_SHARE of the slope.
export const name = 'water under the ground on a hillslope (analytic)';

const G = 0.05;                // m/m; chosen (gentle, so R stays near the Blue Ridge's recharge)
const LP_ROWS = 500;           // cells from the divide to the open edge (5 km at 10 m); chosen
const SAT_SHARE = 0.6;         // chosen
const CHUNK_S = 30 * 86400, MAX_S = 20 * 365 * 86400;   // s; chosen
const STEADY_CHANGE = 1e-4;    // largest change of the deficit over a chunk, / its scale (m or mp / n), counted as steady; chosen
const D_TOL = 0.01;            // largest |d - analytic| / its scale on the slope; chosen
const FLUX_TOL = 0.01;         // outflow and return flow against the analytic, relative; chosen

export async function run(page) {
  try {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    w.setGroundwater(false);   // the layer's own physics against its analytic answer: without the groundwater zone under it (decision 127; the zone has its own, check 100)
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
    const T0 = C.SUB_T0_M2_PER_S, Lp = P.LP_ROWS * dx, R = T0 * P.G / (P.SAT_SHARE * Lp);
    const forms = {
      exponential: { set: { form: 'exponential' }, scale: C.SUB_M_M, exact: (q) => Math.max(0, -C.SUB_M_M * Math.log(q / (T0 * P.G))) },
      power: { set: { form: 'power' }, scale: C.SUB_POWER_MAX_DEFICIT_M / C.SUB_POWER_N, exact: (q) => Math.max(0, C.SUB_POWER_MAX_DEFICIT_M * (1 - (q / (T0 * P.G)) ** (1 / C.SUB_POWER_N))) },
    };
    const out = {}, problems = [];
    for (const [form, F] of Object.entries(forms)) {
      sub.setTransmissivity(F.set);
      // The wave's speed on this slope allows sub-steps this long (the kernel's own limit holds anywhere).
      const maxStep = C.SUB_COURANT * dx * F.scale / (T0 * P.G);
      sub.reset(0); sub.setLeak(0); sub.setRecharge(R);
      const profile = async () => {
        const d = await sub.readDeficit(), p = new Float64Array(P.LP_ROWS);
        for (let k = 0; k < P.LP_ROWS; k++) { let s = 0; for (let x = N / 4; x < 3 * N / 4; x++) s += d[(y0 + k) * N + x]; p[k] = s / (N / 2); }
        return p;
      };
      let prev = await profile(), time = 0, change = Infinity;
      while (time < P.MAX_S) {
        sub.step(P.CHUNK_S, maxStep); time += P.CHUNK_S;
        const p = await profile();
        change = 0; for (let k = 0; k < p.length; k++) change = Math.max(change, Math.abs(p[k] - prev[k]) / F.scale);
        prev = p;
        if (change < P.STEADY_CHANGE) break;
      }
      sub.clearLedger(); sub.step(P.CHUNK_S, maxStep);
      const [lg, d] = await Promise.all([sub.readLedger(), profile()]);
      await dev.queue.onSubmittedWorkDone();
      let o = 0, x = 0;
      for (let y = y0; y < N; y++) for (let c = N / 4; c < 3 * N / 4; c++) { const k = y * N + c; o += lg[4 * k + 3]; x += lg[4 * k + 1]; }
      const width = (N / 2) * dx;
      o *= dx * dx; x *= dx * dx;
      if (change >= P.STEADY_CHANGE) { problems.push(`${form}: not steady after ${(time / 86400).toFixed(0)} days (changed ${change.toExponential(1)} of its scale in the last chunk)`); continue; }
      let worst = 0, at = -1, satRows = 0;
      for (let k = 0; k < P.LP_ROWS; k++) {
        const exact = F.exact(R * (k + 1) * dx);
        if (exact === 0) satRows++;
        const e = Math.abs(d[k] - exact) / F.scale;
        if (e > worst) { worst = e; at = k; }
      }
      const outExact = T0 * P.G * width * P.CHUNK_S, exfExact = R * Lp * width * P.CHUNK_S - outExact;
      const eo = (o - outExact) / outExact, ee = (x - exfExact) / exfExact;
      if (!(worst <= P.D_TOL)) problems.push(`${form}: the deficit is off the analytic by ${(worst * 100).toFixed(2)} % of its scale at row ${at}`);
      if (Math.abs(eo) > P.FLUX_TOL) problems.push(`${form}: outflow at the foot is off the analytic by ${(eo * 100).toFixed(2)} %`);
      if (Math.abs(ee) > P.FLUX_TOL) problems.push(`${form}: return flow is off the analytic by ${(ee * 100).toFixed(2)} %`);
      out[form] = `steady after ${(time / 86400).toFixed(0)} days; saturated in ${satRows} of ${P.LP_ROWS} rows; deficit worst ${(worst * 100).toFixed(3)} % of its scale off the analytic (row ${at}); outflow ${(eo * 100).toFixed(3)} %, return flow ${(ee * 100).toFixed(3)} %`;
    }
    sub.setTransmissivity({ form: C.SUB_FORM === 1 ? 'power' : 'exponential' });
    sub.setLeak(); sub.setRecharge(0); sub.reset();
    w.setWalls({});
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    if (problems.length) fail(problems.join('; '));
    return { recharge: `${(R * 1000 * 86400 * 365).toFixed(0)} mm/yr, saturated to the surface below ${(P.SAT_SHARE * Lp).toFixed(0)} m`, ...out };
  }, { G, LP_ROWS, SAT_SHARE, CHUNK_S, MAX_S, STEADY_CHANGE, D_TOL, FLUX_TOL });
  } finally {
    await page.evaluate(async () => { const w = window.watershed; if (w.state.groundwater !== w.constants.GROUNDWATER_ON) { w.setGroundwater(w.constants.GROUNDWATER_ON); await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED }); } });
  }
}
