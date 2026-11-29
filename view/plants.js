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

import { InstancedBufferGeometry, BufferAttribute, Mesh, MeshBasicNodeMaterial, IcosahedronGeometry, CylinderGeometry, ConeGeometry, Group, Vector2, Vector3 } from 'three';
import {
  Fn, If, instancedArray, instanceIndex, int, float, vec2, vec3, vec4, uniform, varying, attribute, max, min, mix, smoothstep,
  clamp, floor, fract, sin, dot, normalize, exp, select, cameraPosition, mx_noise_float, storage,
} from 'three/tsl';

export const COMMUNITY_NAMES = ['cove hardwoods', 'oak-pine', 'meadow', 'streamside (riparian)', 'wetland'];

// Colours by season, per community (cove, oak-pine, meadow, riparian, wetland). Chosen.
export const SUMMER = [
  [0.08, 0.27, 0.22],   // cove: deep cool blue-green (tulip poplar, basswood, buckeye, hemlock)
  [0.37, 0.42, 0.22],   // oak-pine: warm olive / grey-green (chestnut, white and red oak, pines)
  [0.76, 0.70, 0.43],   // meadow: straw (summer grasses in seed)
  [0.31, 0.52, 0.23],   // riparian: fresh bright green (sycamore, alder, willow)
  [0.27, 0.45, 0.41],   // wetland: teal (sedges, rushes, cattail), with ochre flecks
];
const SPRING = [[0.42, 0.62, 0.30], [0.52, 0.60, 0.30], [0.58, 0.68, 0.34], [0.50, 0.72, 0.30], [0.38, 0.60, 0.42]];
const AUTUMN = [[0.80, 0.56, 0.16], [0.58, 0.30, 0.13], [0.72, 0.60, 0.38], [0.76, 0.66, 0.24], [0.70, 0.57, 0.30]];
const WINTER = [[0.42, 0.37, 0.34], [0.46, 0.39, 0.33], [0.64, 0.58, 0.44], [0.52, 0.46, 0.40], [0.60, 0.51, 0.38]];
export const EVERGREEN = [0.13, 0.26, 0.19];        // hemlock and pine crowns, all year
export const EVERGREEN_SHARE = [0.15, 0.3, 0, 0, 0];   // share of evergreens: hemlock in coves, pines in oak-pine; chosen
export const WETLAND_OCHRE = [0.66, 0.55, 0.28];
export const BARE_EARTH = [0.56, 0.42, 0.29];       // warm brown
export const ROCK = [0.64, 0.60, 0.54];
// Phenology, days of the year. Chosen.
const GREEN_UP = [105, 130];        // leaves out
const FRESH = [105, 120, 135, 165]; // fresh spring green rises, then fades into summer
const AUTUMN_DAYS = [268, 292, 305, 318];   // autumn colour rises, peaks, fades
const LEAF_FALL = [303, 322];       // leaves down
export const MIDSUMMER_DAY = 196;   // mid July: the long-term mode's fixed state (decision 37)

const v3 = (a) => vec3(a[0], a[1], a[2]);

// How much autumn colour there is on a day (0..1).
export function autumnWeight(day) { return smoothstep(AUTUMN_DAYS[0], AUTUMN_DAYS[1], day).mul(float(1).sub(smoothstep(AUTUMN_DAYS[2], AUTUMN_DAYS[3], day))); }
const AUTUMN_RED = [0.66, 0.20, 0.10];   // red maples, sourwood, red and scarlet oak, in about a third of the crowns; chosen
const AUTUMN_RED_SHARE = 0.33;

