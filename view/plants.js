// Plants as they are drawn (stage 2 part 3): each community's colour through the year, the ground's
// cover colour (blended by cover fraction), and instanced trees near the camera.
//
// Colours are chosen from summer and autumn aerial photographs of the Blue Ridge; the seasons follow
// satellite land-surface phenology for the region (green-up from mid April, full green by mid May,
// autumn colour peaking in mid to late October, bare from early November; e.g. MODIS land-surface
// phenology); all the numbers below are chosen within that.
//
// Trees: one candidate per SLOT_M square in a window round the camera's target, placed by a small
// compute pass each frame (a stable hash of the slot picks its community from the cell's cover and
// whether it is an evergreen), drawn as two instanced meshes (broadleaf crowns on a trunk, and
// conifers) at true size (decision 36); beyond the window the ground's cover colour carries the
// forest. Hidden in the map view, which stays cartographic.

import { PIPES } from '../model/pipes.js';
import { InstancedBufferGeometry, BufferAttribute, Mesh, MeshBasicNodeMaterial, IcosahedronGeometry, CylinderGeometry, ConeGeometry, Group, Vector2, Vector3 } from 'three';
import {
  Fn, If, instancedArray, instanceIndex, int, float, vec2, vec3, vec4, uniform, varying, attribute, max, min, mix, smoothstep,
  clamp, floor, fract, sin, dot, normalize, exp, select, cameraPosition, mx_noise_float, storage, pow, abs,
} from 'three/tsl';

export const COMMUNITY_NAMES = ['cove hardwoods', 'oak-pine', 'meadow', 'streamside (riparian)', 'wetland'];

// Colours by season, per community (cove, oak-pine, meadow, riparian, wetland). Chosen, after the
// look of a fine architectural model: a restrained colour per community, varied in value rather
// than hue. In summer, cove is darker and cooler and oak-pine lighter and warmer (sunlit dry
// ridges), so the north-south pattern reads first even against the north-west sun.
export const SUMMER = [
  [0.08, 0.25, 0.21],   // cove: deep cool blue-green (tulip poplar, basswood, sugar maple, buckeye)
  [0.43, 0.45, 0.28],   // oak-pine: warm, light olive (chestnut, white and red oak, pines)
  [0.60, 0.63, 0.35],   // meadow: green-gold grass in July
  [0.30, 0.48, 0.22],   // riparian: fresh green (sycamore, alder, willow)
  [0.30, 0.44, 0.40],   // wetland: grey teal (sedges, rushes, cattail), with ochre flecks
];
const SPRING = [[0.36, 0.52, 0.28], [0.50, 0.56, 0.31], [0.56, 0.64, 0.34], [0.44, 0.62, 0.29], [0.38, 0.54, 0.40]];
// Autumn: muted rust, ochre, bronze and olive; each crown (or patch of ground) between two.
// Meadow in October is still green-tan, sage into tan, not straw (open item 28; was 0.70, 0.62, 0.40 and 0.60, 0.50, 0.34).
const AUTUMN_A = [[0.66, 0.53, 0.24], [0.52, 0.31, 0.17], [0.52, 0.56, 0.38], [0.64, 0.56, 0.28], [0.60, 0.51, 0.32]];   // ochre, rust, sage, ochre, ochre
const AUTUMN_B = [[0.50, 0.37, 0.19], [0.46, 0.40, 0.22], [0.60, 0.55, 0.37], [0.46, 0.44, 0.24], [0.52, 0.46, 0.30]];   // bronze, olive-bronze, tan, ...
const WINTER = [[0.40, 0.35, 0.32], [0.46, 0.40, 0.34], [0.64, 0.58, 0.44], [0.52, 0.46, 0.40], [0.60, 0.51, 0.38]];
export const EVERGREEN = [0.12, 0.24, 0.18];        // pine crowns, all year
export const EVERGREEN_SHARE = [0.08, 0.3, 0, 0, 0];   // share of evergreens: white pine in coves, pitch, Table Mountain and Virginia pine in oak-pine; chosen. Eastern hemlock, once a large share of the coves, has been largely killed since the 1990s-2000s by the hemlock woolly adelgid (decision 57)
export const WETLAND_OCHRE = [0.62, 0.53, 0.30];
export const BARE_EARTH = [0.56, 0.42, 0.29];       // warm brown
export const ROCK = [0.64, 0.60, 0.54];
export const MEADOW_STRAW = [0.74, 0.69, 0.44];    // meadow in late summer: straw (grasses in seed)
const LATE_SUMMER = [215, 245];                     // days over which meadow goes from green-gold to straw; chosen
export const LITTER = [0.22, 0.16, 0.11];           // dark brown leaf litter on the forest floor
const VALUE_SPREAD = 0.16;                          // crowns and patches vary this much in value (fraction); chosen
// Scattered bright crowns in autumn (trees only): red maple, sourwood, scarlet oak; yellow hickory,
// tulip poplar. Shares of the broadleaf crowns; chosen.
const AUTUMN_RED = [0.50, 0.25, 0.16],   // toward rust (open item 2; was 0.58, 0.22, 0.14)
      AUTUMN_RED_SHARE = 0.12;
