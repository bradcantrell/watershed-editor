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
//   V / Q, then on from the outlet (the pipes' flows out of it, decision 130). TR-55 takes a lake's travel time as zero (USDA SCS 1986, TR-55,
//   p. 3-4, "Reservoirs or lakes"), because its travel time is the flood wave's; a leaf rides the water
//   itself, which stays V / Q on average. A pond on a channel still filling (more coming in than going
//   out) holds the leaf while it fills to its rim, then V / Q full, and sends it on from where it
//   spills, if that is sooner (decision 131; pondWay); off the channels, or past LEAF_FILL_MAX_S, the
//   leaf stays.
// - Otherwise: down the steepest of the 8 neighbours on the ground with its pits filled
//   (model/fill.js, so every cell has a lower neighbour and the walk reaches an open edge), at TR-55's
//   speeds: sheet flow for the first TR55_SHEET_MAX_FT (eq. 3-3), then shallow concentrated flow
//   (Appendix F, the equations of Figure 3-1).
// - A dry hollow (cells the fill raises more than LEAF_HOLLOW_M, joined): on a channel (its largest
//   drainage area over LEAF_CHANNEL_M2) it fills from the base flow coming into it, R a (R the
//   steady recharge, SUB_START_RECHARGE_MM_PER_YR; decisions 81, 82), so the leaf waits its volume
//   over R a and goes on from where it spills; sheet flow ends there, as the water has gathered. Off
//   the channels it ends the trip: the water stays there until the hollow fills (Claude (hub),
//   decision 101: erosion's cell-scale lumps make shallow hollows in channels the spin-up has not yet
//   filled, and on a channel these fill and spill).
// - In the channel inside the cell (model/channel.js, decisions 112-114; part 4): on a channel cell
//   of the water's own field (g.chan) with water moving, one cell along the channel's direction at
//   the cell's own speed, not the bilinear velocity, which drifts off a channel one cell wide into
//   the dry cells beside it. The cell's speed is its flow over its water's cross-section, which is
//   the channel's below bankfull (its depth h = d dx / w over its width w) and the channel's and
//   the floodplain's together above. A channel cell is a pond only when its channel's depth, h, is
//   over LEAF_POND_M and its water still.
// - Just after the water's depth was set (a spun-up start, a saved file; g.velKnown false), the
//   water is at rest until it has run LEAF_KNOWN_AFTER_S: the walk does not start (end 'unknown'),
//   so still water just put down is not read as ponds with no way out.
// TR-55: Urban Hydrology for Small Watersheds, Technical Release 55, 2nd ed., June 1986, chapter 3
// (pp. 3-1 to 3-4) and Appendix F (p. F-1).
import { fillDepressions } from './fill.js';
import { PIPES } from './pipes.js';
import { SUB_START_RECHARGE_MM_PER_YR, SECONDS_PER_YEAR, WATER_MIN_FLOW_DEPTH_M } from './constants.js';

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
export const LEAF_KNOWN_AFTER_S = 600;     // s of water after the depth was set before its velocities are the water's own; chosen (2026-12-04, Doyles River's spun-up start at 1024: the main stem's card at 60 s still read no way out, at 600 s it reached the edge in 15 h 43 min)
export const LEAF_LOOP_VISITS = 6;        // steps the walk may take from one cell before it is caught in a loop (an eddy in a flood, a backwater against a dam, water carrying it back up to where the ground took it down): from then on that cell's way on is down the filled ground, which never comes back; chosen (half-cell steps along the water take 2 or 3 from a cell)
export const LEAF_NO_OUTFLOW_M3_PER_S = 1e-6;   // m^3/s; a pond with less outflow keeps the leaf; chosen
export const LEAF_LEVEL_M = 0.01;        // m; still water touching another only at a corner is the same pond if their surfaces are this level; chosen
export const LEAF_FILL_MAX_S = SECONDS_PER_YEAR;   // s; a filling pond on a channel that would take longer than this to fill and pass the leaf on keeps it (no way out); chosen (a year: past the longest shipped trips' 24 days by far, and past what a still of the water can say)

// Manning's n for sheet flow at cell k (TR-55 Table 3-1) from what grows there: coverA the plant
// model's cover (4 per cell: cove, oak-pine, meadow, riparian), coverW its wetland, use its land use
// (>= 1 managed), lc the NLCD classes (null on made-up ground). The mapping is chosen.
export function sheetNAt(coverA, coverW, use, lc, k) {
  const n = TR55_SHEET_N;
  if (lc) { const c = lc[k]; if (c === 22 || c === 23 || c === 24) return n.smooth; if (c === 82) return n.cultivatedLow; }   // NLCD developed (paved and built ground); cultivated crops
  const a = coverA[4 * k], b = coverA[4 * k + 1], m = coverA[4 * k + 2], r = coverA[4 * k + 3], w = coverW[k];
  if (a + b + m + r + w < 0.05) return n.fallow;   // bare ground
  if (use[k] >= 1) return n.shortGrass;            // kept as pasture: grazed, short
  const top = Math.max(a, b, m, r, w);
  return top === a || top === r ? n.woodsDense : top === b ? n.woodsLight : n.denseGrass;   // cove and streamside: dense underbrush; oak-pine: light; meadow and wetland: dense grasses
}
// NLCD developed, medium and high intensity, counts as paved (TR-55 Appendix F).
export const pavedAt = (lc, k) => !!lc && (lc[k] === 23 || lc[k] === 24);

// The dry hollows (decision 101): of[k] the hollow cell k is in (-1: none), and for each its volume
// (m^3), largest drainage area (m^2), whether it is on a channel, and the time it takes to fill from
// the base flow coming in (s; Infinity off the channels). Cells joined by any of their 8 neighbours.
export function dryHollows(g) {
  const { N, dx } = g, n = N * N, of = new Int32Array(n).fill(-1), list = [];
  const R = SUB_START_RECHARGE_MM_PER_YR / 1000 / SECONDS_PER_YEAR;   // m/s
  const isHollow = (k) => g.filled[k] - g.ground[k] > LEAF_HOLLOW_M && !(g.depth[k] > LEAF_WET_M);
  const stack = [];
  for (let k0 = 0; k0 < n; k0++) {
    if (of[k0] >= 0 || !isHollow(k0)) continue;
    const id = list.length;
    let volume = 0, maxArea = 0;
    of[k0] = id; stack.push(k0);
    while (stack.length) {
      const k = stack.pop(), i = k % N, j = (k - i) / N;
      volume += (g.filled[k] - g.ground[k]) * dx * dx; if (g.area[k] > maxArea) maxArea = g.area[k];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const m = nj * N + ni;
        if (of[m] < 0 && isHollow(m)) { of[m] = id; stack.push(m); }
      }
    }
    const onChannel = maxArea >= LEAF_CHANNEL_M2;
    list.push({ volume, maxArea, onChannel, wait: onChannel ? volume / (R * maxArea) : Infinity });
  }
  return { of, list };
}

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

