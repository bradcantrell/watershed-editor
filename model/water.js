// Water on the terrain: depth per cell, outflow through four virtual pipes
// per cell, rain (everywhere or painted), springs, infiltration, evaporation
// and open edges. Everything lives in GPU storage buffers; the small
// readouts (outlet discharge, totals) are summed on the GPU first.
//
// Units: depth in m, pipe flows in m^3/s, rates in m/s inside the model.
// Pipe order in the flux vec4: x = west (-x), y = east (+x), z = north (-z), w = south (+z).

import {
  Fn, If, Loop, instancedArray, uniform, instanceIndex, int, float, vec2, vec4,
  max, min, select, pow, clamp, floor, storage,
} from 'three/tsl';
import * as C from './constants.js';

const MM_PER_H = 1e-3 / 3600;     // m/s per mm/h
const MM_PER_DAY = 1e-3 / 86400;  // m/s per mm/day

export class Water {
  constructor(renderer, terrain, { dt = C.WATER_DT_S } = {}) {
    this.renderer = renderer;
    this.terrain = terrain;
    const n = terrain.cellCount;
    this.depth = instancedArray(n, 'float');
    this.flux = instancedArray(n, 'vec4');
    this.flux2 = instancedArray(n, 'vec4');      // the step's new flows, before they replace flux
    this.velocity = instancedArray(n, 'vec2');
    this.ledger = instancedArray(n, 'vec4');     // per cell, since the last reset, in m of water: x in (rain + springs), y infiltrated, z evaporated, w out through an edge
    this.rainMap = instancedArray(n, 'float');   // 0..1, where rain falls
    this.spring = instancedArray(n, 'float');    // m^3/s added in each cell
    this.gauge = instancedArray(4 * C.GAUGE_PARTS, 'float');      // outflow (m^3/s) by edge, partial sums
    this.sumDepth = instancedArray(C.SUM_PARTS, 'float');
    this.sumLedger = instancedArray(C.SUM_PARTS, 'vec4');

    this.dt = dt;                   // s; fixed when the kernels are built
    this.time = 0;                  // s of water time since the last reset
    this.springs = [];              // [{x, z, q}] for the view and saving
    this.u = {
      rain: uniform(0),                                     // m/s, 0 when rain is off
      infiltration: uniform(C.INFILTRATION_DEFAULT_MM_PER_H * MM_PER_H),
      evaporation: uniform(C.EVAPORATION_DEFAULT_MM_PER_DAY * MM_PER_DAY),
      fill: uniform(1),
      springQ: uniform(C.SPRING_DEFAULT_M3_PER_S),
      relax: uniform(0),
      theta: uniform(C.WATER_THETA),
      froudeMax: uniform(C.WATER_FROUDE_MAX),
    };
    this.settings = { rainOn: false, rainMmPerH: C.RAIN_DEFAULT_MM_PER_H, rainWhere: 'everywhere' };
    this._build();
    this.setOpenEdges(terrain.openEdges);
    this.reset();
    this.setRainWhere('everywhere');
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, dt = this.dt;
    const B = t.height, D = this.depth, F = this.flux, V = this.velocity, Lg = this.ledger;
    const u = this.u, g = C.GRAVITY_M_PER_S2, n2 = C.MANNING_N_S_PER_M_1_3 ** 2, area = dx * dx;
    const wg = [C.WORKGROUP_SIZE];
    // Open edges as four 0/1 uniforms: west, east, north, south.
    this.openU = { w: uniform(1), e: uniform(1), n: uniform(1), s: uniform(1) };
    const open = this.openU;

    const perCell = (body) => Fn(() => {
      const i = int(instanceIndex);
      If(i.lessThan(total), () => body(i, i.mod(N), i.div(N)));
    })().compute(total, wg);
    const idx = (x, y) => clamp(y, int(0), int(N - 1)).mul(N).add(clamp(x, int(0), int(N - 1)));

    this.k = {};

    // 1. New pipe outflows from the difference in water-surface height, written to F2
    //    (neighbours' old flows are read from F, so the two must be separate).
    const F2 = this.flux2;
    this.k.flux = perCell((i, x, y) => {
      const z = t._ground(i), d = D.element(i), eta = z.add(d);
      const old = F.element(i);
      // de Almeida et al. 2012: the old flow through a pipe is a weighted mean of its own
      // and the same pipe in the two neighbours along the flow (theta = 1 is plain Bates 2010).
      const th = u.theta, side = float(1).sub(th).mul(0.5);
      const along = (comp, ox, oy, inLo, inHi) => {
        const lo = select(inLo, F.element(idx(x.add(-ox), y.add(-oy)))[comp], old[comp]);
        const hi = select(inHi, F.element(idx(x.add(ox), y.add(oy)))[comp], old[comp]);
        return old[comp].mul(th).add(lo.add(hi).mul(side));
      };
      const inWx = x.greaterThan(0), inEx = x.lessThan(N - 1), inNy = y.greaterThan(0), inSy = y.lessThan(N - 1);
      const pipe = (nx, ny, inside, openFlag, fOld) => {
        const j = idx(nx, ny);
        const zn = select(inside, t._ground(j), z);
        const etan = select(inside, zn.add(D.element(j)), z);   // outside an open edge: dry ground at the same height
        const hflow = max(max(eta, etan).sub(max(z, zn)), 0);
        const hf = max(hflow, C.WATER_MIN_FLOW_DEPTH_M);
        const pushed = max(fOld.add(hflow.mul(eta.sub(etan)).mul(dt * g)), 0);
        const friction = float(1).add(fOld.mul(dt * g * n2).div(pow(hf, 7 / 3).mul(dx)));
        // Froude limit: no faster than froudeMax times the shallow-water wave speed (off when 0).
        const fCap = select(u.froudeMax.greaterThan(0), u.froudeMax.mul(hf.mul(g).sqrt()).mul(hf).mul(dx), float(3.4e38));
        const ok = inside.or(openFlag.greaterThan(0.5)).and(hflow.greaterThan(C.WATER_MIN_FLOW_DEPTH_M));
        return select(ok, min(pushed.div(friction), fCap), float(0));
      };
      const fW = pipe(x.sub(1), y, inWx, open.w, along('x', 1, 0, inWx, inEx));
      const fE = pipe(x.add(1), y, inEx, open.e, along('y', 1, 0, inWx, inEx));
      const fN = pipe(x, y.sub(1), inNy, open.n, along('z', 0, 1, inNy, inSy));
      const fS = pipe(x, y.add(1), inSy, open.s, along('w', 0, 1, inNy, inSy));
      const sum = fW.add(fE).add(fN).add(fS);
      // Never send out more water than the cell holds (Mei et al. 2007).
      const k = select(sum.greaterThan(0), min(float(1), d.mul(area).div(sum.mul(dt))), float(1));
      F2.element(i).assign(vec4(fW, fE, fN, fS).mul(k));
    });

    // 2. Depth from the flows in and out, then rain, springs, infiltration, evaporation.
    //    Reads the new flows from F2 and, at the end, copies this cell's into F.
    this.k.depth = perCell((i, x, y) => {
      const own = F2.element(i);
      const inW = select(x.greaterThan(0), F2.element(idx(x.sub(1), y)).y, float(0));
      const inE = select(x.lessThan(N - 1), F2.element(idx(x.add(1), y)).x, float(0));
      const inN = select(y.greaterThan(0), F2.element(idx(x, y.sub(1))).w, float(0));
      const inS = select(y.lessThan(N - 1), F2.element(idx(x, y.add(1))).z, float(0));
      F.element(i).assign(own);
      const fin = inW.add(inE).add(inN).add(inS);
      const fout = own.x.add(own.y).add(own.z).add(own.w);
      const edgeOut = select(x.equal(0), own.x, float(0)).add(select(x.equal(N - 1), own.y, float(0)))
        .add(select(y.equal(0), own.z, float(0))).add(select(y.equal(N - 1), own.w, float(0)));
      const d0 = D.element(i);
      const d1 = max(d0.add(fin.sub(fout).mul(dt / area)), 0);
      const src = u.rain.mul(this.rainMap.element(i)).mul(dt).add(this.spring.element(i).mul(dt / area));
      const d2 = d1.add(src);
      const inf = min(d2, u.infiltration.mul(dt));
      const d3 = d2.sub(inf);
      const ev = min(d3, u.evaporation.mul(dt));
      D.element(i).assign(d3.sub(ev));
      Lg.element(i).addAssign(vec4(src, inf, ev, edgeOut.mul(dt / area)));
      // Speed at the cell centre: mean of the flows through its two faces on each axis.
      const qx = inW.sub(own.x).add(own.y).sub(inE).mul(0.5);
      const qz = inN.sub(own.z).add(own.w).sub(inS).mul(0.5);
      const dm = d0.add(d1).mul(0.5);
      V.element(i).assign(select(dm.greaterThan(C.WATER_VELOCITY_MIN_DEPTH_M), vec2(qx, qz).div(dm.mul(dx)), vec2(0, 0)));
    });

    this.k.reset = perCell((i) => {
      D.element(i).assign(0); F.element(i).assign(vec4(0)); F2.element(i).assign(vec4(0)); V.element(i).assign(vec2(0)); Lg.element(i).assign(vec4(0));
    });
    this.k.touch = Fn(() => { this.sumDepth.element(0).assign(D.element(0)); })().compute(1);
    this.k.clearLedger = perCell((i) => { Lg.element(i).assign(vec4(0)); });
    this.k.fillRain = perCell((i) => { this.rainMap.element(i).assign(u.fill); });
    this.k.clearSprings = perCell((i) => { this.spring.element(i).assign(0); });

    // Paint rain with the terrain's brush (at the terrain's last pick).
    this.k.paintRain = perCell((i, x, y) => {
      const w = t._brushWeight(t._cellCentre(x, y));
      const r = this.rainMap.element(i);
      r.assign(mix01(r, w.mul(u.relax)));
    });
    function mix01(r, a) { return r.add(float(1).sub(r).mul(a)); }

    // A spring in the cell under the last pick.
    const hit = t.pick.element(0);
    this.k.addSpring = Fn(() => {
      If(hit.w.greaterThan(0.5), () => {
        const cx = clamp(int(floor(hit.x.div(dx))), int(0), int(N - 1));
        const cz = clamp(int(floor(hit.z.div(dx))), int(0), int(N - 1));
        this.spring.element(cz.mul(N).add(cx)).addAssign(u.springQ);
      });
    })().compute(1);

    // Outlet gauge: outflow summed along each edge in GAUGE_PARTS pieces.
    const P = C.GAUGE_PARTS, per = N / P;
    if (!Number.isInteger(per)) throw new Error(`Water: grid ${N} is not a multiple of ${P}`);
    this.k.gauge = Fn(() => {
      const tid = int(instanceIndex), edge = tid.div(P), part = tid.mod(P);
      const s = float(0).toVar();
      Loop(per, ({ i: k }) => {
        const a = part.mul(per).add(k);
        // edge 0 west (x = 0), 1 east, 2 north (y = 0), 3 south
        const cell = select(edge.equal(0), a.mul(N), select(edge.equal(1), a.mul(N).add(N - 1), select(edge.equal(2), a, a.add((N - 1) * N))));
        const f = F.element(cell);
        s.addAssign(select(edge.equal(0), f.x, select(edge.equal(1), f.y, select(edge.equal(2), f.z, f.w))));
      });
      this.gauge.element(tid).assign(s);
    })().compute(4 * P, [64]);

    // Whole-grid sums for the readout (strided so neighbouring threads read neighbouring cells).
    const S = C.SUM_PARTS, perS = total / S;
    this.k.sums = Fn(() => {
      const tid = int(instanceIndex);
      const sd = float(0).toVar(), sl = vec4(0).toVar();
      Loop(perS, ({ i: k }) => {
        const c = k.mul(S).add(tid);
        sd.addAssign(D.element(c));
        sl.addAssign(Lg.element(c));
      });
      this.sumDepth.element(tid).assign(sd);
      this.sumLedger.element(tid).assign(sl);
    })().compute(S, [64]);
  }

