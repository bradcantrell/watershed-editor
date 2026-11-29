// Fast water on steep ground stays smooth.
//
// Part 2 pictures showed stripes across steep channels. They are surges:
// in the plain inertial scheme (Bates et al. 2010) the depth in a narrow,
// steep channel pulsed between about 0.1 and 1.5 m every ~16 s. A smooth
// uniform plane does not set them off, but a steep valley running
// diagonally across the grid does (the flow gathers into a one-cell
// staircase). The fix is de Almeida et al. 2012's theta weighting.
//
// This check:
//  1. reproduces the surges in a steep diagonal V valley with theta = 1,
//     and fails if it cannot (it would no longer be testing anything);
//  2. shows they are gone with the model's theta;
//  3. keeps steady sheet flow on a 15 % plane matching Manning's equation.
//
// flicker = standard deviation / mean of the depth at a point over 100 s.
export const name = 'steep channels flow without surges';

const RAIN_MM_PER_H = 30;                // chosen, as in the rain pictures
const VALLEY_STEPS = 43200;              // 3 h, as in the rain pictures
const VALLEY_SLOPE = 0.10;               // m/m down the valley; chosen, like the striped reach (about 10 %)
const VALLEY_SIDE_SLOPE = 0.10;          // m/m up each side; chosen
const MIN_SURGE_FLICKER = 0.2;           // theta = 1 must show at least this (proves the check sees surges)
const MAX_FLICKER = 0.03;                // chosen; the striped reach was 1.1 before the fix
const PLANE_SLOPE = 0.15;
const PLANE_STEPS = 32000;               // 8000 s; kinematic time to equilibrium about 5300 s
const MAX_FOOT_ERROR = 0.02;             // fraction; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, N = t.size, dx = t.cellSize, L = t.extent, C = w.constants;
    const out = {};

    // Valley from the north-west corner down to the south-east corner, 45 degrees to the grid.
    const valley = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = (i + 0.5) * dx, z = (j + 0.5) * dx;
      const along = (x + z) / Math.SQRT2, across = (x - z) / Math.SQRT2;
      valley[j * N + i] = 100 + P.VALLEY_SLOPE * (Math.SQRT2 * L - along) + P.VALLEY_SIDE_SLOPE * Math.abs(across);
    }
    // Points on the valley floor, two thirds of the way down and further.
    const probes = [0.6, 0.7, 0.8].map((f) => { const c = Math.round(f * N); return c * N + c; });
    const flicker = async (theta) => {
      t.setHeights(valley);
      W.quiet(water);
      water.u.theta.value = theta;
      water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
      await W.run(water, P.VALLEY_STEPS - 400, 1000);
      const series = probes.map(() => []);
      for (let s = 0; s < 100; s++) {
        water.step(4);
        const d = await water.readDepth();
        probes.forEach((k, c) => series[c].push(d[k]));
      }
      return series.map((s) => {
        const m = s.reduce((a, b) => a + b, 0) / s.length;
        if (!(m > 0.01)) fail(`valley probe holds only ${m} m of water; the valley floor was missed`);
        return Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / s.length) / m;
      });
    };
    const plain = await flicker(1);
    const fixed = await flicker(C.WATER_THETA);
    out.valleyFlickerTheta1 = plain.map((f) => f.toFixed(3)).join(', ');
    out[`valleyFlickerTheta${C.WATER_THETA}`] = fixed.map((f) => f.toFixed(4)).join(', ');
    if (Math.max(...plain) < P.MIN_SURGE_FLICKER) fail(`the plain scheme shows no surges (flicker ${out.valleyFlickerTheta1}); this check no longer reproduces them`);
    if (Math.max(...fixed) > P.MAX_FLICKER) fail(`surges remain with theta ${C.WATER_THETA}: flicker ${out[`valleyFlickerTheta${C.WATER_THETA}`]}`);

    // Steady sheet flow on a 15 % plane still matches Manning.
    const plane = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) plane[j * N + i] = 100 + P.PLANE_SLOPE * (L - (j + 0.5) * dx);
    t.setHeights(plane);
    W.quiet(water);
    water.u.theta.value = C.WATER_THETA;
    water.setRain({ on: true, mmPerH: 50 });
    await W.run(water, P.PLANE_STEPS, 1000);
    const d = await water.readDepth();
    const jFoot = N - 20, qUnit = (50e-3 / 3600) * (jFoot + 0.5) * dx;
    const hManning = (qUnit * C.MANNING_N_S_PER_M_1_3 / Math.sqrt(P.PLANE_SLOPE)) ** 0.6;
    const hModel = d[jFoot * N + N / 2];
    const err = (hModel - hManning) / hManning;
    if (Math.abs(err) > P.MAX_FOOT_ERROR) fail(`15 % plane: depth near the foot ${hModel} m, Manning ${hManning} m`);
    let wig = 0, sum = 0;
    for (let j = N / 2; j < N - 10; j++) { wig += Math.abs(d[(j + 1) * N + N / 2] - 2 * d[j * N + N / 2] + d[(j - 1) * N + N / 2]); sum += d[j * N + N / 2]; }
    out.plane15FootDepth_m = `${hModel.toFixed(4)} model, ${hManning.toFixed(4)} Manning (${(err * 100).toFixed(2)} %)`;
    out.plane15Stripes = +(wig / sum).toExponential(1);
    if (wig / sum > 0.005) fail(`15 % plane profile is not smooth: ${(wig / sum).toExponential(1)}`);

    water.u.theta.value = C.WATER_THETA;
    W.restore(w);
    await t.generate(C.DEFAULT_SEED);
    return out;
  }, { RAIN_MM_PER_H, VALLEY_STEPS, VALLEY_SLOPE, VALLEY_SIDE_SLOPE, MIN_SURGE_FLICKER, MAX_FLICKER, PLANE_SLOPE, PLANE_STEPS, MAX_FOOT_ERROR });
}