// The streams where a scene gives its rivers' lines (decision 137): their cells' own drainage area
// and way down, and off them what drains to a cell without crossing a line. The averaged ground's
// network runs beside a river's line, with the river's drainage on a cell that carries nothing and a
// gully's on one beside the river (open item 58). lines: { area (m^2, over 0 on a line's cells), way
// (the pipe's index down the line, -1 none), offMap (offMapArea) }. A line cell's area is the line's
// own, but where the map drains under LINE_FED_SHARE of it there and it does not come from beyond
// the edge: a cell a larger river only clips, or a side channel, which NHD gives the whole river's
// area. There it is what the map drains to it: the slopes and side streams down to the lines, summed
// down the lines' ways. Returns { area, next, beyond, aside } a cell, next -1 at an end, beyond 1
// where over LINE_BEYOND_SHARE of the river's area comes in over the map's edge, aside 1 on those cells
// clipped or beside a river (their water may be the river's, so it is not set against normal).
export const LINE_FED_SHARE = 0.5;      // of a line's drainage area; chosen (the least the card calls "about normal": a river the map feeds less than wholly keeps its own area)
export const LINE_BEYOND_SHARE = 0.1;   // of a line's drainage area; chosen
export function streamsWithLines(rec, lines, N, dx) {
  const n = N * N, area = new Float32Array(n).fill(dx * dx), next = Int32Array.from(rec), inflow = new Int32Array(n), queue = new Int32Array(n);
  for (let k = 0; k < n; k++) if (lines.area[k] > 0) {
    const p = PIPES[lines.way[k]], i = k % N + (p?.ox ?? 0), j = Math.floor(k / N) + (p?.oy ?? 0);
    next[k] = p && i >= 0 && j >= 0 && i < N && j < N ? j * N + i : -1;
  } else if (rec[k] >= 0) inflow[rec[k]]++;
  let head = 0, tail = 0;
  for (let k = 0; k < n; k++) if (!inflow[k]) queue[tail++] = k;
  while (head < tail) { const k = queue[head++]; if (lines.area[k] > 0 || rec[k] < 0) continue; area[rec[k]] += area[k]; if (--inflow[rec[k]] === 0) queue[tail++] = rec[k]; }
  // Down the lines: area holds what drains to each line cell from beside it.
  const into = new Uint8Array(n), beyond = new Uint8Array(n), aside = new Uint8Array(n), stack = [], onLine = (k) => k >= 0 && lines.area[k] > 0;
  for (let k = 0; k < n; k++) if (onLine(k) && onLine(next[k])) into[next[k]]++;
  for (let k = 0; k < n; k++) if (onLine(k) && !into[k]) stack.push(k);
  while (stack.length) { const k = stack.pop(), m = next[k]; if (!onLine(m)) continue; area[m] += area[k]; if (!--into[m]) stack.push(m); }
  for (let k = 0; k < n; k++) if (onLine(k)) {
    beyond[k] = lines.offMap[k] > LINE_BEYOND_SHARE * lines.area[k] ? 1 : 0;
    if (beyond[k] || area[k] >= LINE_FED_SHARE * lines.area[k]) area[k] = lines.area[k]; else aside[k] = 1;
  }
  return { area, next, beyond, aside };
}
// The part of each line cell's drainage area (m^2) whose streams come in over the map's edge: at the
// edge (LINE_EDGE_CELLS), a line cell with under LINE_FED_SHARE of its area on the lines running into it
// brings the rest from beyond, and it is summed down the lines. (Not only where nothing runs into it: the
// James comes back onto the overview at a cell where a brook of 5 km^2 joins it; decision 140.) The map gives such a river no water, so its flow
// is not set against normal where this is over a tenth (streamsWithLines). A river that leaves the map and
// comes back counts too: its water left with it.
const LINE_EDGE_CELLS = 1;   // cells from the outermost in which a line may have come in over the edge; chosen
export function offMapArea(lines, N) {
  const n = N * N, off = new Float32Array(n), into = new Uint8Array(n), fed = new Float32Array(n), stack = [];
  const next = (k) => { const p = PIPES[lines.way[k]]; if (!p) return -1; const i = k % N + p.ox, j = Math.floor(k / N) + p.oy; return i >= 0 && j >= 0 && i < N && j < N && lines.area[j * N + i] > 0 ? j * N + i : -1; };
  for (let k = 0; k < n; k++) if (lines.area[k] > 0) { const m = next(k); if (m >= 0) { into[m]++; fed[m] += lines.area[k]; } }
  for (let k = 0; k < n; k++) if (lines.area[k] > 0) {
    const i = k % N, j = (k - i) / N;
    if (Math.min(i, j, N - 1 - i, N - 1 - j) <= LINE_EDGE_CELLS && fed[k] < LINE_FED_SHARE * lines.area[k]) off[k] = lines.area[k] - fed[k];
    if (!into[k]) stack.push(k);
  }
  while (stack.length) { const k = stack.pop(), m = next(k); if (m < 0) continue; off[m] += off[k]; if (!--into[m]) stack.push(m); }
  for (let k = 0; k < n; k++) if (lines.area[k] > 0) off[k] = Math.min(off[k], lines.area[k]);
  return off;
}

