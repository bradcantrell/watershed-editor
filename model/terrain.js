// Terrain model: a height field in a GPU storage buffer, the kernels that
// fill and sculpt it, and a GPU picker that finds where a ray meets it.
// No DOM, no rendering. Heights are in metres; x and z are in metres with
// cell (i, j) centred at ((i + 0.5) dx, (j + 0.5) dx). Row j runs along z,
// and z = 0 is the north edge.

import {
  Fn, If, Loop, instancedArray, storage, uniform, instanceIndex,
  int, uint, float, vec2, vec3, vec4,
  floor, fract, mix, clamp, abs, pow, cos, sin, dot, max, select,
  atomicMin, atomicLoad, atomicStore, PI,
} from 'three/tsl';
import { Vector3 } from 'three';
import * as C from './constants.js';
import { conditionDem, carveValleys, ALL_EDGES_OPEN } from './fill.js';

const NO_HIT = 0xffffffff;

export class Terrain {
  constructor(renderer, size = C.DEFAULT_GRID_SIZE, cellSize = C.CELL_SIZE_M) {
    // The page offers GRID_SIZES; checks may also use smaller powers of two (256, 512) for speed.
    if (!C.GRID_SIZES.includes(size) && !C.TEST_GRID_SIZES.includes(size)) throw new Error(`Terrain: grid size ${size} is not one of ${[...C.TEST_GRID_SIZES, ...C.GRID_SIZES]}`);
    this.renderer = renderer;
    this.size = size;
    this.cellSize = cellSize;
    this.extent = size * cellSize;          // m, side of the square
    this.cellCount = size * size;
    this.openEdges = { ...ALL_EDGES_OPEN };  // edges water may leave by; the fill and the water model share this

    // The ground surface is height + change. Sculpting edits height; erosion, deposition and
    // slumping edit change. Small erosion steps added straight onto heights of hundreds of
    // metres would be lost to float32 rounding; kept apart they are not, and change is also
    // the cut-and-fill map.
    this.height = instancedArray(this.cellCount, 'float');   // m
    this.change = instancedArray(this.cellCount, 'float');   // m, bed change since the landscape was made (+ fill, - cut)
    this.soil = instancedArray(this.cellCount, 'float');     // m, loose soil over the bedrock
    this.scratch = instancedArray(this.cellCount, 'float');
    this.pick = instancedArray(1, 'vec4');            // xyz = hit point (m), w = 1 if hit
    this.flattenTarget = instancedArray(1, 'float');  // m
    this.firstHit = instancedArray(1, 'uint').toAtomic();
    this.linePrev = instancedArray(1, 'vec4');        // the pick one step back along a line stroke
    this.lineStart = instancedArray(1, 'vec4');       // the pick where the line stroke started
    // Undo: snapshots of height, change and soil kept on the GPU, in a ring.
    this.undoSlots = size <= 1024 ? C.UNDO_STEPS : C.UNDO_STEPS_LARGE;
    this.undoH = instancedArray(this.cellCount * this.undoSlots, 'float');
    this.undoZ = instancedArray(this.cellCount * this.undoSlots, 'float');
    this.undoT = instancedArray(this.cellCount * this.undoSlots, 'float');
    this.undo = { head: 0, count: 0 };

    this.u = {
      seed: uniform(C.DEFAULT_SEED, 'uint'),
      flatHeight: uniform(C.FLAT_SLAB_HEIGHT_M),
      rayOrigin: uniform(new Vector3()),
      rayDir: uniform(new Vector3(0, -1, 0)),
      rayStart: uniform(0),          // m along the ray where it enters the search box
      rayEnd: uniform(0),            // m along the ray where it leaves
      rayStep: uniform(C.PICK_STEP_CELLS * cellSize),
      radius: uniform(C.BRUSH_DEFAULT_RADIUS_M),
      raise: uniform(0),             // m added at the brush centre this step
      relax: uniform(0),             // fraction (0..1) of the way to the smoothed / target height at the centre
      soilStart: uniform(C.SOIL_DEFAULT_THICKNESS_M),
      soilSteady: uniform(0),        // 1: a production steady state (soilStart everywhere, none on slopes steeper than soil can stand); 0: thinning linearly to none at the angle of repose
      lineMode: uniform(0),          // 1 wall, -1 channel
      lineHeight: uniform(C.LINE_DEFAULT_HEIGHT_M),
      lineDepth: uniform(C.LINE_DEFAULT_DEPTH_M),
      lineHalf: uniform(C.LINE_DEFAULT_WIDTH_M / 2),
      undoSlot: uniform(0, 'int'),
    };

    this.brush = { radius: C.BRUSH_DEFAULT_RADIUS_M, strength: C.BRUSH_DEFAULT_STRENGTH };
    this._build();
    this.renderer.compute(this.k.resetPick);
  }