const AUTUMN_YELLOW = [0.76, 0.63, 0.27], AUTUMN_YELLOW_SHARE = 0.10;
// Phenology, days of the year. Chosen.
const GREEN_UP = [105, 130];        // leaves out
const FRESH = [105, 120, 135, 165]; // fresh spring green rises, then fades into summer
const AUTUMN_DAYS = [268, 292, 305, 318];   // autumn colour rises, peaks, fades
const LEAF_FALL = [303, 322];       // leaves down
export const MIDSUMMER_DAY = 196;   // mid July: the long-term mode's fixed state (decision 37)

const v3 = (a) => vec3(a[0], a[1], a[2]);

// How much autumn colour there is on a day (0..1).
export function autumnWeight(day) { return smoothstep(AUTUMN_DAYS[0], AUTUMN_DAYS[1], day).mul(float(1).sub(smoothstep(AUTUMN_DAYS[2], AUTUMN_DAYS[3], day))); }

// The colour of community q on a day (TSL float), with its evergreens; v in -1..1 varies it (value,
// and in autumn the hue between its two autumn colours). `bright` in 0..1 picks the scattered red
// (above 1 - red share) and yellow crowns; pass null for the ground.
export function communityColour(q, day, v = float(0), bright = null) {
  const leafOn = smoothstep(GREEN_UP[0], GREEN_UP[1], day).mul(float(1).sub(smoothstep(LEAF_FALL[0], LEAF_FALL[1], day)));
  const fresh = smoothstep(FRESH[0], FRESH[1], day).mul(float(1).sub(smoothstep(FRESH[2], FRESH[3], day)));
  const aut = autumnWeight(day);
  let autumn = mix(v3(AUTUMN_A[q]), v3(AUTUMN_B[q]), v.mul(0.5).add(0.5));
  if (bright) autumn = select(bright.greaterThan(1 - AUTUMN_RED_SHARE), v3(AUTUMN_RED), select(bright.lessThan(AUTUMN_YELLOW_SHARE), v3(AUTUMN_YELLOW), autumn));
  let summer = v3(SUMMER[q]);
  if (q === 2) summer = mix(summer, v3(MEADOW_STRAW), smoothstep(LATE_SUMMER[0], LATE_SUMMER[1], day));   // grasses go to straw from mid August
  const leafy = mix(mix(summer, v3(SPRING[q]), fresh), autumn, aut);
  return mix(mix(v3(WINTER[q]), leafy, leafOn), v3(EVERGREEN), EVERGREEN_SHARE[q]).mul(float(1).add(v.mul(VALUE_SPREAD)));
}

// The ground's colour from the cover fractions (ca = cove, oak, meadow, riparian; cw = wetland),
// over bare ground for the rest; `mottle` in -1..1 gives the canopy its texture (the same value
// and autumn-hue variation the crowns have, so ground and trees read as one forest).
export function coverColour(ca, cw, bareGround, day, mottle) {
  const ctot = clamp(ca.x.add(ca.y).add(ca.z).add(ca.w).add(cw), 0, 1);
  const wet = mix(communityColour(4, day, mottle), v3(WETLAND_OCHRE), smoothstep(0.2, 0.7, mottle).mul(0.5));
  const plants = communityColour(0, day, mottle).mul(ca.x).add(communityColour(1, day, mottle).mul(ca.y)).add(communityColour(2, day, mottle).mul(ca.z))
    .add(communityColour(3, day, mottle).mul(ca.w)).add(wet.mul(cw));
  return plants.add(bareGround.mul(float(1).sub(ctot)));
}