// The walk. g: { N, dx, ground (m), filled (filledGround), area (drainageArea's), depth (m), vel (Float32Array of x, z speed
// pairs, m/s), open: { north, south, west, east }, sheetN(k) -> Manning's n at cell k, paved(k) -> bool }.
// start: [x, z] in metres. Returns { points: [[x, z, t]], seconds, metres, end, parts }, end one of
// 'edge' (left the map), 'pond' (a pond with no way out: no outflow and not filling on a channel, or a fill past LEAF_FILL_MAX_S), 'hollow' (a dry hollow off the channels),
// 'cap' (too long), 'unknown' (g.velKnown false). g.hollows (dryHollows(g)) is worked out if not
// given. g.chan (optional): the channel field, as Channel.readField gives it.
export function walkLeaf(g, start) {
  if (g.velKnown === false) return { points: [[start[0], start[1], 0]], seconds: 0, metres: 0, end: 'unknown', parts: { sheet: 0, shallow: 0, water: 0, pond: 0, hollow: 0, fill: 0 } };
  const H = g.hollows ?? dryHollows(g), waited = new Uint8Array(H.list.length);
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
  const ch = g.chan, inChan = (k) => !!ch && ch.on[k] > 0 && ch.width[k] > 0;
  const channel = (k) => g.area[k] >= LEAF_CHANNEL_M2 || inChan(k);
  const standing = (k) => standingDepth(g, k);
  const wet = (k) => channel(k) && g.depth[k] > LEAF_WET_M && speedAt(k) > LEAF_STILL_M_PER_S;
  const pondy = (k) => standing(k) > LEAF_POND_M && speedAt(k) <= LEAF_STILL_M_PER_S;

  let [x, z] = start, t = 0, metres = 0, end = 'cap', sheetLeft = TR55_SHEET_MAX_FT * FT, sheet = null;
  const parts = { sheet: 0, shallow: 0, water: 0, pond: 0, hollow: 0, fill: 0 };   // fill: waiting in a filling pond (pondWay)
  const points = [[x, z, 0]];
  const seenPond = new Uint8Array(N * N), visits = new Uint8Array(N * N), outletOf = new Map();
  for (let step = 0; step < LEAF_MAX_STEPS; step++) {
    if (offOpen(x, z)) { end = 'edge'; break; }
    const [i, j] = cellOf(x, z), k = idx(i, j);
    // Caught in a loop: the water's own way is left for the filled ground's here (LEAF_LOOP_VISITS).
    let stuck = visits[k] > LEAF_LOOP_VISITS;
    if (visits[k] < 255) visits[k]++;
    const [vx, vz] = wet(k) && !stuck ? velAt(x, z) : [0, 0], v = Math.hypot(vx, vz);
    // Where the water's flows meet head on (a backwater against the current) the velocity between
    // cells is nothing: down the filled ground from there too.
    if (wet(k) && !stuck && !(v > 1e-6)) stuck = true;
    if (wet(k) && !stuck && inChan(k)) {
      // In the channel inside the cell: one cell along the channel, at the cell's own speed.
      sheet = null; sheetLeft = 0;
      const p = PIPES[ch.dir[k]], L = (p.ox && p.oy ? Math.SQRT2 : 1) * dx, dt = L / speedAt(k);
      x = (i + p.ox + 0.5) * dx; z = (j + p.oy + 0.5) * dx; t += dt; metres += L; parts.water += dt;
      points.push([x, z, t]);
      continue;
    }
    if (wet(k) && !stuck) {
      // Carried by the water: half a cell along the live velocity.
      sheet = null; sheetLeft = 0;
      const dt = 0.5 * dx / v;
      x += vx * dt; z += vz * dt; t += dt; metres += 0.5 * dx; parts.water += dt;
      points.push([x, z, t]);
      continue;
    }
    if (pondy(k) && !stuck) {
      // A pond: its volume over its outflow, then on from the outlet. Carried back into a pond it
      // has crossed, the leaf goes on from the outlet again (its time there is counted once).
      let dt = 0, outlet, part = 'pond';
      if (seenPond[k]) {
        outlet = outletOf.get(k);
        if (outlet === undefined) { end = 'pond'; break; }   // a pond with no way out
      } else {
        const w = pondWay(pond(g, k, seenPond));
        if (!w) { end = 'pond'; break; }
        for (const c of w.list) outletOf.set(c, w.outlet);
        dt = w.dt; outlet = w.outlet; if (w.filling) part = 'fill';
      }
      if (outlet === -1) { t += dt; parts[part] += dt; end = 'edge'; points.push([x, z, t]); break; }   // most of the pond leaves off the map
      const oi = outlet % N, oj = (outlet - oi) / N;
      const nx = (oi + 0.5) * dx, nz = (oj + 0.5) * dx;
      metres += Math.hypot(nx - x, nz - z); x = nx; z = nz; t += dt; parts[part] += dt;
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
    // A dry hollow, here or just ahead: off the channels the water stays there until it fills; on a
    // channel the leaf waits while it fills from the base flow, once, and goes on (sheet flow ends).
    const h = H.of[k] >= 0 ? H.of[k] : H.of[best];
    if (h >= 0 && !waited[h]) {
      const hl = H.list[h];
      if (!hl.onChannel) {
        if (H.of[k] < 0) { const bi = best % N, bj = (best - bi) / N; x = (bi + 0.5) * dx; z = (bj + 0.5) * dx; metres += bestD; points.push([x, z, t]); }
        end = 'hollow'; break;
      }
      waited[h] = 1; t += hl.wait; parts.hollow += hl.wait; sheetLeft = 0; sheet = null;
      points.push([x, z, t]);
    }
    const s = Math.max((g.ground[k] - g.ground[best]) / bestD, bestS, LEAF_MIN_SLOPE);
    let dt;
    if (channel(k)) sheetLeft = 0;   // sheet flow ends where the water reaches a channel
    if (stuck && g.depth[k] > LEAF_WET_M) {
      // Out of a loop through water: down the filled ground, at the water's speed here.
      sheetLeft = 0; sheet = null;
      dt = bestD / Math.max(speedAt(k), LEAF_STILL_M_PER_S); parts.water += dt;
    } else if (sheetLeft > 0) {
      // Sheet flow: TR-55 eq. 3-3 over the stretch so far, its slope the stretch's mean.
      sheet ??= { L: 0, drop: 0, done: 0, n: g.sheetN(k) };
      const l = Math.min(bestD, sheetLeft);
      sheet.L += l; sheet.drop += s * l; sheetLeft -= l;
      dt = Math.max(0, sheetSeconds(sheet.L, sheet.n, sheet.drop / sheet.L) - sheet.done); sheet.done += dt; parts.sheet += dt;
      if (l < bestD) { const more = (bestD - l) / shallowSpeed(s, g.paved(k)); dt += more; parts.shallow += more; }
    } else { dt = bestD / shallowSpeed(s, g.paved(k)); parts.shallow += dt; }
    const bi = best % N, bj = (best - bi) / N;
    x = (bi + 0.5) * dx; z = (bj + 0.5) * dx; t += dt; metres += bestD;
    points.push([x, z, t]);
  }
  return { points, seconds: t, metres, end, parts };
}

// Every cell's time to the map's edge (s; Infinity where the water has no way out: a dry hollow off
// the channels, a pond with no outflow that is not filling on a channel; pondWay), by the walk's rules along the D8 receivers (g.rec,
// drainageArea's). A dry hollow on a channel adds its wait once, at the cell where the path leaves it:
// the stretch after the sheet flow is summed downstream once for all cells (each cell's step plus its
// receiver's time), then each cell adds its own sheet flow over its first TR55_SHEET_MAX_FT. On dry
// ground this is the walk's time exactly (the walk's dry steps follow the same receivers); where
// water moves in a channel the step is the D8 step at the cell's live speed, where the walk follows
// the velocity itself, so the two differ a little there. Stage 4 part 2. In the channel inside the
// cell (g.chan, optional; the sub-grid channel's part 4) the step follows the channel's direction at
// the cell's own speed, as the walk, so along a channel the two agree; and a channel cell is a pond
// by its channel's depth.
export function edgeTimes(g) {
  const { N, dx, rec } = g, n = N * N;
  const speedAt = (k) => Math.hypot(g.vel[2 * k], g.vel[2 * k + 1]);
  const ch = g.chan, inChan = (k) => !!ch && ch.on[k] > 0 && ch.width[k] > 0;
  const channel = (k) => g.area[k] >= LEAF_CHANNEL_M2 || inChan(k);
  const wet = (k) => channel(k) && g.depth[k] > LEAF_WET_M && speedAt(k) > LEAF_STILL_M_PER_S;
  const pondy = (k) => standingDepth(g, k) > LEAF_POND_M && speedAt(k) <= LEAF_STILL_M_PER_S;
  // In the channel inside the cell, as the walk: the next cell along the channel's direction (the
  // D8 receiver where that leads off the map through a closed edge).
  const chanNext = (k) => {
    const p = PIPES[ch.dir[k]], i = k % N + p.ox, j = (k - k % N) / N + p.oy;
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
  };
  const onOpen = (k) => { const i = k % N, j = (k - i) / N; return (g.open.west && i === 0) || (g.open.east && i === N - 1) || (g.open.north && j === 0) || (g.open.south && j === N - 1); };
  const H = g.hollows ?? dryHollows(g), hOf = H.of;
  const diag = dx * Math.SQRT2, dist = (k, m) => { const o = m - k; return o === 1 || o === -1 || o === N || o === -N ? dx : diag; };   // m is one of k's 8 neighbours
  const slope = (k, m, d) => Math.max((g.ground[k] - g.ground[m]) / d, (g.filled[k] - g.filled[m]) / d, LEAF_MIN_SLOPE);
  // Ponds: each still pool once, its V / Q and its outlet.
  const pondOf = new Int32Array(n).fill(-1), ponds = [], seen = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    if (seen[k] || !pondy(k)) continue;
    const p = pond(g, k, seen), id = ponds.length;
    for (const c of p.list) pondOf[c] = id;
    ponds.push(pondWay(p));
  }
  // Each cell's next cell and step time after the sheet flow (-1: the edge; -2: no way out); and for
  // the sheet flow, each dry cell's step length, slope and shallow speed, and whether sheet flow
  // stops there (SHEET_STOP: the edge, moving water, a pond, a channel) or the way on is blocked.
  const next = new Int32Array(n), step = new Float64Array(n), how = new Uint8Array(n), dA = new Float32Array(n), sA = new Float32Array(n), vA = new Float32Array(n);
  const SHEET_STOP = 1, BLOCKED = 2;
  for (let k = 0; k < n; k++) {
    if (onOpen(k)) { next[k] = -1; how[k] = SHEET_STOP; continue; }
    if (wet(k) && inChan(k)) {
      how[k] = SHEET_STOP; let m = chanNext(k);
      if (m < 0) m = rec[k];
      if (m < 0) { next[k] = -2; continue; }
      next[k] = m; step[k] = dist(k, m) / speedAt(k); continue;
    }
    if (wet(k)) { how[k] = SHEET_STOP; const m = rec[k]; if (m < 0) { next[k] = -2; continue; } next[k] = m; step[k] = dist(k, m) / speedAt(k); continue; }
    if (pondOf[k] >= 0) { how[k] = SHEET_STOP; const p = ponds[pondOf[k]]; if (!p) { next[k] = -2; continue; } next[k] = p.outlet; step[k] = p.dt; continue; }
    if (channel(k)) how[k] = SHEET_STOP;
    const m = rec[k], hk = hOf[k], hm = m >= 0 ? hOf[m] : -1;
    if (hk >= 0) how[k] = SHEET_STOP;   // sheet flow ends in a hollow on a channel (off one, the trip ends)
    if (m < 0 || (hk >= 0 && !H.list[hk].onChannel) || (hm >= 0 && hm !== hk && !H.list[hm].onChannel)) { next[k] = -2; how[k] |= BLOCKED; continue; }
    const d = dist(k, m), s = slope(k, m, d), v = shallowSpeed(s, g.paved(k));
    next[k] = m; step[k] = d / v + (hk >= 0 && hm !== hk ? H.list[hk].wait : 0); dA[k] = d; sA[k] = s; vA[k] = v;
  }
  // Loops (a pond's outlet whose own way leads back into it): as the walk (LEAF_LOOP_VISITS), a cell
  // caught in one takes the filled ground's way down instead, which never comes back (its receivers
  // fall all the way to the edge): first the loop's cells outside ponds, then, where the filled
  // ground leads back into the pond too, its pond cells (their V / Q still counted). Each round turns
  // at least one cell of every loop, and a way made of the filled ground's steps alone cannot loop.
  const toRec = (c) => {
    const m = rec[c]; downRec[c] = 1;
    if (m < 0) { next[c] = -2; return; }
    const d = dist(c, m), wait = pondOf[c] >= 0 ? ponds[pondOf[c]].dt : 0;
    next[c] = m; step[c] = wait + (g.depth[c] > LEAF_WET_M ? d / Math.max(speedAt(c), LEAF_STILL_M_PER_S) : d / shallowSpeed(slope(c, m, d), g.paved(c)));
  };
  const downRec = new Uint8Array(n), mark = new Int32Array(n);
  for (let round = 1; ; round++) {
    const loops = [];
    mark.fill(0);
    for (let k0 = 0; k0 < n; k0++) {
      if (mark[k0]) continue;
      let k = k0;
      while (k >= 0 && !mark[k]) { mark[k] = -round - k0 - 1; k = next[k]; }   // this walk's own mark
      if (k >= 0 && mark[k] === -round - k0 - 1) { const loop = [k]; for (let c = next[k]; c !== k; c = next[c]) loop.push(c); loops.push(loop); }
      for (let c = k0; c >= 0 && mark[c] === -round - k0 - 1; c = next[c]) mark[c] = 1;
    }
    if (!loops.length) break;
    for (const loop of loops) {
      let turn = loop.filter((c) => pondOf[c] < 0 && !downRec[c]);
      if (!turn.length) turn = loop.filter((c) => !downRec[c]);
      if (!turn.length) throw new Error(`edgeTimes: a loop of the filled ground's own steps at cell ${loop[0]}`);
      for (const c of turn) toRec(c);
    }
  }
  // Summed downstream: follow each unvisited chain to a known time, then unwind it.
  const A = new Float64Array(n), state = new Uint8Array(n), chain = new Int32Array(n);   // state 0 new, 1 on the chain, 2 done
  for (let k0 = 0; k0 < n; k0++) {
    if (state[k0] === 2) continue;
    let len = 0, k = k0, base;
    for (;;) {
      if (next[k] === -1) { A[k] = step[k]; state[k] = 2; base = step[k]; break; }   // step: 0 on an open edge, the V / Q of a pond that leaves off the map
      if (next[k] === -2) { A[k] = Infinity; state[k] = 2; base = Infinity; break; }
      if (state[k] === 2) { base = A[k]; break; }
      if (state[k] === 1) throw new Error(`edgeTimes: a loop left at cell ${k}`);   // the rounds above turned every loop
      state[k] = 1; chain[len++] = k; k = next[k];
    }
    for (let q = len - 1; q >= 0; q--) { const c = chain[q]; base = base === Infinity ? Infinity : base + step[c]; A[c] = base; state[c] = 2; }
  }
  // Each cell's own sheet flow first, as the walk: on dry hillside cells, over its first 300 ft.
  // sheetSeconds(L, n, drop / L) as K n^0.8 L^1.2 / drop^0.4 (every step's slope is at least
  // LEAF_MIN_SLOPE, so the mean is too).
  // L^1.2 from a table: before the last (cut) step, L is a whole number of straight and diagonal steps.
  const T = new Float32Array(n), sheetMax = TR55_SHEET_MAX_FT * FT, K = 3600 * 0.007 / (Math.sqrt(LEAF_P2_IN) * Math.pow(FT, 0.8));
  const W = Math.ceil(sheetMax / dx) + 2, L12 = new Float64Array(W * W);
  for (let a = 0; a < W; a++) for (let b = 0; b < W; b++) L12[a * W + b] = Math.pow(a * dx + b * diag, 1.2);
  for (let k0 = 0; k0 < n; k0++) {
    if (how[k0] & SHEET_STOP) { T[k0] = A[k0]; continue; }
    if (how[k0] & BLOCKED) { T[k0] = Infinity; continue; }
    const kn = K * Math.pow(g.sheetN(k0), 0.8);
    let k = k0, t = 0, left = sheetMax, L = 0, drop = 0, out, a = 0, b = 0;
    for (;;) {
      if ((how[k] & SHEET_STOP) || left <= 0) { out = t + A[k]; break; }
      if (how[k] & BLOCKED) { out = Infinity; break; }
      const d = dA[k], s = sA[k];
      let l, Lp;
      if (d < left) { l = d; if (d > dx * 1.2) b++; else a++; Lp = L12[a * W + b]; } else { l = left; Lp = Math.pow(L + l, 1.2); }
      L += l; drop += s * l; left -= l;
      let dt = kn * Lp / Math.pow(drop, 0.4) - t;
      if (dt < 0) dt = 0;
      if (l < d) dt += (d - l) / vA[k];
      t += dt; k = rec[k];
    }
    T[k0] = out;
  }
  return T;
}

