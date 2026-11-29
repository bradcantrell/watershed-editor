// Sheet flow does not depend on which way the plane tilts. The same plane, tilted along a grid
// axis, at 22.5 degrees and at 45 degrees, under the same steady rain: 5 km down the flow the
// depth matches Manning's sheet-flow depth for the rain gathered upslope, the flow points down the
// tilt, and all the rain leaves through the edges. The high edges are walled (see below).
// With the earlier four pipes this failed: 45 degrees came out 9.9 % too shallow (pipes along
// both axes carried the flow) and at 22.5 degrees the water ran toward 32.8 degrees.
export const name = 'sheet flow is the same whichever way the plane tilts';

const SLOPE = 0.02;              // m/m; chosen
const RAIN_MM_PER_H = 50;        // chosen
const ANGLES_DEG = [0, 22.5, 45];
const STEPS = 72000;             // 18000 s; the flow from the far corner at 45 degrees takes about 9000 s to arrive
const DEPTH_TOLERANCE = 0.03;    // fraction of Manning's depth; chosen (the 8 pipes are exact at 0 and 45 degrees and 1.6 % shallow at 22.5)
const SPREAD_TOLERANCE = 0.03;   // largest difference between the angles, fraction; chosen
const DIRECTION_TOLERANCE_DEG = 2;   // chosen
const STEADY_TOLERANCE = 0.02;   // fraction; chosen
const UPSLOPE_M = 5000;          // m; flow length above the probe point; chosen
const WALL_START_M = 3000;       // m; where that flow line leaves the north wall, from the west corner; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, N = t.size, dx = t.cellSize, L = t.extent, C = w.constants;
    const rain = P.RAIN_MM_PER_H * 1e-3 / 3600;
    const results = [];
    for (const deg of P.ANGLES_DEG) {
      // Flow direction (east, south) = (sin a, cos a): 0 is due south, 45 is south-east.
      const a = deg * Math.PI / 180, sx = Math.sin(a), sy = Math.cos(a);
      const bed = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) bed[j * N + i] = 100 + P.SLOPE * (2 * L - ((i + 0.5) * dx * sx + (j + 0.5) * dx * sy));
      t.setHeights(bed);
      W.quiet(water);
      // Walls on the high (north and west) edges. Open, they leak: outside an open edge counts as
      // dry ground at the cell's own height, so a wet cell there drains outward, and at 45 degrees
      // the centre's upslope area reaches the corner where both high edges leak (5 % too shallow).
      w.setWalls({ north: true, west: true });
      water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
      await W.run(water, P.STEPS, 1000);
      const r = await water.readout();
      const d = await water.readDepth(), v = await water.readVelocity();
      // The probe point: P.UPSLOPE_M down the flow from a point on the north wall P.WALL_START_M
      // from the west corner. There the rain gathered upslope is the same for the neighbouring
      // cells too; on the line running down from the corner it is not (the upslope length has a
      // kink there that the grid smooths, which made the centre 5 % shallow at 45 degrees).
      const px = P.WALL_START_M + P.UPSLOPE_M * sx, pz = P.UPSLOPE_M * sy;
      const pi = Math.floor(px / dx), pj = Math.floor(pz / dx);
      // Mean over the 8 x 8 cells around it.
      let h = 0, vx = 0, vz = 0, n = 0;
      for (let j = pj - 4; j < pj + 4; j++) for (let i = pi - 4; i < pi + 4; i++) { const k = j * N + i; h += d[k]; vx += v[2 * k]; vz += v[2 * k + 1]; n++; }
      h /= n; vx /= n; vz /= n;
      const upslope = P.UPSLOPE_M;
      const hManning = (rain * upslope * C.MANNING_N_S_PER_M_1_3 / Math.sqrt(P.SLOPE)) ** 0.6;
      const dirDeg = Math.atan2(vx, vz) * 180 / Math.PI;
      results.push({ deg, h, hManning, ratio: h / hManning, dirDeg, steady: r.discharge.total / (rain * L * L) });
    }
    w.setWalls({});
    W.restore(w);
    await t.generate(C.DEFAULT_SEED);
    const summary = results.map((r) => `${r.deg} deg: depth ${((r.ratio - 1) * 100).toFixed(2)} % from Manning, direction ${r.dirDeg.toFixed(2)}, outflow/rain ${r.steady.toFixed(4)}`).join('; ');
    const fail2 = (m) => fail(`${m}
(${summary})`);
    for (const r of results) {
      if (Math.abs(r.ratio - 1) > P.DEPTH_TOLERANCE) fail2(`tilted ${r.deg} degrees: depth ${r.h.toFixed(4)} m, Manning ${r.hManning.toFixed(4)} m (${((r.ratio - 1) * 100).toFixed(1)} %)`);
      if (Math.abs(r.dirDeg - r.deg) > P.DIRECTION_TOLERANCE_DEG) fail2(`tilted ${r.deg} degrees: water flows toward ${r.dirDeg.toFixed(1)} degrees`);
      if (Math.abs(r.steady - 1) > P.STEADY_TOLERANCE) fail2(`tilted ${r.deg} degrees: outflow is ${(r.steady * 100).toFixed(1)} % of the rain`);
    }
    const ratios = results.map((r) => r.ratio), spread = Math.max(...ratios) - Math.min(...ratios);
    if (spread > P.SPREAD_TOLERANCE) fail2(`depth differs by ${(spread * 100).toFixed(1)} % between the tilts`);
    return Object.fromEntries([
      ...results.map((r) => [`tilt${r.deg}`, `depth ${r.h.toFixed(4)} m, Manning ${r.hManning.toFixed(4)} (${((r.ratio - 1) * 100).toFixed(2)} %), flows toward ${r.dirDeg.toFixed(2)} deg, outflow/rain ${r.steady.toFixed(4)}`]),
      ['depthSpread', `${(spread * 100).toFixed(2)} %`],
    ]);
  }, { SLOPE, RAIN_MM_PER_H, ANGLES_DEG, STEPS, UPSLOPE_M, WALL_START_M, DEPTH_TOLERANCE, SPREAD_TOLERANCE, DIRECTION_TOLERANCE_DEG, STEADY_TOLERANCE });
}
