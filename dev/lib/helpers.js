// Helpers imported inside the page by checks: await import('/dev/lib/helpers.js').
// They mirror the GPU formulas on the CPU so results can be compared.

export function fail(message) { throw new Error(message); }

// Bilinear height at world (x, z), clamped at the edges, as in model/terrain.js.
export function sampleHeight(h, N, dx, x, z) {
  const gx = x / dx - 0.5, gz = z / dx - 0.5;
  const x0 = Math.floor(gx), z0 = Math.floor(gz), fx = gx - x0, fz = gz - z0;
  const at = (i, j) => h[Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))];
  const a = at(x0, z0), b = at(x0 + 1, z0), c = at(x0, z0 + 1), d = at(x0 + 1, z0 + 1);
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
}

// Brush weight, as in model/terrain.js.
export function brushWeight(d, R) { return d < R ? 0.5 + 0.5 * Math.cos(Math.PI * d / R) : 0; }

// Distance from cell (i, j) centre to (x, z).
export function cellDistance(i, j, dx, x, z) { return Math.hypot((i + 0.5) * dx - x, (j + 0.5) * dx - z); }

// Point a straight-down ray at (x, z) and wait for the pick to land.
export async function pickDown(t, x, z) {
  const o = { x, y: 9000, z }, THREEish = t.u.rayOrigin.value.constructor;
  t.pickRay(new THREEish(o.x, o.y, o.z), new THREEish(0, -1, 0));
  return await t.readPick();
}

export function stats(values) {
  let n = 0, s = 0, s2 = 0;
  for (const v of values) { n++; s += v; s2 += v * v; }
  const mean = s / n;
  return { n, mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)) };
}

// Deterministic pseudo-random numbers in [0, 1) (mulberry32).
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Direction of channels: in cells cut at least minCut m, the step of steepest descent of the
// ground to one of the 8 neighbours (drop over distance). Returns how many such cells there are
// and the share whose step runs along a grid axis rather than a diagonal. Channels that ignore the
// grid give about 0.5 when their directions are spread evenly; a share near 1 on a plane tilted
// at 45 degrees, or near 0 on one tilted along an axis, would show the grid steering the water.
export function channelSteps(ground, change, N, minCut) {
  let cells = 0, axis = 0;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i;
    if (!(change[k] <= -minCut)) continue;
    let best = 0, bestAxis = false;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      if (!ox && !oy) continue;
      const s = (ground[k] - ground[k + oy * N + ox]) / Math.hypot(ox, oy);
      if (s > best) { best = s; bestAxis = !ox || !oy; }
    }
    if (best > 0) { cells++; if (bestAxis) axis++; }
  }
  return { cells, axisShare: cells ? axis / cells : NaN };
}