// Strahler's stream order (Strahler 1957, Transactions of the American Geophysical Union 38,
// 913-920) on the D8 network (rec, area from drainageArea) above `threshold` m^2: a stream with no
// stream above it is order 1; where two of the same order meet, the order goes up by one; else it
// keeps the highest that flows in. 0 off the network. One pass in topological order.
export function strahler(rec, area, N, threshold = LEAF_CHANNEL_M2) {
  const n = N * N, order = new Uint8Array(n), inflow = new Int32Array(n), maxIn = new Uint8Array(n), nMax = new Uint8Array(n);
  for (let k = 0; k < n; k++) { const r = rec[k]; if (area[k] >= threshold && r >= 0 && area[r] >= threshold) inflow[r]++; }
  const queue = new Int32Array(n); let head = 0, tail = 0;
  for (let k = 0; k < n; k++) if (area[k] >= threshold && !inflow[k]) queue[tail++] = k;
  while (head < tail) {
    const k = queue[head++];
    order[k] = maxIn[k] === 0 ? 1 : nMax[k] >= 2 ? Math.min(255, maxIn[k] + 1) : maxIn[k];
    const r = rec[k];
    if (r < 0 || area[r] < threshold) continue;
    if (order[k] > maxIn[r]) { maxIn[r] = order[k]; nMax[r] = 1; } else if (order[k] === maxIn[r]) nMax[r]++;
    if (--inflow[r] === 0) queue[tail++] = r;
  }
  return order;
}