// The same colours on the CPU (for the map legend).
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
export function communityColourCPU(q, day) {
  const leafOn = ss(GREEN_UP[0], GREEN_UP[1], day) * (1 - ss(LEAF_FALL[0], LEAF_FALL[1], day));
  const fresh = ss(FRESH[0], FRESH[1], day) * (1 - ss(FRESH[2], FRESH[3], day));
  const aut = ss(AUTUMN_DAYS[0], AUTUMN_DAYS[1], day) * (1 - ss(AUTUMN_DAYS[2], AUTUMN_DAYS[3], day));
  const summer = q === 2 ? lerp(SUMMER[q], MEADOW_STRAW, ss(LATE_SUMMER[0], LATE_SUMMER[1], day)) : SUMMER[q];
  const leafy = lerp(lerp(summer, SPRING[q], fresh), lerp(AUTUMN_A[q], AUTUMN_B[q], 0.5), aut);
  return lerp(lerp(WINTER[q], leafy, leafOn), EVERGREEN, EVERGREEN_SHARE[q]);
}
// Legend entries for the map: name and colour as drawn on the map (mixed toward its paper).
export function legendEntries(day, paper, paperMix) {
  const onPaper = (c) => lerp(c, paper, paperMix);
  return [...COMMUNITY_NAMES.map((name, q) => ({ name, rgb: onPaper(communityColourCPU(q, day)) })), { name: 'bare ground', rgb: onPaper(BARE_EARTH) }, { name: 'rock', rgb: onPaper(ROCK) }];
}

// Canopy texture: a value in -1..1 varying over about MOTTLE_M on the ground.
const MOTTLE_M = 14;   // m; about one crown; chosen
export function mottle(xz) {
  // Crowns (MOTTLE_M), groups of crowns (4x) and stands (12x: still visible from across the map).
  const n = (s, o) => mx_noise_float(vec3(xz.x.div(MOTTLE_M * s), o, xz.y.div(MOTTLE_M * s)));
  return n(1, 0).mul(0.45).add(n(4, 3.1).mul(0.25)).add(n(12, 7.3).mul(0.3));
}

// Tree sizes per community (m): height, its spread, crown radius of a tree of that height. Canopy
// about 25-30 m (decision 36); crowns about 10-20 m across, so at SLOT_M they overlap into a closed canopy.
const TREE = [
  { h: 29, dh: 6, r: 7.6 },    // cove: tall tulip poplars and oaks, broad crowns
  { h: 21, dh: 5, r: 6.6 },    // oak-pine on dry slopes
  null,                        // meadow: no trees
  { h: 17, dh: 5, r: 6.8 },    // riparian: sycamore, willow, alder, spreading
  null,                        // wetland
];
const CROWN_SIZE_SPREAD = [0.8, 1.3];   // each crown's radius times this (random), and by (height / mean height)^0.7 (younger, smaller trees); chosen
const CROWN_SQUASH = [0.75, 1.1];       // crown height over width (deep crowns: about half the tree's height); chosen
const CROWN_TILT = 0.18;                // most lean of a crown (fraction of its height per unit width); chosen
const CROWN_DETAIL = 1;                 // icosahedron subdivisions of a broadleaf crown: 42 vertices; chosen
const CROWN_DETAIL_NEAR = 3;            // and of the crowns nearest the camera: 162 vertices, whose outline does not read as facets close up (open item 3); chosen
export const NEAR_SLOTS = 120;                 // slots across the square round the camera's target drawn with CROWN_DETAIL_NEAR (1.1 km); chosen for frame time. Round the target, not the camera's ground point, so it holds still as the camera orbits, zooms or pulls out and no crown changes mesh in view (decision 124)
const CROWN_LUMP = 0.16;                // crowns' irregularity (fraction of the radius); chosen
export const CROWN_GAIN = 1.25;         // crowns' light; with CANOPY_SHADE it makes the drawn trees seen from above match the ground's canopy colour (no band where they fade; check 42). Set from the measurement on Doyles: trees came out 0.67 of the ground's colour at 1.0
// The cyanotype's crowns (Brad's pick 2026-12-07, Claude (hub)'s stage C1): drawn in line, no hue.
const BLUEPRINT_LINE = [0.60, 0.78, 0.90];   // the rim's pale blue (linear rgb); chosen, dimmer than the water's light
const BLUEPRINT_RIM = 1.4;             // the rim's strength; chosen
const BLUEPRINT_RIM_POWER = 1.6;       // how thin the rim (higher: thinner); chosen
const BLUEPRINT_SUN = 0.22;            // a little light on the sunlit side; chosen
const BLUEPRINT_BARE = 0.45;           // a bare broadleaf crown's brightness against one in leaf; chosen
export const CANOPY_SHADE = 0.82;       // the ground's canopy colour in the 3D view, where trees grow: a canopy shades itself; chosen with CROWN_GAIN
const STAND_M = 45;                     // m; the scale of clumps and gaps in the canopy; chosen
const GAPS = [-0.85, -0.55];              // stand noise below the first: a gap; above the second: full density; chosen
const CONIFER_H = [28, 19];    // m; white pine in coves (tall), pitch and Virginia pine on dry slopes
export const TREE_STRIP_CLEAR = 0.7;   // share of a crown's radius kept clear of a channel strip's edge (no tree closer); chosen, so the strip shows between the crowns from 1 km (decision 121)
export const TREE_STREAM_DEPTH_M = 0.005;   // m; on a stream's cell, no tree drawn where the water is deeper than this, where the water look starts to draw it (WATER_EDGE_M[0] in view/terrainView.js); chosen
export const SLOT_M = 9;       // m between tree candidates (crowns overlap: a closed canopy); chosen
export const SLOTS_ACROSS = 420;   // slots across the window round the target (3.8 km); chosen for frame time
const FADE_FROM = 0.75;        // trees thin out from this fraction of the window's half-width; chosen
export const TREE_EASE_S = 1.5;   // s (on the page) a tree takes to grow in or shrink out as the plants change; chosen (Brad 2026-12-06: change smoothly, never pop)
const FADE_IN_SHARE = 0.15;        // share of f over which a tree grows in past its dither threshold at the window's and distance's fade; chosen
export const NEAR_M = [1200, 2200];    // m (drawn) from the camera: trees full size within the first, gone beyond the second (farther, a crown is under a pixel and the ground's cover colour carries the forest); chosen

