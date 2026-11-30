// Grass and reeds near the camera (open item 10, decision 71): tufts of a few blades on meadow and
// reeds on wetland, in the same restrained drawn style as the trees (one colour per community,
// varied in value), only within a few hundred metres of the camera; farther out the ground's
// cover colour carries the meadow, as it carries the forest beyond the trees.
//
// One instanced mesh. Each instance is a slot in a square window round the camera's ground point;
// the vertex shader finds its place, community and size from a stable hash of the slot (no compute
// pass): a tuft where the cell's meadow cover wins the draw, reeds where its wetland cover does,
// nothing elsewhere (zero size). Hidden with the trees (the map, saver, phones).

import { InstancedBufferGeometry, BufferAttribute, Mesh, MeshBasicNodeMaterial, Vector2 } from 'three';
import {
  Fn, instanceIndex, int, float, vec2, vec3, uniform, varying, attribute, max, min, mix, smoothstep,
  clamp, floor, fract, sin, cos, dot, normalize, exp, select, cameraPosition,
} from 'three/tsl';
import { communityColour, WETLAND_OCHRE } from './plants.js';

export const GRASS_SLOT_M = 1;            // m between tuft candidates; chosen (a tuft about every metre: a sward from a few tens of metres)
export const GRASS_SLOTS = 320;           // slots across the window round the camera's ground point (320 m); chosen for frame time
export const GRASS_NEAR_M = [100, 220];   // m (drawn) from the camera: tufts full size within the first, gone beyond the second; chosen (farther, a tuft is a pixel or two)
const BLADES = 7;                         // blades a tuft; chosen
const TUFT_H_M = [0.6, 1.6];              // m, meadow grass in summer (tall fescue, little bluestem, orchard grass) and wetland reeds (cattail, soft rush); chosen
const TUFT_H_SPREAD = 0.35;               // each tuft's height varies this much (fraction); chosen
const TUFT_R_M = [0.45, 0.35];            // m, half-spread of a tuft's blades at their base; chosen
const BLADE_W_M = [0.14, 0.09];           // m, a blade's width at its base; chosen
const BLADE_LEAN = [0.35, 0.15];          // how far a blade leans out from the tuft (fraction of its height); reeds stand straighter; chosen
const GRASS_GAIN = 1.05;                  // the blades' light, so a sward seen from above matches the ground's meadow colour; chosen by eye against the ground

// A tuft: BLADES thin triangles round the centre, each from a base pair to a tip. Local position:
// x across the blade (m at the base, scaled per community), y height fraction (0 base, 1 tip),
// z the blade's index (its angle round the tuft).
function tuftGeometry() {
  const pos = [];
  for (let b = 0; b < BLADES; b++) pos.push(-0.5, 0, b, 0.5, 0, b, 0, 1, b);
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  return geo;
}