// The pond around cell k: the still water deeper than LEAF_POND_M joined to it (8 neighbours, as the
// water's pipes), its volume, and its outflow (below). The outlet is where most leaves.
// The water's depth where it stands at cell k: in a channel cell of g.chan, the channel's
// (model/water.js, A10, A13: the cell's water fills the channel, w wide and its bed hb deep, first);
// elsewhere the cell's depth.
function standingDepth(g, k) {
  const ch = g.chan;
  if (!ch || !(ch.on[k] > 0) || !(ch.width[k] > 0)) return g.depth[k];
  const w = ch.width[k], hb = ch.bedDepth[k], d = g.depth[k], full = w * hb / g.dx;
  return d <= full ? d * g.dx / w : hb + d - full;
}

// For checks: the pond around cell k (its cells as list), or null where k is not still pond water.
export function pondAround(g, k) {
  const st = standingDepth(g, k), v = Math.hypot(g.vel[2 * k], g.vel[2 * k + 1]);
  return st > LEAF_POND_M && v <= LEAF_STILL_M_PER_S ? pond(g, k, new Uint8Array(g.N * g.N)) : null;
}
function pond(g, k0, seen) {
  const { N, dx } = g, stack = [k0], cells = [];
  seen[k0] = 1;
  const speed = (k) => Math.hypot(g.vel[2 * k], g.vel[2 * k + 1]);
  const inPond = (k) => standingDepth(g, k) > LEAF_POND_M && speed(k) <= LEAF_STILL_M_PER_S;
  // Across a corner only where the water passes (model/water.js: its diagonal pipe joins the two cells
  // whatever stands at the other corners) and the two surfaces are level: two pools either side of a
  // diagonal line of dam cells at different levels stay two ponds.
  const joins = (k, n, diag) => {
    if (!diag) return true;
    const ek = waterSurface(g, k), en = waterSurface(g, n);
    return Math.max(ek, en) - Math.max(g.ground[k], g.ground[n]) > WATER_MIN_FLOW_DEPTH_M && Math.abs(ek - en) <= LEAF_LEVEL_M;
  };
  while (stack.length && cells.length < LEAF_POND_MAX_CELLS) {
    const k = stack.pop(); cells.push(k);
    const i = k % N, j = (k - i) / N;
    for (const p of PIPES) {
      const ni = i + p.ox, nj = j + p.oy;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const n = nj * N + ni;
      if (!seen[n] && inPond(n) && joins(k, n, p.diag)) { seen[n] = 1; stack.push(n); }
    }
  }
  const inP = new Set(cells);
  // The outflow: with the pipes' own flows (g.flux, m^3/s in PIPES' order: { i } 8 a cell as
  // Water.readFlux gives them, or { a, d } the axis and diagonal pipes 4 a cell, as the snapshot's
  // fluxA and fluxD), what the pond's cells send through their 8 pipes to each cell outside it less
  // what that cell sends back in, where more goes out than comes back (water passing to and fro with
  // the shallow cells around a pond is not its outflow: 0.62 m^3/s counted one way out of a built
  // dam's pond passing 0.48 to 0.50), and off the map through an open edge (toEdge: the most leaves
  // there). Without them (checks that make up
  // their water from velocities alone), the water moving out through the wet cells on its 4 sides,
  // h (v . n) dx summed where it leaves: on the shipped scenes that is 0 to hundreds of times the
  // pipes' flows (open item 44).
  const F = g.flux, fq = !F ? null : F.i ? (k, pk) => F.i[8 * k + pk] : (k, pk) => (pk < 4 ? F.a[4 * k + pk] : F.d[4 * k + pk - 4]);
  let volume = 0, outflow = 0, outlet = -1, most = 0, toEdge = false, offMap = 0;
  const net = new Map();   // each cell outside: the pipes' flow into it from the pond less its flow back in
  for (const k of cells) {
    volume += g.depth[k] * dx * dx;
    const i = k % N, j = (k - i) / N;
    for (let pk = 0; pk < 8; pk++) {
      const p = PIPES[pk], ni = i + p.ox, nj = j + p.oy;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) {
        // Off the map through an open edge (every edge the pipe crosses open, as model/water.js).
        const xs = ni < 0 ? g.open.west : ni >= N ? g.open.east : true, ys = nj < 0 ? g.open.north : nj >= N ? g.open.south : true;
        if (fq && xs && ys) offMap += fq(k, pk);
        continue;
      }
      const n = nj * N + ni;
      if (inP.has(n)) continue;
      if (fq) { net.set(n, (net.get(n) ?? 0) + fq(k, pk) - fq(n, p.opp)); continue; }
      if (p.diag || !(g.depth[n] > LEAF_WET_M)) continue;
      const q = g.depth[n] * (g.vel[2 * n] * p.ox + g.vel[2 * n + 1] * p.oy) * dx;   // out of the pond, m^3/s
      if (q > 0) { outflow += q; if (q > most) { most = q; outlet = n; } }
    }
  }
  let inflow = 0;   // m^3/s into the pond from the cells around it (the nets the other way)
  for (const [n, q] of net) if (q > 0) { outflow += q; if (q > most) { most = q; outlet = n; } } else inflow -= q;
  if (offMap > 0) { outflow += offMap; if (offMap > most) { most = offMap; outlet = -1; toEdge = true; } }
  const ch = g.chan, onChannel = cells.some((k) => g.area[k] >= LEAF_CHANNEL_M2 || (!!ch && ch.on[k] > 0 && ch.width[k] > 0));
  const spill = onChannel && inflow > outflow ? spillOf(g, cells) : null;
  return { volume, outflow, inflow, outlet, toEdge, onChannel, spill, cells: cells.length, list: cells };
}