  // ---- settings ------------------------------------------------------------

  setOpenEdges(open) {
    this.openU.w.value = open.west ? 1 : 0; this.openU.e.value = open.east ? 1 : 0;
    this.openU.n.value = open.north ? 1 : 0; this.openU.s.value = open.south ? 1 : 0;
  }
  setRain({ on, mmPerH }) {
    if (on !== undefined) this.settings.rainOn = !!on;
    if (mmPerH !== undefined) this.settings.rainMmPerH = Math.max(0, mmPerH);
    this.u.rain.value = this.settings.rainOn ? this.settings.rainMmPerH * MM_PER_H : 0;
  }
  // 'everywhere' fills the rain map with 1; 'painted' clears it so rain falls only where painted.
  setRainWhere(where) {
    if (where !== 'everywhere' && where !== 'painted') throw new Error(`Water: unknown rain area "${where}"`);
    this.settings.rainWhere = where;
    this.u.fill.value = where === 'everywhere' ? 1 : 0;
    this.renderer.compute(this.k.fillRain);
  }
  setInfiltration(mmPerH) { this.u.infiltration.value = Math.max(0, mmPerH) * MM_PER_H; }
  setEvaporation(mmPerDay) { this.u.evaporation.value = Math.max(0, mmPerDay) * MM_PER_DAY; }
  setSpringDischarge(q) { this.u.springQ.value = Math.max(0, q); }