export class Grass {
  // opts: { renderer, terrain, ecology, exaggeration, day, hazeOn, haze: { near, distance, max, colour }, sun (Vector3) }
  constructor(opts) {
    Object.assign(this, opts);
    const t = this.terrain, N = t.size, dx = t.cellSize, L = t.extent, S = GRASS_SLOTS;
    this.origin = uniform(new Vector2());   // global slot (x, z) of the window's corner
    const H = t.heightReadOnly(), Z = t.changeReadOnly();
    const eco = this.ecology.drawNodes();
    const at = (x, y) => clamp(y, int(0), int(N - 1)).mul(N).add(clamp(x, int(0), int(N - 1)));
    const hash = (a, b, s) => fract(sin(dot(vec2(a, b), vec2(12.9898 + s, 78.233 + 2 * s))).mul(43758.5453));
    const ex = this.exaggeration;

    const geo = tuftGeometry();
    geo.instanceCount = S * S;
    const j = int(instanceIndex);
    const gx = this.origin.x.add(float(j.mod(S))), gz = this.origin.y.add(float(j.div(S)));
    const hx = gx.mod(4096), hz = gz.mod(4096);
    const wx = gx.add(hash(hx, hz, 20)).mul(GRASS_SLOT_M), wz = gz.add(hash(hx, hz, 21)).mul(GRASS_SLOT_M);
    const cx = int(floor(wx.div(dx))), cz = int(floor(wz.div(dx))), k = at(cx, cz);
    const ca = eco.cover.element(k), cw = eco.wetland.element(k);
    const u = hash(hx, hz, 22);
    const isMeadow = u.lessThan(ca.z), isReed = u.greaterThanEqual(ca.z).and(u.lessThan(ca.z.add(cw)));
    // Ground under the tuft, bilinear between cell centres, drawn (exaggerated) height.
    const fx = wx.div(dx).sub(0.5), fz = wz.div(dx).sub(0.5);
    const x0 = int(floor(fx)), z0 = int(floor(fz)), tx = fract(fx), tz = fract(fz);
    const g = (x, z) => { const i = at(x, z); return H.element(i).add(Z.element(i)); };
    const gy = mix(mix(g(x0, z0), g(x0.add(1), z0), tx), mix(g(x0, z0.add(1)), g(x0.add(1), z0.add(1)), tx), tz).mul(ex);
    const kx = ex.div(2 * dx);
    const gn = normalize(vec3(g(cx.sub(1), cz).sub(g(cx.add(1), cz)).mul(kx), 1, g(cx, cz.sub(1)).sub(g(cx, cz.add(1))).mul(kx)));
    const inside = wx.greaterThan(0).and(wz.greaterThan(0)).and(wx.lessThan(L)).and(wz.lessThan(L));
    const dist = vec3(wx, gy, wz).sub(cameraPosition).length();
    const near = float(1).sub(smoothstep(GRASS_NEAR_M[0], GRASS_NEAR_M[1], dist));
    const shown = isMeadow.or(isReed).and(inside).and(hash(hx, hz, 23).lessThan(near));
    const size = select(shown, near.mul(0.4).add(0.6), float(0));   // tufts shrink a little as they thin out
    const reed = select(isReed, float(1), float(0));
    const height = mix(float(TUFT_H_M[0]), float(TUFT_H_M[1]), reed).mul(float(1).add(hash(hx, hz, 24).sub(0.5).mul(2 * TUFT_H_SPREAD))).mul(size);
    const spread = mix(float(TUFT_R_M[0]), float(TUFT_R_M[1]), reed).mul(size), bw = mix(float(BLADE_W_M[0]), float(BLADE_W_M[1]), reed).mul(size);
    const lean = mix(float(BLADE_LEAN[0]), float(BLADE_LEAN[1]), reed);
    // Each blade at its angle round the tuft (the tuft turned by its hash), its base off the centre,
    // leaning outward toward its tip, which narrows to a point.
    const local = attribute('position', 'vec3');
    const ang = local.z.mul(2 * Math.PI / BLADES).add(hash(hx, hz, 25).mul(2 * Math.PI)).add(hash(local.z, hx, 26).mul(0.8));
    const dir = vec2(cos(ang), sin(ang)), across = vec2(dir.y.negate(), dir.x);
    const baseOff = dir.mul(spread.mul(hash(local.z, hz, 27).mul(0.7).add(0.3)));
    const yF = local.y;
    const offXZ = baseOff.add(dir.mul(height.mul(lean).mul(yF))).add(across.mul(local.x.mul(bw).mul(float(1).sub(yF))));
    const world = vec3(wx.add(offXZ.x), gy.add(height.mul(yF)), wz.add(offXZ.y));

    const mat = new MeshBasicNodeMaterial();
    mat.side = 2;   // both sides of a blade
    mat.positionNode = world;
    const vUp = varying(yF, 'vGrassUp'), vReed = varying(reed, 'vGrassReed'), vJit = varying(hash(hx, hz, 28), 'vGrassJitter');
    const vGround = varying(gn, 'vGrassGround'), vDrawn = varying(world, 'vGrassDrawn');
    const sun = vec3(this.sun.x, this.sun.y, this.sun.z), hz2 = this.haze;
    mat.colorNode = Fn(() => {
      const v = vJit.mul(2).sub(1);
      const reedCol = mix(communityColour(4, this.day, v), vec3(WETLAND_OCHRE[0], WETLAND_OCHRE[1], WETLAND_OCHRE[2]), fract(vJit.mul(5.3)).mul(0.5));
      const col = select(vReed.greaterThan(0.5), reedCol, communityColour(2, this.day, v));
      // The slope's light as the ground is lit, darker toward each tuft's base (the sward shades it).
      const gN = normalize(vGround);
      const slopeLight = vec3(0.55, 0.64, 0.80).mul(gN.y.mul(0.5).add(0.5)).mul(0.55).add(vec3(1.25, 1.14, 0.98).mul(max(dot(gN, sun), 0)));
      const lit = col.mul(slopeLight).mul(vUp.mul(0.45).add(0.6)).mul(GRASS_GAIN);
      const d = vDrawn.sub(cameraPosition).length();
      const haze = float(1).sub(exp(max(d.sub(hz2.near), 0).div(hz2.distance.negate()))).mul(hz2.max).mul(this.hazeOn);
      return mix(lit, vec3(hz2.colour[0], hz2.colour[1], hz2.colour[2]), haze);
    })();
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
  }

  // Any tuft within reach? (Otherwise hidden: the instances would run at zero size.) The camera
  // near the ground it looks at: within the fade distance of its target, above and across.
  inReach(target, camera) {
    return camera.y - target.y < GRASS_NEAR_M[1] && Math.hypot(camera.x - target.x, camera.z - target.z) < GRASS_NEAR_M[1] + GRASS_SLOTS * GRASS_SLOT_M / 2;
  }
  update(camera) {
    this.origin.value.set(Math.floor(camera.x / GRASS_SLOT_M) - GRASS_SLOTS / 2, Math.floor(camera.z / GRASS_SLOT_M) - GRASS_SLOTS / 2);
  }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