// Where a pond will spill as it fills, by the water's own pipes (model/water.js): the water rises
// from the pond outwards, the lowest way first, through each of the 8 pipes once its surface is over
// the pipe's sill, the higher of the two cells' ground, or along a channel link (a channel running
// along the pipe into a channel cell, or the next cell's back into this one) the higher of their
// channel beds. It spills into the first cell reached whose own bottom (its ground, or its channel's
// bed) is lower than the highest sill passed, the rim (the far side of it), or off the map through an
// open edge; the rim starts at the pond's own bottom, so a lower cell beside it is spilled into at once. Returns the rim (m), the water still needed to fill to
// it (m^3: over the cells inside, what each holds at the rim less what it holds now, in a channel
// cell its channel first, as model/water.js), and the cell it spills into (toEdge: off the map); null
// past LEAF_POND_MAX_CELLS. Of equal sills the lower cell beyond goes first (where the water goes),
// then the lower cell index, so the walk and the field find the same rim.
function spillOf(g, cells) {
  const { N, dx } = g, ground = g.ground, open = g.open, ch = g.chan;
  const on = (k) => !!ch && ch.on[k] > 0 && ch.width[k] > 0;
  const bottom = (k) => on(k) ? ground[k] - ch.bedDepth[k] : ground[k];
  const holds = (k, level) => {   // m^3 a cell holds with its surface at level
    if (!on(k)) return Math.max(0, level - ground[k]) * dx * dx;
    const hb = ch.bedDepth[k], w = ch.width[k], b = ground[k] - hb;
    return level <= b ? 0 : level <= ground[k] ? (level - b) * w * dx : hb * w * dx + (level - ground[k]) * dx * dx;
  };
  // A binary heap of [sill, bottom, cell, from] (cell -1: off the map from cell `from`, its bottom
  // -Infinity), lowest sill first, then lowest bottom, then lowest cells.
  const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && (a[2] < b[2] || (a[2] === b[2] && a[3] < b[3])))));
  const heap = [];
  const push = (e) => { let i = heap.length; heap.push(e); while (i > 0) { const pi = (i - 1) >> 1; if (!less(e, heap[pi])) break; heap[i] = heap[pi]; i = pi; } heap[i] = e; };
  const pop = () => {
    const top = heap[0], last = heap.pop(), L = heap.length;
    if (L) { let i = 0; for (;;) { let m = 2 * i + 1; if (m >= L) break; if (m + 1 < L && less(heap[m + 1], heap[m])) m++; if (!less(heap[m], last)) break; heap[i] = heap[m]; i = m; } heap[i] = last; }
    return top;
  };
  const done = new Set(cells), inside = [];
  const around = (k) => {
    const i = k % N, j = (k - i) / N;
    for (let pk = 0; pk < 8; pk++) {
      const p = PIPES[pk], ni = i + p.ox, nj = j + p.oy;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) {
        const xs = ni < 0 ? open.west : ni >= N ? open.east : true, ys = nj < 0 ? open.north : nj >= N ? open.south : true;
        if (xs && ys) push([on(k) && ch.dir[k] === pk ? bottom(k) : ground[k], -Infinity, -1, k]);
        continue;
      }
      const m = nj * N + ni;
      if (done.has(m)) continue;
      const link = on(k) && on(m) && (ch.dir[k] === pk || ch.dir[m] === p.opp);
      push([link ? Math.max(bottom(k), bottom(m)) : Math.max(ground[k], ground[m]), bottom(m), m, k]);
    }
  };
  for (const k of cells) around(k);
  let rim = -Infinity, into = -1, toEdge = false;
  for (const k of cells) rim = Math.max(rim, bottom(k));
  while (heap.length) {
    if (done.size > LEAF_POND_MAX_CELLS) return null;
    const [sill, , c, from] = pop();
    if (c < 0) { rim = Math.max(rim, sill); into = from; toEdge = true; break; }
    if (done.has(c)) continue;
    if (bottom(c) < rim) { into = c; break; }
    rim = Math.max(rim, sill);
    done.add(c); inside.push(c); around(c);
  }
  if (into < 0) return null;
  let need = 0;
  for (const c of cells) need += Math.max(0, holds(c, rim) - g.depth[c] * dx * dx);
  for (const c of inside) if (c !== into) need += Math.max(0, holds(c, rim) - g.depth[c] * dx * dx);
  return { rim, need, into, toEdge };
}

// The way on from a pond (pond's result; null: none): its V / Q to its outlet; or, filling on a
// channel (more comes in than goes out), held while it fills to its rim from the water coming in
// less what goes out, (V_rim - V) / (I - Q), then V_rim / I passing through it full (the full pond's
// V / Q, so the time does not jump as it fills), and on from where it spills (filling: true),
// whichever is sooner (the hold only if it is within LEAF_FILL_MAX_S). Decision 131.
function pondWay(p) {
  const out = p.outflow > LEAF_NO_OUTFLOW_M3_PER_S && (p.outlet >= 0 || p.toEdge) ? p.volume / p.outflow : Infinity;
  const s = p.spill, held = s ? s.need / (p.inflow - p.outflow) + (p.volume + s.need) / p.inflow : Infinity;
  if (held < out && held <= LEAF_FILL_MAX_S) return { dt: held, outlet: s.toEdge ? -1 : s.into, filling: true, list: p.list };
  return out < Infinity ? { dt: out, outlet: p.toEdge ? -1 : p.outlet, filling: false, list: p.list } : null;
}
// The water's surface at cell k as the water model has it: in a channel cell the channel's bed plus
// the water in it, elsewhere the ground plus the depth.
function waterSurface(g, k) {
  const ch = g.chan, on = ch && ch.on[k] > 0 && ch.width[k] > 0;
  return (on ? g.ground[k] - ch.bedDepth[k] : g.ground[k]) + standingDepth(g, k);
}

