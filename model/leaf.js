// Drop a leaf (stage 4 part 1): where the water from a spot goes, and how long it takes to leave
// the map. A walk on the CPU over one readback (depth, velocity, the ground), no DOM, no GPU.
//
// TR-55's segments (p. 3-1: "Water moves through a watershed as sheet flow, shallow concentrated flow,
// open channel flow, or some combination of these"), told apart here by the drainage area:
// - In a channel (drainage area over LEAF_CHANNEL_M2) with water moving (deeper than LEAF_WET_M and
//   faster than LEAF_STILL_M_PER_S): carried by the live velocity, in steps of half a cell (bilinear
//   velocity), time += length / speed. A channel with no water moving: shallow concentrated flow's
//   speed (TR-55 gives Manning's equation for channels, p. 3-4, but the model has no channel cross
//   section below its cells; chosen).
// - On a hillside (below LEAF_CHANNEL_M2), wet or dry: TR-55's sheet and shallow concentrated flow.
//   The model's water there is spread across whole cells as a thin sheet, moving a few cm/s, where
//   real hillsides gather it into rills too small for the grid; TR-55's speeds stand for those.
// - In a pond (still water deeper than LEAF_POND_M): its mean residence time, volume over outflow,
//   V / Q, then on from the outlet. TR-55 takes a lake's travel time as zero (USDA SCS 1986, TR-55,
//   p. 3-4, "Reservoirs or lakes"), because its travel time is the flood wave's; a leaf rides the water
//   itself, which stays V / Q on average.
// - Otherwise: down the steepest of the 8 neighbours on the ground with its pits filled
//   (model/fill.js, so every cell has a lower neighbour and the walk reaches an open edge), at TR-55's
//   speeds: sheet flow for the first TR55_SHEET_MAX_FT (eq. 3-3), then shallow concentrated flow
//   (Appendix F, the equations of Figure 3-1). A dry hollow the walk drops into (filled more than
//   LEAF_HOLLOW_M) ends it: the water stays there until the hollow fills.
// TR-55: Urban Hydrology for Small Watersheds, Technical Release 55, 2nd ed., June 1986, chapter 3
// (pp. 3-1 to 3-4) and Appendix F (p. F-1).
import { fillDepressions } from './fill.js';

export const FT = 0.3048;                       // m per foot
export const TR55_SHEET_MAX_FT = 300;           // ft; TR-55 p. 3-3: "For sheet flow of less than 300 feet, use Manning's kinematic solution"; "After a maximum of 300 feet, sheet flow usually becomes shallow concentrated flow"
export const TR55_SHALLOW_UNPAVED = 16.1345;    // ft/s at unit slope: V = 16.1345 s^0.5, unpaved (TR-55 Appendix F, Figure 3-1)
export const TR55_SHALLOW_PAVED = 20.3282;      // ft/s at unit slope: V = 20.3282 s^0.5, paved (TR-55 Appendix F, Figure 3-1)
// Manning's n for sheet flow, TR-55 Table 3-1 (p. 3-3).
export const TR55_SHEET_N = {
  smooth: 0.011,        // smooth surfaces (concrete, asphalt, gravel, or bare soil)
  fallow: 0.05,         // fallow (no residue)
  cultivatedLow: 0.06,  // cultivated soils, residue cover <= 20 %
  shortGrass: 0.15,     // short grass prairie
  denseGrass: 0.24,     // dense grasses
  woodsLight: 0.40,     // woods, light underbrush
  woodsDense: 0.80,     // woods, dense underbrush
};
// The 2-year, 24-hour rain for TR-55's sheet flow (eq. 3-3, P2 in inches): NOAA Atlas 14, volume 2,
// version 3, annual maximum series, at 38.17 N 78.68 W (Doyles River), 3.61 in (the precipitation
// frequency data server, read 2026-12-03). TR-55's own example uses 3.6 in (p. 3-4). Used for every
// landscape (the Rivanna scenes span about 1 in across the basin's 24-hour 2-year values; chosen).
export const LEAF_P2_IN = 3.61;
export const LEAF_CHANNEL_M2 = 1e5;       // m^2 of drainage area over which a cell is a channel: 0.1 km^2, the stream threshold of stage 4 (Brad, decision 3; to be compared with NHDPlus HR in part 2); chosen
export const LEAF_WET_M = 0.001;          // m; water deeper than this carries the leaf (SETTLED_DEPTH_M in main.js); chosen
export const LEAF_STILL_M_PER_S = 0.02;   // m/s; slower than this the water is still (SETTLED_SPEED_M_PER_S in main.js); chosen
export const LEAF_POND_M = 0.1;           // m; still water deeper than this is a pond (its V / Q is the time); chosen
export const LEAF_HOLLOW_M = 0.01;        // m; a dry cell filled more than this is a hollow that holds the water until it fills; chosen (the shipped scenes' fills are under 2 mm)
export const LEAF_MIN_SLOPE = 0.001;      // m/m; dry steps on flatter ground use this (TR-55 gives no lower bound; filled flats are tilted by float32's smallest steps); chosen
export const LEAF_MAX_STEPS = 200000;     // steps at most; chosen (a 2048 map's longest path is about 6,000 cells)
export const LEAF_POND_MAX_CELLS = 4e6;   // cells a pond's flood fill may visit; chosen (a whole 2048 map)
export const LEAF_NO_OUTFLOW_M3_PER_S = 1e-6;   // m^3/s; a pond with less outflow keeps the leaf; chosen