// The deciduous colour of community q on a day (TSL float), then with its evergreens.
export function communityColour(q, day) {
  const leafOn = smoothstep(GREEN_UP[0], GREEN_UP[1], day).mul(float(1).sub(smoothstep(LEAF_FALL[0], LEAF_FALL[1], day)));
  const fresh = smoothstep(FRESH[0], FRESH[1], day).mul(float(1).sub(smoothstep(FRESH[2], FRESH[3], day)));
  const aut = smoothstep(AUTUMN_DAYS[0], AUTUMN_DAYS[1], day).mul(float(1).sub(smoothstep(AUTUMN_DAYS[2], AUTUMN_DAYS[3], day)));
  const leafy = mix(mix(v3(SUMMER[q]), v3(SPRING[q]), fresh), v3(AUTUMN[q]), aut);
  return mix(mix(v3(WINTER[q]), leafy, leafOn), v3(EVERGREEN), EVERGREEN_SHARE[q]);
}

// The ground's colour from the cover fractions (ca = cove, oak, meadow, riparian; cw = wetland),
// over bare ground for the rest; `mottle` in -1..1 gives the canopy its texture.
export function coverColour(ca, cw, bareGround, day, mottle) {
  const ctot = clamp(ca.x.add(ca.y).add(ca.z).add(ca.w).add(cw), 0, 1);
  const wet = mix(communityColour(4, day), v3(WETLAND_OCHRE), smoothstep(0.2, 0.7, mottle).mul(0.5));
  const plants = communityColour(0, day).mul(ca.x).add(communityColour(1, day).mul(ca.y)).add(communityColour(2, day).mul(ca.z))
    .add(communityColour(3, day).mul(ca.w)).add(wet.mul(cw));
  return plants.add(bareGround.mul(float(1).sub(ctot)));
}