// Unit geometry joined from parts; part 0 crown, 1 trunk. Positions are scaled per tree.
function joined(parts) {
  const pos = [], nor = [], part = [], idx = [];
  // Vertices shared between triangles are welded (three.js's polyhedra come unindexed: 240
  // vertices for a once-subdivided icosahedron, 42 welded), so each tree runs few vertex shaders.
  for (const [g, p] of parts) {
    const a = g.attributes.position.array, n = g.attributes.normal.array, seen = new Map();
    const tri = g.index ? Array.from(g.index.array) : Array.from({ length: a.length / 3 }, (_, k) => k);
    for (const k of tri) {
      const key = [a[3 * k], a[3 * k + 1], a[3 * k + 2], n[3 * k], n[3 * k + 1], n[3 * k + 2]].map((v) => v.toFixed(4)).join(',');
      let j = seen.get(key);
      if (j === undefined) { j = pos.length / 3; seen.set(key, j); for (let c = 0; c < 3; c++) { pos.push(a[3 * k + c]); nor.push(n[3 * k + c]); } part.push(p); }
      idx.push(j);
    }
  }
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  geo.setAttribute('part', new BufferAttribute(new Float32Array(part), 1));
  geo.setIndex(idx);
  return geo;
}

export class Plants {
  // opts: { camera (uniform vec3 of the camera position), renderer, terrain, ecology, exaggeration, day, hazeOn, haze: { near, distance (uniforms), max, colour }, sun (Vector3) }
  constructor(opts) {
    Object.assign(this, opts);
    const t = this.terrain, N = t.size, dx = t.cellSize, L = t.extent;
    const S = SLOTS_ACROSS, K = S * S;
    this.count = K;
    this.focus = uniform(new Vector2(L / 2, L / 2));
    this.cameraPos = uniform(new Vector3());
    this.nearOrigin = uniform(new Vector2());   // global slot (x, z) of the near square's corner
    this.inst = instancedArray(K * 4, 'vec4');   // [4i] world x, drawn ground y, world z, size (0: none); [4i+1] community, evergreen 0/1, height m, colour jitter; [4i+2] crown radius m, squash, lean x, lean z; [4i+3] the ground's normal as drawn
    this.ease = instancedArray(K, 'vec2');        // per slot: the drawn size, eased (decision 124), and the slot's global key
    this.easeStep = uniform(1);                   // largest change of size this placing (1: none eased)
    this._lastPlace = null;                       // performance.now() of the last placing, ms
    const H = t.heightReadOnly(), Z = t.changeReadOnly();
    const eco = this.ecology.drawNodes();
    const at = (x, y) => clamp(y, int(0), int(N - 1)).mul(N).add(clamp(x, int(0), int(N - 1)));
    const hash = (a, b, s) => fract(sin(dot(vec2(a, b), vec2(12.9898 + s, 78.233 + 2 * s))).mul(43758.5453));
    const ex = this.exaggeration;

    this.place = Fn(() => {
      const i = int(instanceIndex);
      If(i.lessThan(K), () => {
        const sx = float(i.mod(S)), sz = float(i.div(S));
        const o = floor(this.focus.div(SLOT_M)).sub(S / 2);
        const gx = o.x.add(sx), gz = o.y.add(sz);
        // Hash on the slot's global index (mod 4096 keeps sin() precise): stable as the window moves.
        const hx = gx.mod(4096), hz = gz.mod(4096);
        const wx = gx.add(hash(hx, hz, 0)).mul(SLOT_M), wz = gz.add(hash(hx, hz, 1)).mul(SLOT_M);   // anywhere in the slot: no grid
        const cx = int(floor(wx.div(dx))), cz = int(floor(wz.div(dx)));
        const k = at(cx, cz);
        const ca = eco.cover.element(k);
        // Ground under the tree, bilinear between cell centres.
        const fx = wx.div(dx).sub(0.5), fz = wz.div(dx).sub(0.5);
        const x0 = int(floor(fx)), z0 = int(floor(fz)), tx = fract(fx), tz = fract(fz);
        const g = (x, z) => { const j = at(x, z); return H.element(j).add(Z.element(j)); };
        const h = mix(mix(g(x0, z0), g(x0.add(1), z0), tx), mix(g(x0, z0.add(1)), g(x0.add(1), z0.add(1)), tx), tz);
        // Community by the cover fractions; trees only for cove, oak-pine, riparian.
        // Picked in proportion to each community's cover over its crown area times its height, so the
        // canopy each shows from above and at an angle (taller, broader cove crowns cover and hide
        // more) matches its cover fraction.
        const ar = (k) => (TREE[1].r / TREE[k].r) ** 2 * (TREE[1].h / TREE[k].h);
        const wsum = ca.x.mul(ar(0)).add(ca.y).add(ca.z).add(ca.w.mul(ar(3)));
        const norm = select(wsum.greaterThan(1e-6), ca.x.add(ca.y).add(ca.z).add(ca.w).div(wsum), float(1));
        const u = hash(hx, hz, 2), c0 = ca.x.mul(ar(0)).mul(norm), c1 = c0.add(ca.y.mul(norm)), c2 = c1.add(ca.z.mul(norm)), c3 = c2.add(ca.w.mul(ar(3)).mul(norm));
        const q = select(u.lessThan(c0), float(0), select(u.lessThan(c1), float(1), select(u.lessThan(c2), float(2), select(u.lessThan(c3), float(3), float(-1)))));
        // Clumps and gaps: stand-scale noise thins the trees (cover fraction already thins them).
        const stand = mx_noise_float(vec3(wx.div(STAND_M), 1.7, wz.div(STAND_M)));
        const dense = smoothstep(GAPS[0], GAPS[1], stand);
        // No tree in a stream: on a cell with a channel's bed in it (decision 111), none where water is
        // drawn there (the water is drawn over the whole cell, the trees anywhere in it). Floods over
        // the floodplain, off the channels, keep their trees.
        // Read from what changes only with the channels, not with the water's depth from frame to
        // frame (Brad 2026-12-06: trees flashed as the depth crossed TREE_STREAM_DEPTH_M): the cell is a
        // channel cell (its on bit has hysteresis, model/channel.js).
        const CH = this.ecology.water.channel;
        const inStream = this.ecology.bedShare(k).greaterThan(0).and(fract(CH.element(k).y.mul(0.5)).greaterThan(0.25));
        const isTree = q.equal(0).or(q.equal(1)).or(q.equal(3)).and(hash(hx, hz, 6).lessThan(dense)).and(inStream.not());
        const shareEv = select(q.equal(0), float(EVERGREEN_SHARE[0]), select(q.equal(1), float(EVERGREEN_SHARE[1]), float(0)));
        const ever = select(hash(hx, hz, 3).lessThan(shareEv), float(1), float(0));
        const hMean = select(q.equal(0), float(TREE[0].h), select(q.equal(1), float(TREE[1].h), float(TREE[3].h)));
        const hSpread = select(q.equal(0), float(TREE[0].dh), select(q.equal(1), float(TREE[1].dh), float(TREE[3].dh)));
        const hc = select(ever.greaterThan(0.5), select(q.equal(0), float(CONIFER_H[0]), float(CONIFER_H[1])), hMean);
        const height = hc.add(hash(hx, hz, 4).sub(0.5).mul(2).mul(hSpread));
        const rBase = select(q.equal(0), float(TREE[0].r), select(q.equal(1), float(TREE[1].r), float(TREE[3].r)));
        const radius = rBase.mul(mix(CROWN_SIZE_SPREAD[0], CROWN_SIZE_SPREAD[1], hash(hx, hz, 7))).mul(pow(height.div(hMean), 0.7));
        const squash = mix(CROWN_SQUASH[0], CROWN_SQUASH[1], hash(hx, hz, 8));
        const lean = vec2(hash(hx, hz, 9), hash(hx, hz, 10)).sub(0.5).mul(2 * CROWN_TILT);
        const inside = wx.greaterThan(0).and(wz.greaterThan(0)).and(wx.lessThan(L)).and(wz.lessThan(L));
        const fromFocus = vec2(wx, wz).sub(this.focus).length().div(S * SLOT_M / 2);
        const fade = float(1).sub(smoothstep(FADE_FROM, 1, fromFocus));
        const near = float(1).sub(smoothstep(NEAR_M[0], NEAR_M[1], vec3(wx, h.mul(ex), wz).sub(this.cameraPos).length()));
        // Far from the camera trees thin out (a stable dither) and sink: their height (and trunk)
        // goes to nothing while the crown stays broad, so the last ones are low mounds in the
        // canopy's colour, never specks or bare trunks on the skyline; the ground between them
        // turns to the canopy's colour at the same rate (terrainView).
        const f = fade.mul(near);
        // A tree comes in over FADE_IN_SHARE of f past its dither threshold, so as the camera moves
        // it grows in rather than appearing at size f.
        const grown = clamp(f.sub(hash(hx, hz, 11)).div(FADE_IN_SHARE), 0, 1);
        const shown = grown.greaterThan(0);
        // Nor one whose crown would hang over a channel's water below bankfull (model/channel.js): the
        // strip is drawn w wide along the channel (view/terrainView.js), and at base flow the cell's mean
        // depth is under TREE_STREAM_DEPTH_M, so the rule above keeps the cell's trees. A display
        // choice (decision 121): the model's plants are unchanged.
        // The strip's width here is the bankfull width (ecology.bedShare, Lotspeich 2009), not the width
        // at the flow now, and a channel cell counts whatever its depth: the clearance holds still as
        // the flow rises and falls (the strip drawn is at most that wide).
        const clear = float(1).toVar();
        for (let oj = -1; oj <= 1; oj++) for (let oi = -1; oi <= 1; oi++) {
          const ki = clamp(cx.add(oi), int(0), int(N - 1)), kj = clamp(cz.add(oj), int(0), int(N - 1)), kk = kj.mul(N).add(ki);
          const fc = CH.element(kk), dir = floor(fc.y.mul(0.5));
          let ox = float(0), oy = float(0);
          PIPES.forEach((pp, n) => { ox = select(dir.equal(n), float(pp.ox), ox); oy = select(dir.equal(n), float(pp.oy), oy); });
          const a = vec2(float(ki).add(0.5), float(kj).add(0.5)).mul(dx), ab = vec2(ox, oy).mul(dx), pt = vec2(wx, wz);
          const t = clamp(dot(pt.sub(a), ab).div(max(dot(ab, ab), 1e-6)), 0, 1), dist = pt.sub(a.add(ab.mul(t))).length();
          const wbf = this.ecology.bedShare(kk).mul(dx), wet = fract(fc.y.mul(0.5)).greaterThan(0.25).and(wbf.greaterThan(0));
          If(wet.and(dist.lessThan(wbf.mul(0.5).add(radius.mul(TREE_STRIP_CLEAR)))), () => { clear.assign(0); });
        }
        const target = select(isTree.and(inside).and(shown).and(clear.greaterThan(0.5)), f.mul(grown), float(0));
        // Eased toward its target, so a tree that comes or goes as the plants change grows or shrinks
        // over TREE_EASE_S rather than popping. The ease is kept per slot of the window, with the
        // slot's global key: where the window has moved on, the slot starts at its target.
        const key = hx.mul(4096).add(hz), e = this.ease.element(i), same = e.y.equal(key);
        const size = select(same, e.x.add(clamp(target.sub(e.x), this.easeStep.negate(), this.easeStep)), target);
        this.ease.element(i).assign(vec2(size, key));
        // The ground's normal as the terrain draws it (exaggerated heights), to light the crown as
        // the slope it stands on is lit.
        const kx = ex.div(2 * dx);
        const gn = normalize(vec3(g(cx.sub(1), cz).sub(g(cx.add(1), cz)).mul(kx), 1, g(cx, cz.sub(1)).sub(g(cx, cz.add(1))).mul(kx)));
        this.inst.element(i.mul(4)).assign(vec4(wx, h.mul(ex), wz, size));
        this.inst.element(i.mul(4).add(1)).assign(vec4(q, ever, height, hash(hx, hz, 5)));
        this.inst.element(i.mul(4).add(2)).assign(vec4(radius, squash, lean.x, lean.y));
        this.inst.element(i.mul(4).add(3)).assign(vec4(gn, 0));
      });
    })().compute(K, [64]);

    this.group = new Group();
    this.broad = this._mesh(false);
    this.broadNear = this._mesh(false, true);
    this.conifer = this._mesh(true);
    this.group.add(this.broad, this.broadNear, this.conifer);
  }