// TR-55 eq. 3-3, sheet flow travel time in seconds for a flow length L (m), n, slope s (m/m).
export function sheetSeconds(Lm, n, s, P2in = LEAF_P2_IN) {
  if (!(Lm > 0)) return 0;
  return 3600 * 0.007 * Math.pow(n * Lm / FT, 0.8) / (Math.sqrt(P2in) * Math.pow(Math.max(s, LEAF_MIN_SLOPE), 0.4));
}
// TR-55 Appendix F, shallow concentrated flow speed in m/s at slope s (m/m).
export function shallowSpeed(s, paved = false) { return (paved ? TR55_SHALLOW_PAVED : TR55_SHALLOW_UNPAVED) * Math.sqrt(Math.max(s, LEAF_MIN_SLOPE)) * FT; }

// The ground with its pits filled, for the dry walk (a copy; open: which edges water may leave by).
export function filledGround(ground, N, open) { const f = Float32Array.from(ground); fillDepressions(f, N, open); return f; }

// Drainage area (m^2) of every cell along the steepest of its 8 neighbours on the filled ground (D8;
// O'Callaghan and Mark 1984), summed downstream in one pass in topological order (each cell after
// every cell that drains into it). Also returns the receivers (-1 at an outlet).
export function drainageArea(filled, N, dx) {
  const n = N * N, rec = new Int32Array(n).fill(-1), inflow = new Int32Array(n), area = new Float32Array(n).fill(dx * dx);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i; let best = -1, bestS = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const m = nj * N + ni, s = (filled[k] - filled[m]) / Math.hypot(di, dj);
      if (s > bestS) { bestS = s; best = m; }
    }
    rec[k] = best; if (best >= 0) inflow[best]++;
  }
  const queue = new Int32Array(n); let head = 0, tail = 0;
  for (let k = 0; k < n; k++) if (!inflow[k]) queue[tail++] = k;
  while (head < tail) { const k = queue[head++], r = rec[k]; if (r < 0) continue; area[r] += area[k]; if (--inflow[r] === 0) queue[tail++] = r; }
  return { area, rec };
}