// The same colours on the CPU (for the map legend).
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
export function communityColourCPU(q, day) {
  const leafOn = ss(GREEN_UP[0], GREEN_UP[1], day) * (1 - ss(LEAF_FALL[0], LEAF_FALL[1], day));
  const fresh = ss(FRESH[0], FRESH[1], day) * (1 - ss(FRESH[2], FRESH[3], day));
  const aut = ss(AUTUMN_DAYS[0], AUTUMN_DAYS[1], day) * (1 - ss(AUTUMN_DAYS[2], AUTUMN_DAYS[3], day));
  const leafy = lerp(lerp(SUMMER[q], SPRING[q], fresh), AUTUMN[q], aut);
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

// Tree sizes per community (m): height, its spread, crown radius. Canopy about 25-30 m (decision 36).
const TREE = [
  { h: 29, dh: 5, r: 6.0 },    // cove: tall tulip poplars and oaks
  { h: 21, dh: 4, r: 5.0 },    // oak-pine on dry slopes
  null,                        // meadow: no trees
  { h: 17, dh: 5, r: 5.5 },    // riparian: sycamore, willow, alder
  null,                        // wetland
];
const CONIFER_H = [24, 19];    // m; hemlock in coves, pines on dry slopes
export const SLOT_M = 9;       // m between tree candidates (crowns about touch: a closed canopy); chosen
export const SLOTS_ACROSS = 420;   // slots across the window round the target (3.8 km); chosen for frame time
const FADE_FROM = 0.75;        // trees thin out from this fraction of the window's half-width; chosen
const NEAR_M = [900, 1800];    // m (drawn) from the camera: trees full size within the first, gone beyond the second (farther, a crown is under a pixel and the ground's cover colour carries the forest); chosen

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
  // opts: { camera (uniform vec3 of the camera position), renderer, terrain, ecology, exaggeration, day, hazeOn, haze: { near, distance, max, colour }, sun (Vector3) }
  constructor(opts) {
    Object.assign(this, opts);
    const t = this.terrain, N = t.size, dx = t.cellSize, L = t.extent;
    const S = SLOTS_ACROSS, K = S * S;
    this.count = K;
    this.focus = uniform(new Vector2(L / 2, L / 2));
    this.cameraPos = uniform(new Vector3());
    this.inst = instancedArray(K * 2, 'vec4');   // [2i] world x, drawn ground y, world z, size (0: none); [2i+1] community, evergreen 0/1, height m, colour jitter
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
        const wx = gx.add(mix(0.15, 0.85, hash(hx, hz, 0))).mul(SLOT_M), wz = gz.add(mix(0.15, 0.85, hash(hx, hz, 1))).mul(SLOT_M);
        const cx = int(floor(wx.div(dx))), cz = int(floor(wz.div(dx)));
        const k = at(cx, cz);
        const ca = eco.cover.element(k);
        // Ground under the tree, bilinear between cell centres.
        const fx = wx.div(dx).sub(0.5), fz = wz.div(dx).sub(0.5);
        const x0 = int(floor(fx)), z0 = int(floor(fz)), tx = fract(fx), tz = fract(fz);
        const g = (x, z) => { const j = at(x, z); return H.element(j).add(Z.element(j)); };
        const h = mix(mix(g(x0, z0), g(x0.add(1), z0), tx), mix(g(x0, z0.add(1)), g(x0.add(1), z0.add(1)), tx), tz);
        // Community by the cover fractions; trees only for cove, oak-pine, riparian.
        const u = hash(hx, hz, 2), c0 = ca.x, c1 = c0.add(ca.y), c2 = c1.add(ca.z), c3 = c2.add(ca.w);
        const q = select(u.lessThan(c0), float(0), select(u.lessThan(c1), float(1), select(u.lessThan(c2), float(2), select(u.lessThan(c3), float(3), float(-1)))));
        const isTree = q.equal(0).or(q.equal(1)).or(q.equal(3));
        const shareEv = select(q.equal(0), float(EVERGREEN_SHARE[0]), select(q.equal(1), float(EVERGREEN_SHARE[1]), float(0)));
        const ever = select(hash(hx, hz, 3).lessThan(shareEv), float(1), float(0));
        const hMean = select(q.equal(0), float(TREE[0].h), select(q.equal(1), float(TREE[1].h), float(TREE[3].h)));
        const hSpread = select(q.equal(0), float(TREE[0].dh), select(q.equal(1), float(TREE[1].dh), float(TREE[3].dh)));
        const hc = select(ever.greaterThan(0.5), select(q.equal(0), float(CONIFER_H[0]), float(CONIFER_H[1])), hMean);
        const height = hc.add(hash(hx, hz, 4).sub(0.5).mul(2).mul(hSpread));
        const inside = wx.greaterThan(0).and(wz.greaterThan(0)).and(wx.lessThan(L)).and(wz.lessThan(L));
        const fromFocus = vec2(wx, wz).sub(this.focus).length().div(S * SLOT_M / 2);
        const fade = float(1).sub(smoothstep(FADE_FROM, 1, fromFocus));
        const near = float(1).sub(smoothstep(NEAR_M[0], NEAR_M[1], vec3(wx, h.mul(ex), wz).sub(this.cameraPos).length()));
        const size = select(isTree.and(inside), fade.mul(near), float(0));
        this.inst.element(i.mul(2)).assign(vec4(wx, h.mul(ex), wz, size));
        this.inst.element(i.mul(2).add(1)).assign(vec4(q, ever, height, hash(hx, hz, 5)));
      });
    })().compute(K, [64]);

    this.group = new Group();
    this.broad = this._mesh(false);
    this.conifer = this._mesh(true);
    this.group.add(this.broad, this.conifer);
  }

  _mesh(conifer) {
    const geo = conifer
      ? joined([[new ConeGeometry(1, 1, 7, 1, true).translate(0, 0.5, 0), 0], [new CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0), 1]])
      : joined([[new IcosahedronGeometry(1, 1), 0], [new CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0), 1]]);
    geo.instanceCount = this.count;
    const A = storage(this.inst.value, 'vec4', this.count * 2).toReadOnly();
    const i = int(instanceIndex);
    const a = A.element(i.mul(2)), b = A.element(i.mul(2).add(1));
    const local = attribute('position', 'vec3'), nrm = attribute('normal', 'vec3'), part = attribute('part', 'float');
    const height = b.z, isCrown = part.lessThan(0.5);
    const keep = select(conifer ? b.y.greaterThan(0.5) : b.y.lessThan(0.5), a.w, float(0));
    const q = b.x, r = select(q.equal(0), float(TREE[0].r), select(q.equal(1), float(TREE[1].r), float(TREE[3].r)));
    // Crown: broadleaf an ellipsoid over the top 70 % of the height; conifer a cone from 15 %.
    // Trunk: a thin post to the crown.
    let p;
    if (conifer) {
      const cone = vec3(local.x.mul(r.mul(0.55)), local.y.mul(height.mul(0.85)).add(height.mul(0.15)), local.z.mul(r.mul(0.55)));
      const trunk = vec3(local.x.mul(0.35), local.y.mul(height.mul(0.2)), local.z.mul(0.35));
      p = select(isCrown, cone, trunk);
    } else {
      const crown = vec3(local.x.mul(r), local.y.mul(height.mul(0.35)).add(height.mul(0.65)), local.z.mul(r));
      const trunk = vec3(local.x.mul(0.4), local.y.mul(height.mul(0.4)), local.z.mul(0.4));
      p = select(isCrown, crown, trunk);
    }
    const world = vec3(a.x, a.y, a.z).add(p.mul(keep));
    const mat = new MeshBasicNodeMaterial();
    mat.positionNode = world;
    const vN = varying(nrm, 'vPlantNormal'), vUp = varying(local.y.mul(0.5).add(0.5), 'vPlantUp');
    const vQ = varying(q, 'vPlantQ'), vJit = varying(b.w, 'vPlantJitter'), vCrown = varying(select(isCrown, float(1), float(0)), 'vPlantCrown');
    const vDrawn = varying(world, 'vPlantDrawn');
    const sun = vec3(this.sun.x, this.sun.y, this.sun.z), day = this.day, hz = this.haze;
    mat.colorNode = Fn(() => {
      const n = normalize(vN);
      const leaves = conifer ? vec3(EVERGREEN[0], EVERGREEN[1], EVERGREEN[2])
        : select(vQ.equal(0), communityColour(0, day), select(vQ.equal(1), communityColour(1, day), communityColour(3, day)));
      // Each crown a little different: brightness and a slight warm or cool shift.
      const jit = vJit.sub(0.5);
      const reddish = select(vJit.greaterThan(1 - AUTUMN_RED_SHARE), autumnWeight(day).mul(0.75), float(0));
      const crown = mix(leaves, vec3(AUTUMN_RED[0], AUTUMN_RED[1], AUTUMN_RED[2]), conifer ? float(0) : reddish).mul(float(1).add(jit.mul(0.16))).add(vec3(jit.mul(0.03), 0, jit.mul(-0.03)));
      const col = select(vCrown.greaterThan(0.5), crown, vec3(0.24, 0.19, 0.15));
      // Soft shaded crowns: warm sun wrapped a little past the terminator, cool sky, darker beneath.
      const ndl = max(dot(n, sun).mul(0.8).add(0.2), 0);
      const light = vec3(0.55, 0.64, 0.80).mul(n.y.mul(0.5).add(0.5)).mul(0.55).add(vec3(1.25, 1.14, 0.98).mul(ndl)).mul(vUp.mul(0.3).add(0.75));
      const lit = col.mul(light);
      const dist = vDrawn.sub(cameraPosition).length();
      const haze = float(1).sub(exp(max(dist.sub(hz.near), 0).div(-hz.distance))).mul(hz.max).mul(this.hazeOn);
      return mix(lit, vec3(hz.colour[0], hz.colour[1], hz.colour[2]), haze);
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
    this.renderer.compute(this.place);
  }

  dispose() {
    for (const m of [this.broad, this.conifer]) { m.geometry.dispose(); m.material.dispose(); }
    this.inst.value.dispose?.();
  }
}