  // ---- actions ---------------------------------------------------------------

  // Other models that move with the water (erosion) add kernels to each step:
  // afterFlux runs between the new flows and the new depths, afterDepth at the end.
  setCoupled(coupled) {
    this.coupled = coupled;   // { afterFlux: [...], afterDepth: [...] } or null
    this._batchN = -1;
  }

  // Advance the water by n steps of dt.
  step(n = 1) {
    if (!(n >= 1)) return;
    if (this._batchN !== n) {
      this._batch = [];
      const a = this.coupled?.afterFlux ?? [], b = this.coupled?.afterDepth ?? [];
      for (let s = 0; s < n; s++) this._batch.push(this.k.flux, ...a, this.k.depth, ...b);
      this._batchN = n;
    }
    this.renderer.compute(this._batch);
    this.time += n * this.dt;
  }
  reset() { this.renderer.compute(this.k.reset); this.time = 0; }
  // Rain-paint step of dt seconds with the terrain's brush at its last pick (strength sets the rate).
  paintRain(dt) {
    const t = this.terrain;
    t.u.radius.value = t.brush.radius;
    this.u.relax.value = 1 - Math.exp(-t.brush.strength * 10 * Math.min(dt, C.BRUSH_MAX_STEP_S));   // 10 /s at full strength; chosen
    this.renderer.compute(this.k.paintRain);
  }
  addSpringAtPick(x, z) {
    this.renderer.compute(this.k.addSpring);
    this.springs.push({ x, z, q: this.u.springQ.value });
  }
  clearSprings() { this.renderer.compute(this.k.clearSprings); this.springs = []; }