// The walk. g: { N, dx, ground (m), filled (filledGround), area (drainageArea's), depth (m), vel (Float32Array of x, z speed
// pairs, m/s), open: { north, south, west, east }, sheetN(k) -> Manning's n at cell k, paved(k) -> bool }.
// start: [x, z] in metres. Returns { points: [[x, z, t]], seconds, metres, end, parts }, end one of
// 'edge' (left the map), 'pond' (a pond with no way out), 'hollow' (a dry hollow), 'cap' (too long).
export function walkLeaf(g, start) {
  const { N, dx } = g, L = N * dx;
  const cellOf = (x, z) => [Math.min(N - 1, Math.max(0, Math.floor(x / dx))), Math.min(N - 1, Math.max(0, Math.floor(z / dx)))];
  const idx = (i, j) => j * N + i;
  const offOpen = (x, z) => (x < 0 && g.open.west) || (x >= L && g.open.east) || (z < 0 && g.open.north) || (z >= L && g.open.south);
  const onOpen = (i, j) => (g.open.west && i === 0) || (g.open.east && i === N - 1) || (g.open.north && j === 0) || (g.open.south && j === N - 1);
  // Bilinear velocity at (x, z) from cell centres.
  const velAt = (x, z) => {
    const gx = x / dx - 0.5, gz = z / dx - 0.5, i0 = Math.floor(gx), j0 = Math.floor(gz), fx = gx - i0, fz = gz - j0;
    let vx = 0, vz = 0;
    for (const [di, dj, w] of [[0, 0, (1 - fx) * (1 - fz)], [1, 0, fx * (1 - fz)], [0, 1, (1 - fx) * fz], [1, 1, fx * fz]]) {
      const i = Math.min(N - 1, Math.max(0, i0 + di)), j = Math.min(N - 1, Math.max(0, j0 + dj)), k = idx(i, j);
      vx += w * g.vel[2 * k]; vz += w * g.vel[2 * k + 1];
    }
    return [vx, vz];
  };
  const speedAt = (k) => Math.hypot(g.vel[2 * k], g.vel[2 * k + 1]);
  const channel = (k) => g.area[k] >= LEAF_CHANNEL_M2;
  const wet = (k) => channel(k) && g.depth[k] > LEAF_WET_M && speedAt(k) > LEAF_STILL_M_PER_S;
  const pondy = (k) => g.depth[k] > LEAF_POND_M && speedAt(k) <= LEAF_STILL_M_PER_S;

  let [x, z] = start, t = 0, metres = 0, end = 'cap', sheetLeft = TR55_SHEET_MAX_FT * FT, sheet = null;
  const parts = { sheet: 0, shallow: 0, water: 0, pond: 0 };
  const points = [[x, z, 0]];
  const seenPond = new Uint8Array(N * N);
  for (let step = 0; step < LEAF_MAX_STEPS; step++) {
    if (offOpen(x, z)) { end = 'edge'; break; }
    const [i, j] = cellOf(x, z), k = idx(i, j);
    if (wet(k)) {
      // Carried by the water: half a cell along the live velocity.
      sheet = null; sheetLeft = 0;
      const [vx, vz] = velAt(x, z), v = Math.hypot(vx, vz);
      if (!(v > 1e-6)) { end = 'pond'; break; }
      const dt = 0.5 * dx / v;
      x += vx * dt; z += vz * dt; t += dt; metres += 0.5 * dx; parts.water += dt;
      points.push([x, z, t]);
      continue;
    }
    if (pondy(k)) {
      // A pond: its volume over its outflow, then on from the outlet.
      if (seenPond[k]) { end = 'pond'; break; }
      const p = pond(g, k, seenPond);
      if (!(p.outflow > LEAF_NO_OUTFLOW_M3_PER_S) || p.outlet < 0) { end = 'pond'; break; }
      const dt = p.volume / p.outflow;
      const oi = p.outlet % N, oj = (p.outlet - oi) / N;
      const nx = (oi + 0.5) * dx, nz = (oj + 0.5) * dx;
      metres += Math.hypot(nx - x, nz - z); x = nx; z = nz; t += dt; parts.pond += dt;
      points.push([x, z, t]);
      continue;
    }
    // Dry ground: down the steepest neighbour of the filled ground.
    if (onOpen(i, j)) {
      // Step off the edge it lies on.
      x = g.open.west && i === 0 ? -1 : g.open.east && i === N - 1 ? L + 1 : x;
      z = g.open.north && j === 0 ? -1 : g.open.south && j === N - 1 ? L + 1 : z;
      end = 'edge'; points.push([x, z, t]); break;
    }
    let best = -1, bestS = 0, bestD = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const d = dx * Math.hypot(di, dj), s = (g.filled[k] - g.filled[idx(ni, nj)]) / d;
      if (s > bestS) { bestS = s; best = idx(ni, nj); bestD = d; }
    }
    if (best < 0) { end = 'hollow'; break; }   // cannot happen on filled ground away from a closed edge
    if (g.filled[best] - g.ground[best] > LEAF_HOLLOW_M && !(g.depth[best] > LEAF_WET_M)) {
      // Into a dry hollow: the water stays there until it fills.
      const bi = best % N, bj = (best - bi) / N;
      x = (bi + 0.5) * dx; z = (bj + 0.5) * dx; metres += bestD; points.push([x, z, t]);
      end = 'hollow'; break;
    }
    const s = Math.max((g.ground[k] - g.ground[best]) / bestD, bestS, LEAF_MIN_SLOPE);
    let dt;
    if (channel(k)) sheetLeft = 0;   // sheet flow ends where the water reaches a channel
    if (sheetLeft > 0) {
      // Sheet flow: TR-55 eq. 3-3 over the stretch so far, its slope the stretch's mean.
      sheet ??= { L: 0, drop: 0, t0: t, n: g.sheetN(k) };
      const l = Math.min(bestD, sheetLeft);
      sheet.L += l; sheet.drop += s * l; sheetLeft -= l;
      const tNow = sheet.t0 + sheetSeconds(sheet.L, sheet.n, sheet.drop / sheet.L);
      dt = Math.max(0, tNow - t); parts.sheet += dt;
      if (l < bestD) { const more = (bestD - l) / shallowSpeed(s, g.paved(k)); dt += more; parts.shallow += more; }
    } else { dt = bestD / shallowSpeed(s, g.paved(k)); parts.shallow += dt; }
    const bi = best % N, bj = (best - bi) / N;
    x = (bi + 0.5) * dx; z = (bj + 0.5) * dx; t += dt; metres += bestD;
    points.push([x, z, t]);
  }
  return { points, seconds: t, metres, end, parts };
}