// The stream card (stage 4 part 3): what a stream at cell k0 is doing. The cell snaps to the nearest
// channel cell within CARD_SNAP_CELLS (the larger drainage on a tie); null if there is none. Then:
// its drainage area and Strahler order (g.area, g.order), its name (names[k], or "tributary of" the
// first named cell down the D8 channel), the flow across the stream (flowAcross, m^3/s), the
// speed where it carries the most, and the leaf's trip from it.
export const CARD_SNAP_CELLS = 3;     // cells; a click this near a stream shows its card; chosen
export const CARD_ACROSS_CELLS = 10;  // cells each side across the flow summed for the discharge; chosen
export const CARD_FLOODED_M = 0.05;   // m; water standing deeper than this off the streams is flooded ground (its own card); chosen (as check 96's moving flood sheet; thinner is the rain's film)
// The snap, in order (the stills of 2026-12-05: a card on Doyles River's flooded floodplain read
// "drains 0.00 km², 1188714 times normal, stream order 0"; a flood's own flow puts the floodplain's
// cells in the channel field, and their drainage is a few cells'):
// 1. the nearest cell of the D8 network within CARD_SNAP_CELLS (as before the channel inside the cell);
// 2. else the nearest of the water's own channel cells (g.chan, optional, as Channel.readField gives
//    it) whose drainage by the long-term routing (g.chanArea, m^2 a cell) is a stream's (at least
//    LEAF_CHANNEL_M2): a stream whose bed a flood has laid sediment over, so the drainage on the
//    filled ground has moved aside (the stills of 2026-12-04: a card mid-flood said there was no
//    stream). Its order is 0 (it is off the D8 network), and that area is shown;
// 3. else, where the water at k0 stands deeper than CARD_FLOODED_M: { flooded: true, cell, depth,
//    speed, trip }, flooded ground, not a stream (no drainage area, so no flow against normal);
// 4. else null.
// So a stream's card never has a drainage area under LEAF_CHANNEL_M2.
// Where the scene gives its rivers' lines (g.streams, streamsWithLines; open item 58), before all of
// that: the nearest running stream, a channel cell on a line with the line's own area or one off the
// lines with what drains to it since the last line, so a gully's own stream is still read where it is
// nearer than the river; as near as each other, the line, then the larger. None running: the nearest
// of the same, dry. A line's card has no order (0) and no name, nor has a stream below one the network's order: both come from the averaged ground's network.
export function streamCard(g, k0, names = null) {
  const { N, dx } = g, i0 = k0 % N, j0 = (k0 - i0) / N;
  const nearest = (ok, size) => {
    let k = -1, bestD = Infinity;
    for (let dj = -CARD_SNAP_CELLS; dj <= CARD_SNAP_CELLS; dj++) for (let di = -CARD_SNAP_CELLS; di <= CARD_SNAP_CELLS; di++) {
      const i = i0 + di, j = j0 + dj;
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      const m = j * N + i, d = di * di + dj * dj;
      if (ok(m) && (d < bestD || (d === bestD && size(m) > size(k)))) { bestD = d; k = m; }
    }
    return k;
  };
  const S = g.streams, onLine = (m) => !!S && S.lines.area[m] > 0;
  let k, area;
  if (S) {
    const size = (m) => (onLine(m) ? 1e15 : 0) + S.area[m], stream = (m) => S.area[m] >= LEAF_CHANNEL_M2;
    k = nearest((m) => stream(m) && g.chan?.on[m] > 0, size);
    if (k < 0) k = nearest(stream, size);
    area = k >= 0 ? S.area[k] : 0;
  } else { k = nearest((m) => g.area[m] >= LEAF_CHANNEL_M2, (m) => g.area[m]); area = k >= 0 ? g.area[k] : 0; }
  if (k < 0 && !S && g.chan && g.chanArea) {
    k = nearest((m) => g.chan.on[m] > 0 && g.chanArea[m] >= LEAF_CHANNEL_M2, (m) => g.chanArea[m]);
    if (k >= 0) area = g.chanArea[k];
  }
  if (k < 0) {
    const depth = standingDepth(g, k0);
    if (!(depth > CARD_FLOODED_M)) return null;
    const trip = walkLeaf(g, [(i0 + 0.5) * dx, (j0 + 0.5) * dx]);
    return { flooded: true, cell: k0, depth, speed: Math.hypot(g.vel[2 * k0], g.vel[2 * k0 + 1]), trip: { seconds: trip.seconds, end: trip.end, metres: trip.metres } };
  }
  // The name, or the first one downstream.
  const line = onLine(k);
  const aside = line && S.aside[k] > 0;   // a cell a larger river only clips: the line's name and order are that river's, not this water's
  let nameId = names && !aside ? names[k] : 0, tributary = false;
  if (names && !nameId && !aside) { const to = S?.next ?? g.rec; for (let m = to[k], s = 0; m >= 0 && s < N * N; m = to[m], s++) if (names[m]) { nameId = names[m]; tributary = true; break; } }
  // The order: on a line the line's own (NHD's, 0 on a side channel); off the lines the ground's network's,
  // but never over that of the line the stream runs into: an order does not fall downstream, and the two
  // networks count their smallest streams differently.
  const lineOrder = (m) => (S.aside[m] ? 0 : S.lines.order?.[m] ?? 0);
  let order = 0;
  if (line) order = lineOrder(k);
  else if (g.order && !(S && S.area[k] < 0.99 * g.area[k])) {
    order = g.order[k];
    if (S) for (let m = S.next[k], s = 0; m >= 0 && s < N * N; m = S.next[m], s++) if (onLine(m) && lineOrder(m)) { order = Math.min(order, lineOrder(m)); break; }
  }
  const { discharge, speed, cell: flowCell } = flowAcross(g, k, CARD_SNAP_CELLS);
  const trip = walkLeaf(g, [(k % N + 0.5) * dx, (Math.floor(k / N) + 0.5) * dx]);
  return { cell: k, flowCell, area, line, fromBeyond: line && S.beyond[k] > 0, aside, order, nameId, tributary, discharge, speed, trip: { seconds: trip.seconds, end: trip.end, metres: trip.metres } };
}