  // ---- readback (checks, readouts, saving) -------------------------------------

  async _read(node, Type = Float32Array) { return new Type(await this.renderer.getArrayBufferAsync(node.value)); }
  readDepth() { return this._read(this.depth); }
  readVelocity() { return this._read(this.velocity); }
  readLedger() { return this._read(this.ledger); }
  readRainMap() { return this._read(this.rainMap); }
  setDepth(array) {
    if (array.length !== this.terrain.cellCount) throw new Error('Water.setDepth: wrong length');
    const a = this.depth.value; a.array.set(array); a.needsUpdate = true;
    this.renderer.compute(this.k.touch);   // upload now (see Terrain.setHeights)
  }

  // Small readout for the screen: discharge by edge (m^3/s), stored water and ledger totals (m^3).
  async readout() {
    this.renderer.compute([this.k.gauge, this.k.sums]);
    const [g, sd, sl] = await Promise.all([this._read(this.gauge), this._read(this.sumDepth), this._read(this.sumLedger)]);
    const P = C.GAUGE_PARTS, area = this.terrain.cellSize ** 2;
    const edges = [0, 1, 2, 3].map((e) => { let s = 0; for (let p = 0; p < P; p++) s += g[e * P + p]; return s; });
    let stored = 0; for (const v of sd) stored += v;
    const led = [0, 0, 0, 0];
    for (let k = 0; k < sl.length; k += 4) for (let c = 0; c < 4; c++) led[c] += sl[k + c];
    return {
      time: this.time,
      discharge: { west: edges[0], east: edges[1], north: edges[2], south: edges[3], total: edges[0] + edges[1] + edges[2] + edges[3] },
      stored: stored * area, rainIn: led[0] * area, infiltrated: led[1] * area, evaporated: led[2] * area, out: led[3] * area,
    };
  }

  heightNodes() {
    const n = this.terrain.cellCount;
    return {
      depth: storage(this.depth.value, 'float', n).toReadOnly(),
      velocity: storage(this.velocity.value, 'vec2', n).toReadOnly(),
      rainMap: storage(this.rainMap.value, 'float', n).toReadOnly(),
    };
  }

  dispose() {
    for (const b of [this.depth, this.flux, this.flux2, this.velocity, this.ledger, this.rainMap, this.spring, this.gauge, this.sumDepth, this.sumLedger]) b.value.dispose?.();
  }
}