  // ---- kernels -----------------------------------------------------------

  _build() {
    const N = this.size, dx = this.cellSize, total = this.cellCount, L = this.extent;
    const H = this.height, Z = this.change, T = this.soil, S = this.scratch, u = this.u;
    const wg = [C.WORKGROUP_SIZE];

    const cellXY = (i) => ({ x: i.mod(N), y: i.div(N) });
    const cellCentre = (x, y) => vec2(float(x).add(0.5), float(y).add(0.5)).mul(dx);
    const idx = (x, y) => clamp(y, int(0), int(N - 1)).mul(N).add(clamp(x, int(0), int(N - 1)));
    const ground = (k) => H.element(k).add(Z.element(k));
    const groundAt = (x, y) => ground(idx(x, y));
    this._ground = ground;
    this._idx = idx;

    // Bilinear ground height at a world position (m), clamped at the edges.
    const sampleHeight = (p) => {
      const g = p.div(dx).sub(0.5);
      const g0 = floor(g), f = fract(g);
      const x0 = int(g0.x), y0 = int(g0.y);
      const a = groundAt(x0, y0), b = groundAt(x0.add(1), y0);
      const c = groundAt(x0, y0.add(1)), d = groundAt(x0.add(1), y0.add(1));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    };
    this._sampleHeight = sampleHeight;
    this._cellCentre = cellCentre;

    // Brush weight: 1 at the centre, a cosine falloff, exactly 0 at and beyond the radius.
    const hit = this.pick.element(0);
    const brushWeight = (p) => {
      const d = p.sub(hit.xz).length();
      const w = cos(d.div(u.radius).mul(PI)).mul(0.5).add(0.5);
      return select(d.lessThan(u.radius).and(hit.w.greaterThan(0.5)), w, float(0));
    };
    this._brushWeight = brushWeight;   // shared with the water model's rain brush

    const perCell = (body) => Fn(() => {
      const i = int(instanceIndex);
      If(i.lessThan(total), () => body(i));
    })().compute(total, wg);

    // Integer hash (deterministic on every GPU) and value noise for the generated landscape.
    const hash = (ix, iy, seed) => {
      let h = uint(ix).mul(uint(0x8da6b343)).bitXor(uint(iy).mul(uint(0xd8163841))).bitXor(seed.mul(uint(0xcb1ab31f)));
      h = h.bitXor(h.shiftRight(uint(13))).mul(uint(0x5bd1e995));
      h = h.bitXor(h.shiftRight(uint(15)));
      return float(h.shiftRight(uint(8))).mul(1 / 16777216);
    };
    // Gradient noise (Perlin style): a random direction at each lattice corner,
    // quintic fade. Value noise was tried first and gave square, grid-aligned blocks.
    // Returns roughly -0.7 .. 0.7.
    const gradNoise = (p, seed) => {
      const i = floor(p), f = fract(p);
      const s = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10));
      const ix = int(i.x), iy = int(i.y);
      const corner = (ox, oy) => {
        const a = hash(ix.add(ox), iy.add(oy), seed).mul(2 * Math.PI);
        return dot(vec2(cos(a), sin(a)), f.sub(vec2(ox, oy)));
      };
      return mix(mix(corner(0, 0), corner(1, 0), s.x), mix(corner(0, 1), corner(1, 1), s.x), s.y);
    };

    this.k = {};

    this.k.flat = perCell((i) => { H.element(i).assign(u.flatHeight); });
    this.k.touch = Fn(() => { S.element(0).assign(H.element(0)); })().compute(1);
    // A new start: no change yet, and the starting soil everywhere.
    // New ground: no change yet, and loose soil that thins with slope (SOIL_THINS_WITH_SLOPE).
    const tanRepose = Math.tan(C.REPOSE_ANGLE_DEG * Math.PI / 180);
    this.k.resetGround = perCell((i) => {
      const x = i.mod(N), y = i.div(N);
      Z.element(i).assign(0);
      const hx = H.element(this._idx(x.add(1), y)).sub(H.element(this._idx(x.sub(1), y))).div(2 * dx);
      const hz = H.element(this._idx(x, y.add(1))).sub(H.element(this._idx(x, y.sub(1)))).div(2 * dx);
      const slope = hx.mul(hx).add(hz.mul(hz)).sqrt();
      const linear = C.SOIL_THINS_WITH_SLOPE ? max(float(1).sub(slope.div(tanRepose)), 0) : float(1);
      const mantled = float(C.SOIL_MANTLED_MAX_GRADIENT).sub(slope).div(C.SOIL_MANTLED_TAPER * C.SOIL_MANTLED_MAX_GRADIENT).clamp(0, 1);
      T.element(i).assign(u.soilStart.mul(u.soilSteady.greaterThan(0.5).select(mantled, linear)));
    });
    this.k.touchSoil = Fn(() => { S.element(0).assign(T.element(0)); })().compute(1);
    this.k.touchChange = Fn(() => { S.element(0).assign(Z.element(0)); })().compute(1);

    this.k.generate = perCell((i) => {
      const { x, y } = cellXY(i);
      const p = cellCentre(x, y);
      const uu = p.x.div(L), vv = p.y.div(L);
      // Fractal noise, billow or ridged (GEN_NOISE).
      const q = p.div(C.GEN_NOISE_WAVELENGTH_M).add(vec2(37.1, 11.7));
      let ridged = float(0), amp = 0.5, freq = 1, norm = 0;
      for (let o = 0; o < C.GEN_OCTAVES; o++) {
        // Turn each octave by a different angle so no lattice lines up with the grid.
        const ang = 0.6 + o * 1.17, ca = Math.cos(ang), sa = Math.sin(ang);
        const qo = q.mul(freq);
        const rq = vec2(qo.x.mul(ca).sub(qo.y.mul(sa)), qo.x.mul(sa).add(qo.y.mul(ca))).add(o * 17.3);
        const n = gradNoise(rq, u.seed.add(uint(o)));
        // Billow noise (C.GEN_NOISE = 'billow'): valleys along the lines where the noise crosses
        // zero, which are long and winding, and rounded hills between. Ridged noise ('ridged') puts
        // the valleys at the noise's peaks instead, which are round: they made round basins that
        // filled into round flat lakes (the lake district, and the soft round blotches).
        const billow = C.GEN_NOISE === 'billow' || (C.GEN_NOISE === 'mixed' && o < C.GEN_BILLOW_OCTAVES);
        const r = billow ? pow(abs(n).mul(1.4), 0.75) : float(1).sub(abs(n).mul(1.4)).mul(float(1).sub(abs(n).mul(1.4)));
        ridged = ridged.add(r.mul(amp));
        norm += amp; amp *= C.GEN_PERSISTENCE; freq *= 2;
      }
      ridged = ridged.div(norm);
      const regional = float(C.GEN_REGIONAL_RISE_M).mul(float(1).sub(vv));            // rises to the north
      const valley = float(C.GEN_VALLEY_WALL_M).mul(pow(abs(uu.mul(2).sub(1)), 1.5));  // central valley running north-south
      const relief = float(C.GEN_RELIEF_M).mul(ridged).mul(float(1).sub(vv).mul(0.65).add(0.35));
      H.element(i).assign(regional.add(valley).add(relief).add(C.GEN_BASE_HEIGHT_M));
    });

    // Ground added by a brush is loose soil; ground taken away takes soil first.
    const addGround = (i, dh) => {
      H.element(i).addAssign(dh);
      T.element(i).assign(max(T.element(i).add(dh), 0));
    };

    // Raise (u.raise > 0) or lower (u.raise < 0).
    this.k.raise = perCell((i) => {
      const { x, y } = cellXY(i);
      const w = brushWeight(cellCentre(x, y));
      addGround(i, w.mul(u.raise));
    });

    // Smooth: one pass relaxes the ground toward the mean of its 3x3 block (new height into scratch), then copies back.
    this.k.smoothA = perCell((i) => {
      const { x, y } = cellXY(i);
      const w = brushWeight(cellCentre(x, y));
      const sum = float(0).toVar();
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) sum.addAssign(groundAt(x.add(ox), y.add(oy)));
      const g = ground(i);
      S.element(i).assign(mix(g, sum.div(9), w.mul(u.relax)).sub(g));   // the change of ground
    });
    this.k.smoothB = perCell((i) => { addGround(i, S.element(i)); });

    // Flatten toward the height that was under the brush when the stroke started.
    this.k.captureTarget = Fn(() => {
      If(hit.w.greaterThan(0.5), () => { this.flattenTarget.element(0).assign(sampleHeight(hit.xz)); });
    })().compute(1);
    this.k.flatten = perCell((i) => {
      const { x, y } = cellXY(i);
      const w = brushWeight(cellCentre(x, y));
      const g = ground(i);
      addGround(i, mix(g, this.flattenTarget.element(0), w.mul(u.relax)).sub(g));
    });

    // Line tools (wall, channel): applied segment by segment between the last pick and this one,
    // so a stroke leaves an unbroken line. A wall's top is level, at the ground where the stroke
    // started plus the wall height; a channel's floor follows the ground along the stroke, the depth
    // below it. Both have a flat part across the line width and sides of LINE_SIDE_SLOPE.
    const prev = this.linePrev.element(0), start = this.lineStart.element(0);
    this.k.lineBegin = Fn(() => {
      If(hit.w.greaterThan(0.5), () => { prev.assign(hit); start.assign(hit); });
    })().compute(1);
    this.k.lineAdvance = Fn(() => { If(hit.w.greaterThan(0.5), () => { prev.assign(hit); }); })().compute(1);
    this.k.lineApply = perCell((i) => {
      const { x, y } = cellXY(i);
      const p = cellCentre(x, y);
      If(hit.w.greaterThan(0.5).and(prev.w.greaterThan(0.5)), () => {
        const a = prev.xz, ab = hit.xz.sub(a);
        const len2 = max(dot(ab, ab), 1e-6);
        const tt = clamp(dot(p.sub(a), ab).div(len2), 0, 1);
        const d = p.sub(a.add(ab.mul(tt))).length();
        const side = max(d.sub(u.lineHalf), 0).mul(C.LINE_SIDE_SLOPE);
        const g = ground(i);
        If(u.lineMode.greaterThan(0), () => {
          const target = start.y.add(u.lineHeight).sub(side);
          If(target.greaterThan(g), () => { addGround(i, target.sub(g)); });
        }).Else(() => {
          const target = mix(prev.y, hit.y, tt).sub(u.lineDepth).add(side);
          If(target.lessThan(g), () => { addGround(i, target.sub(g)); });
        });
      });
    });

    // Undo ring: copy the ground into slot u.undoSlot, or back from it.
    const slotIdx = (i) => u.undoSlot.mul(total).add(i);
    this.k.undoSave = perCell((i) => {
      this.undoH.element(slotIdx(i)).assign(H.element(i)); this.undoZ.element(slotIdx(i)).assign(Z.element(i)); this.undoT.element(slotIdx(i)).assign(T.element(i));
    });
    this.k.undoLoad = perCell((i) => {
      H.element(i).assign(this.undoH.element(slotIdx(i))); Z.element(i).assign(this.undoZ.element(slotIdx(i))); T.element(i).assign(this.undoT.element(slotIdx(i)));
    });

    // Picker. Many threads each test one sample along the ray; the earliest sample
    // below the ground wins (atomicMin). One thread then refines by bisection.
    const first = this.firstHit.element(0);
    const below = (t) => {
      const p = vec3(u.rayOrigin).add(vec3(u.rayDir).mul(t));
      return p.y.lessThanEqual(sampleHeight(p.xz));
    };
    this.k.resetPick = Fn(() => { atomicStore(first, uint(NO_HIT)); })().compute(1);
    this.k.pickMarch = Fn(() => {
      const k = instanceIndex;
      const t = u.rayStart.add(float(k).mul(u.rayStep));
      If(t.lessThanEqual(u.rayEnd).and(below(t)), () => { atomicMin(first, k); });
    })().compute(C.PICK_SAMPLES, wg);
    this.k.pickRefine = Fn(() => {
      const k = atomicLoad(first).toVar();
      If(k.equal(uint(NO_HIT)), () => {
        this.pick.element(0).assign(vec4(0, 0, 0, 0));
      }).Else(() => {
        const hi = u.rayStart.add(float(k).mul(u.rayStep)).toVar();
        const lo = max(u.rayStart, hi.sub(u.rayStep)).toVar();
        Loop(C.PICK_REFINE_STEPS, () => {
          const mid = lo.add(hi).mul(0.5);
          If(below(mid), () => { hi.assign(mid); }).Else(() => { lo.assign(mid); });
        });
        const p = vec3(u.rayOrigin).add(vec3(u.rayDir).mul(hi));
        this.pick.element(0).assign(vec4(p.x, sampleHeight(p.xz), p.z, 1));
      });
      atomicStore(first, uint(NO_HIT));
    })().compute(1);
  }

  // ---- starting terrain ----------------------------------------------------

  makeFlat(height = C.FLAT_SLAB_HEIGHT_M) {
    this.u.flatHeight.value = height;
    this.renderer.compute([this.k.flat, this.k.resetGround]);
  }

  // Generated landscape. The noise is made on the GPU; then, once, the heights
  // come back to the CPU so pits can be filled, and go up again.
  async generate(seed = C.DEFAULT_SEED, { fill = C.GEN_FILL_DEPRESSIONS } = {}) {
    this.u.seed.value = seed >>> 0;
    this.renderer.compute([this.k.generate, this.k.resetGround]);
    this.lastFill = null;
    if (!fill) return;
    const h = await this.readHeights();
    this.lastCarve = C.GEN_CARVE_VALLEYS ? carveValleys(h, this.size, this.openEdges, { ks: C.GEN_VALLEY_KS, theta: C.GEN_VALLEY_THETA, minFraction: C.GEN_VALLEY_MIN_FRACTION, cellSize: this.cellSize, minArea: C.GEN_VALLEY_MIN_AREA_M2, sideSlope: C.GEN_VALLEY_SIDE_SLOPE, maxCut: C.GEN_VALLEY_MAX_CUT_M, blendPasses: C.GEN_VALLEY_BLEND_PASSES }) : null;
    this.lastFill = conditionDem(h, this.size, this.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
    this.setHeights(h);
  }

  // ---- picking -------------------------------------------------------------

  // Find where a ray (model space, metres) first meets the ground. The result
  // stays on the GPU in this.pick; brushes and the view's cursor read it there.
  pickRay(origin, direction) {
    const d = direction.clone().normalize();
    const [t0, t1] = rayBox(origin, d, this.extent, C.PICK_MIN_HEIGHT_M, C.PICK_MAX_HEIGHT_M);
    this.u.rayOrigin.value.copy(origin);
    this.u.rayDir.value.copy(d);
    this.u.rayStart.value = Math.max(t0, 0);
    this.u.rayEnd.value = t1;
    this.renderer.compute([this.k.pickMarch, this.k.pickRefine]);
  }

  // ---- brushes ---------------------------------------------------------------

  setBrush({ radius, strength }) {
    if (radius !== undefined) this.brush.radius = Math.min(C.BRUSH_MAX_RADIUS_M, Math.max(C.BRUSH_MIN_RADIUS_M, radius));
    if (strength !== undefined) this.brush.strength = Math.min(1, Math.max(0, strength));
  }

  // Call at the start of each stroke (flatten remembers the height under the brush).
  beginStroke() { this.renderer.compute(this.k.captureTarget); }

  // Apply one brush step of dt seconds at the last pick. mode: raise | lower | smooth | flatten.
  applyBrush(mode, dt) {
    dt = Math.min(Math.max(dt, 0), C.BRUSH_MAX_STEP_S);
    const s = this.brush.strength, u = this.u;
    u.radius.value = this.brush.radius;
    if (mode === 'raise' || mode === 'lower') {
      u.raise.value = (mode === 'raise' ? 1 : -1) * s * C.BRUSH_MAX_RAISE_RATE_M_PER_S * dt;
      this.renderer.compute(this.k.raise);
    } else if (mode === 'smooth') {
      // Split the relaxation over several passes so wide brushes smooth more than one cell deep.
      u.relax.value = 1 - Math.exp(-s * C.BRUSH_MAX_SMOOTH_RATE_PER_S * dt / C.BRUSH_SMOOTH_PASSES);
      const passes = [];
      for (let n = 0; n < C.BRUSH_SMOOTH_PASSES; n++) passes.push(this.k.smoothA, this.k.smoothB);
      this.renderer.compute(passes);
    } else if (mode === 'flatten') {
      u.relax.value = 1 - Math.exp(-s * C.BRUSH_MAX_FLATTEN_RATE_PER_S * dt);
      this.renderer.compute(this.k.flatten);
    } else {
      throw new Error(`Terrain: unknown brush mode "${mode}"`);
    }
  }

  // Line tools: call lineBegin at the start of a stroke, then lineStep every frame.
  setLine({ height, depth, width } = {}) {
    if (height !== undefined) this.u.lineHeight.value = Math.max(0, height);
    if (depth !== undefined) this.u.lineDepth.value = Math.max(0, depth);
    if (width !== undefined) this.u.lineHalf.value = Math.max(this.cellSize, width) / 2;
  }
  lineBegin() { this.renderer.compute(this.k.lineBegin); }
  lineStep(mode) {
    if (mode !== 'wall' && mode !== 'channel') throw new Error(`Terrain: unknown line tool "${mode}"`);
    this.u.lineMode.value = mode === 'wall' ? 1 : -1;
    this.renderer.compute([this.k.lineApply, this.k.lineAdvance]);
  }

  // Undo: remember the ground before a change; go back to the last one remembered.
  saveUndo() {
    this.u.undoSlot.value = this.undo.head;
    this.renderer.compute(this.k.undoSave);
    this.undo.head = (this.undo.head + 1) % this.undoSlots;
    this.undo.count = Math.min(this.undo.count + 1, this.undoSlots);
  }
  undoLast() {
    if (this.undo.count === 0) return false;
    this.undo.head = (this.undo.head - 1 + this.undoSlots) % this.undoSlots;
    this.undo.count--;
    this.u.undoSlot.value = this.undo.head;
    this.renderer.compute(this.k.undoLoad);
    return true;
  }
  clearUndo() { this.undo.head = 0; this.undo.count = 0; }

  // ---- readback (checks, probes, saving only) ----------------------------------

  async readHeights() {
    return new Float32Array(await this.renderer.getArrayBufferAsync(this.height.value));
  }
  async readPick() {
    const a = new Float32Array(await this.renderer.getArrayBufferAsync(this.pick.value));
    return { x: a[0], y: a[1], z: a[2], hit: a[3] > 0.5 };
  }
  async readChange() { return new Float32Array(await this.renderer.getArrayBufferAsync(this.change.value)); }
  async readSoil() { return new Float32Array(await this.renderer.getArrayBufferAsync(this.soil.value)); }
  // The ground surface, height + change (for checks).
  async readGround() {
    const [h, z] = await Promise.all([this.readHeights(), this.readChange()]);
    for (let k = 0; k < h.length; k++) h[k] += z[k];
    return h;
  }
  // Soil thickness from the CPU (checks, scenes).
  setSoil(array) {
    if (array.length !== this.cellCount) throw new Error('Terrain.setSoil: wrong length');
    const a = this.soil.value; a.array.set(array); a.needsUpdate = true;
    this.renderer.compute(this.k.touchSoil);
  }
  // Ground change from the CPU (opening a saved scene).
  setChange(array) {
    if (array.length !== this.cellCount) throw new Error('Terrain.setChange: wrong length');
    const a = this.change.value; a.array.set(array); a.needsUpdate = true;
    this.renderer.compute(this.k.touchChange);
  }
  async readFlattenTarget() {
    return new Float32Array(await this.renderer.getArrayBufferAsync(this.flattenTarget.value))[0];
  }
  // How new ground gets its soil: null for the default (SOIL_DEFAULT_THICKNESS_M, thinning with
  // slope), or { rule: 'steady-state', thickness_m } (decision 66). Used by the next new ground.
  setSoilStart(start = null) {
    const steady = start?.rule === 'steady-state';
    if (start && !steady) throw new Error(`Terrain.setSoilStart: unknown rule "${start.rule}"`);
    this.u.soilSteady.value = steady ? 1 : 0;
    this.u.soilStart.value = steady ? (start.thickness_m ?? C.SOIL_STEADY_THICKNESS_M) : C.SOIL_DEFAULT_THICKNESS_M;
  }
  // Upload heights from the CPU (scenes, checks).
  setHeights(array) {
    if (array.length !== this.cellCount) throw new Error(`Terrain.setHeights: expected ${this.cellCount} values, got ${array.length}`);
    const attr = this.height.value;
    attr.array.set(array);
    attr.needsUpdate = true;
    // three.js uploads a changed buffer only when a kernel next uses it; use it now so
    // a readback straight after this sees the new heights. New heights start a new
    // landscape: no change, starting soil.
    this.renderer.compute([this.k.touch, this.k.resetGround]);
  }

  // Read-only views for vertex shaders.
  heightReadOnly() { return storage(this.height.value, 'float', this.cellCount).toReadOnly(); }
  changeReadOnly() { return storage(this.change.value, 'float', this.cellCount).toReadOnly(); }
  soilReadOnly() { return storage(this.soil.value, 'float', this.cellCount).toReadOnly(); }
  pickReadOnly() { return storage(this.pick.value, 'vec4', 1).toReadOnly(); }

  dispose() {
    for (const n of [this.height, this.change, this.soil, this.scratch, this.pick, this.flattenTarget, this.firstHit, this.linePrev, this.lineStart, this.undoH, this.undoZ, this.undoT]) n.value.dispose?.();
    for (const k of Object.values(this.k)) k.dispose?.();
  }
}

// Ray against the box [0, L] x [yMin, yMax] x [0, L]; returns [tEnter, tExit] (tExit < tEnter if missed).
export function rayBox(o, d, L, yMin, yMax) {
  let t0 = -Infinity, t1 = Infinity;
  const slab = (oc, dc, lo, hi) => {
    if (Math.abs(dc) < 1e-12) { if (oc < lo || oc > hi) { t0 = Infinity; t1 = -Infinity; } return; }
    let a = (lo - oc) / dc, b = (hi - oc) / dc;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
  };
  slab(o.x, d.x, 0, L); slab(o.y, d.y, yMin, yMax); slab(o.z, d.z, 0, L);
  return [t0, t1];
}