// The flow across the stream at cell k: across the line through the moving water carrying the most
// within `snap` cells of k (the deepest may be a still pool beside the stream), at right angles to
// its flow, out to CARD_ACROSS_CELLS each side while wet: the discharge (m^3/s), and the speed where
// it carries the most (m/s). Zero where no water moves within `snap` cells. With the pipes' own flows
// (g.flux) the discharge is what they carry from cells on one side of the line to cells on the other,
// so it is exact for a stream one cell wide at any angle; from the cells' velocities alone (depth x
// the speed along the flow x the cell width) such a stream running diagonally reads sqrt(2) too much.
// Only the stream at k is counted (open items 54, 58): its own cells up and down from k, where the
// drainage stays within CARD_SAME_STREAM of k's, and water that is no stream of its own (a wide
// river's other cells, a flood beside it). At a mouth a tributary's card so leaves the river out.
export const CARD_SAME_STREAM = 1.25;   // times the drainage area at k, more or less, a cell of the same stream may have; chosen (a tributary under a fifth of the river may join)
const otherStreams = (g, k, reach) => {
  const { N } = g, A = g.streams?.area ?? g.area, to = g.streams?.next ?? g.rec, a0 = A?.[k];
  if (!A || !to || !(a0 >= LEAF_CHANNEL_M2)) return { other: () => false, own: null, above: -1 };
  const same = (m) => A[m] <= a0 * CARD_SAME_STREAM && A[m] >= a0 / CARD_SAME_STREAM, own = new Set([k]);
  for (let m = to[k], s = 0; m >= 0 && s < reach && same(m) && !own.has(m); m = to[m], s++) own.add(m);
  let above = -1;   // the stream's cell that runs into k
  for (let c = k, s = 0; s < reach; s++) {
    const i = c % N, j = (c - i) / N; let up = -1;
    for (const p of PIPES) { const x = i + p.ox, y = j + p.oy, m = y * N + x; if (x >= 0 && y >= 0 && x < N && y < N && to[m] === c && (up < 0 || A[m] > A[up])) up = m; }
    if (up < 0 || !same(up) || own.has(up)) break;
    own.add(up); if (!s) above = up; c = up;
  }
  // Without the lines a cell of about the same drainage is taken for the same stream's, wide as it is.
  return { other: (m) => A[m] >= LEAF_CHANNEL_M2 && !own.has(m) && (g.streams ? true : !same(m)), own, above };
};
export function flowAcross(g, k, snap = CARD_SNAP_CELLS) {
  const { N, dx } = g, ki = k % N, kj = Math.floor(k / N), F = g.flux, { other, own, above } = otherStreams(g, k, snap + CARD_ACROSS_CELLS);
  const fq = !F ? null : F.i ? (m, pk) => F.i[8 * m + pk] : (m, pk) => (pk < 4 ? F.a[4 * m + pk] : F.d[4 * m + pk - 4]);
  const carried = (m) => { if (!fq) return g.depth[m] * Math.hypot(g.vel[2 * m], g.vel[2 * m + 1]); let q = 0; for (let pk = 0; pk < 8; pk++) q += fq(m, pk); return q; };
  // Wet, and moving: a channel cell with water going through its pipes is, though over the whole cell it is a film.
  const throughCell = (m) => { let q = 0; PIPES.forEach((p, pk) => { const i = m % N - p.ox, j = Math.floor(m / N) - p.oy; if (i >= 0 && j >= 0 && i < N && j < N) q += fq(j * N + i, pk); }); return Math.max(q, carried(m)); };   // the larger of what comes in and goes out
  const running = (m) => !!fq && !!g.chan && g.chan.on[m] > 0 && throughCell(m) > 0, wet = (m) => g.depth[m] > LEAF_WET_M || running(m);
  // The stream at k itself where it runs: with the scene's lines its speed and its way are read there
  // too, without them at the strongest water near, if there is any that is not another stream's.
  // Without them the water may pass k a cell aside (the network is the ground's, not the water's), so
  // what runs through the stream's cell just above counts too: it has nowhere else to go.
  const here = running(k), hereQ = !here ? 0 : !g.streams && above >= 0 && running(above) ? Math.max(throughCell(k), throughCell(above)) : throughCell(k);
  let w = here && g.streams ? k : -1, most = w >= 0 ? hereQ : 0;
  for (const only of g.streams && own ? [true, false] : [false]) if (w < 0) for (let dj = -snap; dj <= snap; dj++) for (let di = -snap; di <= snap; di++) {
    const i = ki + di, j = kj + dj;
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    const m = j * N + i;
    if (other(m) || (only && !own.has(m)) || !(running(m) || (g.depth[m] > LEAF_WET_M && Math.hypot(g.vel[2 * m], g.vel[2 * m + 1]) > 1e-6))) continue;
    const c = carried(m);
    if (c > most) { w = m; most = c; }
  }
  if (w < 0 && here) { w = k; most = hereQ; }
  if (w < 0) return { discharge: 0, speed: 0, cell: -1 };
  let vx = g.vel[2 * w], vz = g.vel[2 * w + 1], speed = Math.hypot(vx, vz);
  if (!(speed > 1e-6)) {   // a film over the cell has no velocity of its own: the way its pipes run, in and out, and the channel's speed, flow over cross-section
    vx = 0; vz = 0;
    PIPES.forEach((p, pk) => { const l = Math.hypot(p.ox, p.oy), i = (w % N) - p.ox, j = Math.floor(w / N) - p.oy, q = fq(w, pk) + (i >= 0 && j >= 0 && i < N && j < N ? fq(j * N + i, pk) : 0); vx += q * p.ox / l; vz += q * p.oy / l; });
    const l = Math.hypot(vx, vz), A = (g.chan.width?.[w] ?? 0) * standingDepth(g, w);
    speed = A > 0 ? most / A : 0;
    if (!(l > 0)) return { discharge: 0, speed, cell: w };
    vx /= l; vz /= l;
  } else { vx /= speed; vz /= speed; }
  const tx = vx, tz = vz, nx = -tz, nz = tx, wi = w % N, wj = Math.floor(w / N);
  let discharge = 0; const reach = { 1: 0, [-1]: 0 };   // cells wet each side
  for (const side of [1, -1]) for (let s = side === 1 ? 0 : 1; s <= CARD_ACROSS_CELLS; s++) {
    const i = Math.floor(wi + 0.5 + side * s * nx), j = Math.floor(wj + 0.5 + side * s * nz);
    if (i < 0 || j < 0 || i >= N || j >= N) break;
    const m = j * N + i, d = g.depth[m];
    if (!wet(m) || other(m)) break;
    reach[side] = s;
    if (!fq) discharge += d * (g.vel[2 * m] * tx + g.vel[2 * m + 1] * tz) * dx;
  }
  if (fq) {
    // Each pipe from a cell before the line (upstream of w's centre) to one on or past it, less those
    // the other way, whose middle lies within the wet width (and half a cell's diagonal more).
    const slack = Math.SQRT1_2 + 1e-6, R = Math.ceil(Math.max(reach[1], reach[-1])) + 2;
    const at = (i, j) => ({ t: (i - wi) * tx + (j - wj) * tz, s: (i - wi) * nx + (j - wj) * nz }), eps = -1e-6;
    for (let j = Math.max(0, wj - R); j <= Math.min(N - 1, wj + R); j++) for (let i = Math.max(0, wi - R); i <= Math.min(N - 1, wi + R); i++) {
      const a = at(i, j), aside = other(j * N + i);   // another stream's water counts only where it runs into this one's own cells
      for (let pk = 0; pk < 8; pk++) {
        const q = fq(j * N + i, pk); if (!(q > 0)) continue;
        const b = at(i + PIPES[pk].ox, j + PIPES[pk].oy), mid = (a.s + b.s) / 2;
        if (aside || g.streams) { const to = (j + PIPES[pk].oy) * N + i + PIPES[pk].ox; if (aside ? !own.has(to) : other(to)) continue; }
        if ((a.t < eps) === (b.t < eps) || mid > reach[1] + slack || mid < -reach[-1] - slack) continue;
        discharge += a.t < eps ? q : -q;
      }
    }
  }
  // Within its banks all the stream's water is in its own cell. Over them, what crosses the line, or
  // the cell's own where that is more (a stream that turns within the line's reach crosses it twice).
  if (here) discharge = standingDepth(g, k) <= (g.chan.bedDepth?.[k] ?? 0) ? hereQ : Math.max(discharge, hereQ);
  return { discharge: Math.max(0, discharge), speed, cell: w };
}

// The long profile (stage 4 part 5): the leaf's walk from `start` ([x, z] m) down to where it ends,
// sampled every cell width along its path. Each sample: the distance along the path (m), where it is
// (x, z m), the time from the start (s, the walk's, linear between its points, so a pond's V / Q is
// spread across the pond and a hollow's wait is a jump in place), the ground (m), the water's depth
// (m), the ground's change since the landscape was made (m; `change`, or 0), and the flow across
// the stream there (flowAcross: on a channel through the water carrying the most within CARD_SNAP_CELLS, off
// the channels its own cell's alone). Returns { n, along, x, z, t, ground, depth, change, flow,
// seconds, metres, end }; seconds and end are the walk's.
export function longProfile(g, start, change = null) {
  const { N, dx } = g, w = walkLeaf(g, start), P = w.points;
  const cum = new Float64Array(P.length);
  for (let q = 1; q < P.length; q++) cum[q] = cum[q - 1] + Math.hypot(P[q][0] - P[q - 1][0], P[q][1] - P[q - 1][1]);
  const total = cum[P.length - 1], n = Math.floor(total / dx) + 2;
  const out = { n, along: new Float32Array(n), x: new Float32Array(n), z: new Float32Array(n), t: new Float32Array(n), ground: new Float32Array(n), depth: new Float32Array(n), change: new Float32Array(n), flow: new Float32Array(n), seconds: w.seconds, metres: total, end: w.end };
  let q = 0;
  for (let s = 0; s < n; s++) {
    const d = s === n - 1 ? total : Math.min(s * dx, total);
    // The last point at this distance (so the sample after a wait in place has the wait in it).
    while (q < P.length - 2 && cum[q + 1] <= d) q++;
    const a = P[q], b = P[Math.min(q + 1, P.length - 1)], L = cum[Math.min(q + 1, P.length - 1)] - cum[q], f = L > 0 ? Math.min(1, Math.max(0, (d - cum[q]) / L)) : 1;
    const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f;
    const i = Math.min(N - 1, Math.max(0, Math.floor(x / dx))), j = Math.min(N - 1, Math.max(0, Math.floor(z / dx))), k = j * N + i;
    out.along[s] = d; out.x[s] = x; out.z[s] = z; out.t[s] = a[2] + (b[2] - a[2]) * f;
    out.ground[s] = g.ground[k]; out.depth[s] = g.depth[k]; out.change[s] = change ? change[k] : 0;
    out.flow[s] = flowAcross(g, k, (g.streams?.area ?? g.area)[k] >= LEAF_CHANNEL_M2 ? CARD_SNAP_CELLS : 0).discharge;
  }
  out.t[n - 1] = w.seconds;
  return out;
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