  // near: the broadleaf crowns in the square round the camera, finer; the main broadleaf mesh skips them.
  _mesh(conifer, near = false) {
    const geo = conifer
      ? joined([[new ConeGeometry(1, 1, 7, 1, true).translate(0, 0.5, 0), 0], [new CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0), 1]])
      : joined([[new IcosahedronGeometry(1, near ? CROWN_DETAIL_NEAR : CROWN_DETAIL), 0], [new CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0), 1]]);
    const S = SLOTS_ACROSS, Sn = NEAR_SLOTS;
    geo.instanceCount = near ? Sn * Sn : this.count;
    const A = storage(this.inst.value, 'vec4', this.count * 4).toReadOnly();
    // The near square in the window's slots (the window's corner as the placing pass finds it).
    const nl = this.nearOrigin.sub(floor(this.focus.div(SLOT_M)).sub(S / 2));
    let i, inWindow = float(1).greaterThan(0);
    if (near) {
      const j = int(instanceIndex), sx = nl.x.add(float(j.mod(Sn))), sz = nl.y.add(float(j.div(Sn)));
      inWindow = sx.greaterThanEqual(0).and(sz.greaterThanEqual(0)).and(sx.lessThan(S)).and(sz.lessThan(S));
      i = int(clamp(sz, 0, S - 1)).mul(S).add(int(clamp(sx, 0, S - 1)));
    } else {
      i = int(instanceIndex);
      if (!conifer) {
        const sx = float(i.mod(S)).sub(nl.x), sz = float(i.div(S)).sub(nl.y);
        inWindow = sx.lessThan(0).or(sz.lessThan(0)).or(sx.greaterThanEqual(Sn)).or(sz.greaterThanEqual(Sn));   // outside the near square
      }
    }
    const a = A.element(i.mul(4)), b = A.element(i.mul(4).add(1)), c = A.element(i.mul(4).add(2)), gnd = A.element(i.mul(4).add(3)).xyz;
    const local = attribute('position', 'vec3'), nrm = attribute('normal', 'vec3'), part = attribute('part', 'float');
    const height = b.z, isCrown = part.lessThan(0.5), r = c.x, squash = c.y, lean = vec2(c.z, c.w);
    const keep = select((conifer ? b.y.greaterThan(0.5) : b.y.lessThan(0.5)).and(a.w.greaterThan(0)).and(inWindow), float(1), float(0));
    const sink = a.w;   // 1 near the camera, toward 0 as the tree fades: heights scale by it, widths by 0.6-1
    // Crowns: broadleaf a soft ellipsoid, squashed, leaning and lumpy (each vertex pushed in or out
    // by a hash of its direction and the tree), its top at the tree's height; conifer a narrow
    // cone from 15 % of the height. Trunk: a thin post up into the crown.
    const lump = float(1).add(sin(dot(local, vec3(5.1, 3.7, 4.3)).add(b.w.mul(40))).mul(CROWN_LUMP));
    let p;
    if (conifer) {
      const cone = vec3(local.x.mul(r.mul(0.5)), local.y.mul(height.mul(0.85)).add(height.mul(0.15)), local.z.mul(r.mul(0.5)));
      const trunk = vec3(local.x.mul(0.35), local.y.mul(height.mul(0.2)), local.z.mul(0.35));
      p = select(isCrown, cone, trunk);
    } else {
      const ch = r.mul(squash);   // crown half-height
      const u = local.mul(lump);
      const crown = vec3(u.x.mul(r).add(u.y.mul(ch).mul(lean.x)), u.y.mul(ch).add(height.sub(ch)), u.z.mul(r).add(u.y.mul(ch).mul(lean.y)));
      const trunk = vec3(local.x.mul(0.45), local.y.mul(height.sub(ch)), local.z.mul(0.45));
      p = select(isCrown, crown, trunk);
    }
    const world = vec3(a.x, a.y, a.z).add(p.mul(vec3(sink.mul(0.4).add(0.6), sink, sink.mul(0.4).add(0.6))).mul(keep));
    const mat = new MeshBasicNodeMaterial();
    mat.positionNode = world;
    // The crown's normal as the squashed ellipsoid's, not the unit sphere's (smooth shading that
    // follows the drawn shape; conifers and trunks keep theirs).
    const shapedN = conifer ? nrm : select(isCrown, normalize(vec3(nrm.x.div(r), nrm.y.div(r.mul(squash)), nrm.z.div(r))), nrm);
    const vN = varying(shapedN, 'vPlantNormal'), vUp = varying(local.y.mul(0.5).add(0.5), 'vPlantUp');
    const vQ = varying(b.x, 'vPlantQ'), vJit = varying(b.w, 'vPlantJitter'), vCrown = varying(select(isCrown, float(1), float(0)), 'vPlantCrown');
    const vDrawn = varying(world, 'vPlantDrawn');
    const vGround = varying(gnd, 'vPlantGround');
    const sun = vec3(this.sun.x, this.sun.y, this.sun.z), day = this.day, hz = this.haze;
    mat.colorNode = Fn(() => {
      const n = normalize(vN);
      // Each crown its own value (and autumn hue), with scattered red and yellow crowns in autumn.
      const v = vJit.mul(2).sub(1), bright = fract(vJit.mul(7.31));
      const leaves = conifer ? vec3(EVERGREEN[0], EVERGREEN[1], EVERGREEN[2]).mul(float(1).add(v.mul(0.1)))
        : select(vQ.equal(0), communityColour(0, day, v, bright), select(vQ.equal(1), communityColour(1, day, v, bright), communityColour(3, day, v, bright)));
      const col = select(vCrown.greaterThan(0.5), leaves, vec3(0.20, 0.16, 0.13));
      // Soft shaded crowns: warm sun wrapped a little past the terminator, cool sky; ambient
      // occlusion darkens the underside (the crowns round it shade it).
      // The slope's light (as the terrain is lit: sky by how much it faces up, plus the warm sun),
      // shaped by the crown: its sunlit and shaded sides and its darker underside.
      const gN = normalize(vGround);
      const slopeLight = vec3(0.55, 0.64, 0.80).mul(gN.y.mul(0.5).add(0.5)).mul(0.55).add(vec3(1.25, 1.14, 0.98).mul(max(dot(gN, sun), 0)));
      const form = max(dot(n, sun), 0).mul(0.7).add(0.55);
      const ao = pow(vUp, 0.8).mul(0.6).add(0.4);
      const light = slopeLight.mul(form).mul(ao).mul(CROWN_GAIN);
      const lit = col.mul(light);
      const dist = vDrawn.sub(cameraPosition).length();
      const haze = float(1).sub(exp(max(dist.sub(hz.near), 0).div(hz.distance.negate()))).mul(hz.max).mul(this.hazeOn);
      const normal = mix(lit, vec3(hz.colour[0], hz.colour[1], hz.colour[2]), haze);
      if (!this.look) return normal;
      // The cyanotype's crowns (stage C1): no hue; each crown the dark ground with a pale-blue rim where
      // it turns from the eye, as a crown drawn in line on a blueprint, and a little light on its sunlit
      // side. The season shows as brightness: a broadleaf crown is fainter bare.
      const eye = normalize(cameraPosition.sub(vDrawn));
      const rim = pow(float(1).sub(clamp(abs(dot(n, eye)), 0, 1)), BLUEPRINT_RIM_POWER);
      const leafOn = conifer ? float(1) : smoothstep(GREEN_UP[0], GREEN_UP[1], day).mul(float(1).sub(smoothstep(LEAF_FALL[0], LEAF_FALL[1], day)));
      const season = mix(float(BLUEPRINT_BARE), float(1), leafOn);
      const pale = vec3(BLUEPRINT_LINE[0], BLUEPRINT_LINE[1], BLUEPRINT_LINE[2]);
      const crown = this.look.base.add(pale.mul(rim.mul(BLUEPRINT_RIM).add(max(dot(n, sun), 0).mul(BLUEPRINT_SUN)).mul(season)).mul(float(0.85).add(v.mul(0.15))));
      const blue = mix(select(vCrown.greaterThan(0.5), crown, this.look.base), this.look.haze, haze);
      return select(this.look.on.greaterThan(0.5), blue, normal);
    })();
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  // Before drawing: the window follows the camera's target.
  // Any tree within reach of the camera? (Otherwise the meshes are hidden: their instances would
  // run the vertex shader at zero size.) The window's farthest corner is its half-diagonal away.
  inReach(target, camera) {
    const half = SLOTS_ACROSS * SLOT_M / 2 * Math.SQRT2;
    return Math.hypot(camera.x - target.x, camera.z - target.z) - half < NEAR_M[1] && camera.y - target.y < NEAR_M[1] * 1.5;
  }
  update(target, camera) {
    this.focus.value.set(target.x, target.z);
    this.cameraPos.value.copy(camera);
    this.nearOrigin.value.set(Math.floor(target.x / SLOT_M) - NEAR_SLOTS / 2, Math.floor(target.z / SLOT_M) - NEAR_SLOTS / 2);
    // The ease's step from the time since the last placing (the first, or after a pause, jumps).
    // A renderer stepping frames at its own pace (dev/render_movie.mjs) sets frameDt, the frame's
    // time in the film.
    const now = performance.now(), gap = this.frameDt ?? (this._lastPlace === null ? Infinity : (now - this._lastPlace) / 1000);
    this._lastPlace = now;
    this.easeStep.value = gap > 1 ? 1 : gap / TREE_EASE_S;
    this.renderer.compute(this.place);
  }

  dispose() {
    for (const m of [this.broad, this.broadNear, this.conifer]) { m.geometry.dispose(); m.material.dispose(); }
    this.inst.value.dispose?.(); this.ease.value.dispose?.();
  }
}