// The pond around cell k: the still water deeper than LEAF_POND_M joined to it (4 neighbours), its
// volume, and its outflow: the water moving out of it through the wet cells just outside, h (v . n) dx
// summed where it leaves. The outlet is where most leaves.
function pond(g, k0, seen) {
  const { N, dx } = g, stack = [k0], cells = [];
  seen[k0] = 1;
  const speed = (k) => Math.hypot(g.vel[2 * k], g.vel[2 * k + 1]);
  const inPond = (k) => g.depth[k] > LEAF_POND_M && speed(k) <= LEAF_STILL_M_PER_S;
  while (stack.length && cells.length < LEAF_POND_MAX_CELLS) {
    const k = stack.pop(); cells.push(k);
    const i = k % N, j = (k - i) / N;
    for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const n = nj * N + ni;
      if (!seen[n] && inPond(n)) { seen[n] = 1; stack.push(n); }
    }
  }
  let volume = 0, outflow = 0, outlet = -1, most = 0;
  for (const k of cells) {
    volume += g.depth[k] * dx * dx;
    const i = k % N, j = (k - i) / N;
    for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const n = nj * N + ni;
      if (seen[n] && inPond(n)) continue;
      if (!(g.depth[n] > LEAF_WET_M)) continue;
      const q = g.depth[n] * (g.vel[2 * n] * di + g.vel[2 * n + 1] * dj) * dx;   // out of the pond, m^3/s
      if (q > 0) { outflow += q; if (q > most) { most = q; outlet = n; } }
    }
  }
  return { volume, outflow, outlet, cells: cells.length };
}

// "5 h 40 min", "35 min", "2 days 3 h", "40 s".
export function tripTime(s) {
  if (!(s >= 0) || !Number.isFinite(s)) return '?';
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), mm = m % 60;
  if (h < 48) return mm ? `${h} h ${mm} min` : `${h} h`;
  const d = Math.floor(h / 24), hh = h % 24;
  return hh ? `${d} days ${hh} h` : `${d} days`;
}
