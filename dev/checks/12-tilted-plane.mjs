// A plane tilted toward the south edge, under steady rain with nothing
// soaking in, drains: after enough time the water flowing out equals the
// rain falling in, and most of it leaves by the low (south) edge.
// (Channels forming on the plane need erosion and come in part 3.)
export const name = 'tilted plane drains to the outlet';

const SLOPE = 0.02;                  // m/m; chosen
const RAIN_MM_PER_H = 50;            // chosen
const STEPS = 60000;                 // 15000 s; the kinematic travel time down 10 km of this plane is about 6000 s
const STEADY_TOLERANCE = 0.02;       // fraction; chosen
const MIN_SOUTH_FRACTION = 0.8;      // chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, N = t.size, dx = t.cellSize, L = t.extent;
    const bed = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) bed[j * N + i] = 100 + P.SLOPE * (L - (j + 0.5) * dx);
    t.setHeights(bed);
    W.quiet(water);
    water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
    const t0 = performance.now();
    await W.run(water, P.STEPS, 1000);
    const ms = performance.now() - t0;
    const r = await water.readout();
    const rainQ = (P.RAIN_MM_PER_H * 1e-3 / 3600) * L * L;
    const q = r.discharge;
    const steady = q.total / rainQ;
    if (!(q.total > 0)) fail('no water left the plane');
    if (Math.abs(steady - 1) > P.STEADY_TOLERANCE) fail(`outflow is ${(steady * 100).toFixed(1)} % of the rain after ${P.STEPS * water.dt} s; not drained to steady state`);
    const south = q.south / q.total;
    if (south < P.MIN_SOUTH_FRACTION) fail(`only ${(south * 100).toFixed(1)} % leaves by the low edge`);
    // Depth near the foot of the plane against Manning's equation for sheet flow: h = (q n / sqrt(S))^(3/5).
    const d = await water.readDepth();
    const jFoot = N - 3, qUnit = (P.RAIN_MM_PER_H * 1e-3 / 3600) * (jFoot + 0.5) * dx;
    const hManning = (qUnit * w.constants.MANNING_N_S_PER_M_1_3 / Math.sqrt(P.SLOPE)) ** 0.6;
    const hModel = d[jFoot * N + N / 2];
    W.restore(w);
    await t.generate(w.constants.DEFAULT_SEED);
    return {
      waterTime_s: P.STEPS * water.dt, gpuWall_s: +(ms / 1000).toFixed(1),
      outflowOverRain: +steady.toFixed(4), southFraction: +south.toFixed(3),
      edges_m3_per_s: `S ${q.south.toFixed(1)}, E ${q.east.toFixed(1)}, W ${q.west.toFixed(1)}, N ${q.north.toFixed(1)} (rain ${rainQ.toFixed(1)})`,
      footDepth_m: `${hModel.toFixed(4)} model, ${hManning.toFixed(4)} Manning`,
    };
  }, { SLOPE, RAIN_MM_PER_H, STEPS, STEADY_TOLERANCE, MIN_SOUTH_FRACTION });
}
