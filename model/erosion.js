// Erosion, deposition and slumping, coupled to the water step. All on the GPU.
//
// Each water step, in order (water.setCoupled):
//   water flows (new pipe flows F2)
//   1. transport: sediment moves with the water through the same pipes
//   water depths
//   2. exchange:  below capacity the flow picks up soil (rock far more slowly), above it drops sediment
//   3. apply:     the bed change of step 2 goes into terrain.change
//   4. slumpOut:  where the ground is steeper than the angle of repose, soil slides to the lower neighbour
//   5. slumpIn:   the slid soil arrives
// Every stage that reads its neighbours writes to a separate buffer, so results do not depend
// on the order the GPU runs cells in (the same seed gives the same landscape, bit for bit).
//
// Transport is flux-based (donor cell): sediment leaves a cell through each pipe in proportion
// to the water leaving through it, at that cell's concentration. It is chosen over a
// semi-Lagrangian step (Stava et al. 2008) because it conserves sediment exactly and can never
// go negative (the water step never sends out more water than a cell holds). Its cost is some
// numerical spreading of sediment along the flow.
//
// Units: suspended sediment as m of bed material per cell area. With the morphological factor M
// the bed changes M times the exchange (Roelvink 2006), so the sediment balance reads
//   sum(bed change) = -M x (sum(suspended) + sum(out through edges)).

import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec4, max, min, select, clamp, sqrt } from 'three/tsl';
import * as C from './constants.js';

export class Erosion {
  constructor(renderer, terrain, water) {
    this.renderer = renderer;
    this.terrain = terrain;
    this.water = water;
    const n = terrain.cellCount;
    this.sed = instancedArray(n, 'float');      // m, suspended sediment
    this.sed2 = instancedArray(n, 'float');     // m, after transport, before exchange
    this.step = instancedArray(n, 'float');     // m, this step's bed change from exchange
    this.slump = instancedArray(n, 'vec4');     // m, soil sliding to W, E, N, S this step
    this.ledger = instancedArray(n, 'float');   // m, sediment carried out through an edge, since the last reset
    this.u = { morph: uniform(C.MORPH_FACTOR_DEFAULT) };
    this.enabled = false;
    this._build();
    this.reset();
  }

  _build() {
    const t = this.terrain, w = this.water, N = t.size, dx = t.cellSize, total = t.cellCount, dt = w.dt, area = dx * dx;
    const D = w.depth, F2 = w.flux2, V = w.velocity, Z = t.change, T = t.soil;
    const S = this.sed, S2 = this.sed2, dZ = this.step, SL = this.slump, LG = this.ledger, M = this.u.morph;
    const idx = t._idx, ground = t._ground;
    const wg = [C.WORKGROUP_SIZE];
    const perCell = (body) => Fn(() => {
      const i = int(instanceIndex);
      If(i.lessThan(total), () => body(i, i.mod(N), i.div(N)));
    })().compute(total, wg);
    const conc = (k) => { const d = D.element(k); return select(d.greaterThan(1e-6), S.element(k).div(d), float(0)); };

    this.k = {};

    // 1. Transport with the water (reads the old depths; the depth kernel runs after this).
    this.k.transport = perCell((i, x, y) => {
      const own = F2.element(i), c = conc(i);
      const inW = select(x.greaterThan(0), F2.element(idx(x.sub(1), y)).y.mul(conc(idx(x.sub(1), y))), float(0));
      const inE = select(x.lessThan(N - 1), F2.element(idx(x.add(1), y)).x.mul(conc(idx(x.add(1), y))), float(0));
      const inN = select(y.greaterThan(0), F2.element(idx(x, y.sub(1))).w.mul(conc(idx(x, y.sub(1)))), float(0));
      const inS = select(y.lessThan(N - 1), F2.element(idx(x, y.add(1))).z.mul(conc(idx(x, y.add(1)))), float(0));
      const out = own.x.add(own.y).add(own.z).add(own.w).mul(c);
      const edgeOut = select(x.equal(0), own.x, float(0)).add(select(x.equal(N - 1), own.y, float(0)))
        .add(select(y.equal(0), own.z, float(0))).add(select(y.equal(N - 1), own.w, float(0))).mul(c);
      S2.element(i).assign(max(S.element(i).add(inW.add(inE).add(inN).add(inS).sub(out).mul(dt / area)), 0));
      LG.element(i).addAssign(edgeOut.mul(dt / area));
    });

    // 2. Exchange with the bed (reads the new depths and speeds).
    this.k.exchange = perCell((i, x, y) => {
      const d = D.element(i), speed = V.element(i).length();
      // Slope of the water surface, not of the bed: in a pool the surface is flat, so a pool
      // fills in instead of digging itself deeper (with the bed slope, pits ran away).
      const eta = (k) => ground(k).add(D.element(k));
      const gx = eta(idx(x.add(1), y)).sub(eta(idx(x.sub(1), y))).div(2 * dx);
      const gz = eta(idx(x, y.add(1))).sub(eta(idx(x, y.sub(1)))).div(2 * dx);
      const g = sqrt(gx.mul(gx).add(gz.mul(gz)));
      const sinA = max(g.div(sqrt(g.mul(g).add(1))), C.CAPACITY_MIN_SIN_SLOPE);
      const cCap = min(speed.mul(sinA).mul(C.CAPACITY_COEFF_S_PER_M), C.CAPACITY_MAX_CONCENTRATION);
      const cap = select(d.greaterThan(C.EROSION_MIN_DEPTH_M), cCap.mul(min(d, C.CAPACITY_DEPTH_LIMIT_M)), float(0));
      const s = S2.element(i), soil = T.element(i);
      const want = cap.sub(s).mul(C.EROSION_RATE_PER_S * dt);                       // > 0: pick up
      const eSoil = min(max(want, 0), soil.div(M));
      const eRock = max(want, 0).sub(eSoil).mul(C.ROCK_ERODIBILITY);
      const dep = min(s, max(s.sub(cap), 0).mul(C.DEPOSITION_RATE_PER_S * dt));      // > 0: drop
      // Cells on an open edge are the outlet and hold their height (a fixed base level, as
      // fixed-value boundary nodes in Landlab); sediment still passes out through them.
      const o = w.openU;
      const outlet = x.equal(0).and(o.w.greaterThan(0.5)).or(x.equal(N - 1).and(o.e.greaterThan(0.5)))
        .or(y.equal(0).and(o.n.greaterThan(0.5))).or(y.equal(N - 1).and(o.s.greaterThan(0.5)));
      const e = select(outlet, float(0), select(want.greaterThan(0), eSoil.add(eRock), dep.negate()));
      S.element(i).assign(s.add(e));
      dZ.element(i).assign(e.mul(M).negate());
      T.element(i).assign(select(outlet, soil, max(soil.sub(eSoil.mul(M)).add(select(want.greaterThan(0), float(0), dep.mul(M))), 0)));
    });

    // 3. Apply the exchange to the bed.
    this.k.apply = perCell((i) => { Z.element(i).addAssign(dZ.element(i)); });

    // 4-5. Slumping. Loose soil slides to any neighbour more than tan(repose) x dx lower; any
    // ground, rock included, fails where it is steeper than the rock failure angle, and what
    // falls lands as loose soil (talus). Bed volume is moved, never made or lost.
    const dropSoil = Math.tan(C.REPOSE_ANGLE_DEG * Math.PI / 180) * dx;
    const dropRock = Math.tan(C.ROCK_FAILURE_ANGLE_DEG * Math.PI / 180) * dx;
    this.k.slumpOut = perCell((i, x, y) => {
      const g = ground(i), soil = T.element(i);
      const over = (nx, ny, inside, drop) => select(inside, max(g.sub(ground(idx(nx, ny))).sub(drop), 0).mul(0.5 * C.SLUMP_RATE), float(0));
      const sW = over(x.sub(1), y, x.greaterThan(0), dropSoil), sE = over(x.add(1), y, x.lessThan(N - 1), dropSoil);
      const sN = over(x, y.sub(1), y.greaterThan(0), dropSoil), sS = over(x, y.add(1), y.lessThan(N - 1), dropSoil);
      const sum = sW.add(sE).add(sN).add(sS);
      const k = select(sum.greaterThan(soil), soil.div(max(sum, 1e-30)), float(1));   // soil slides only as far as there is soil
      const rW = over(x.sub(1), y, x.greaterThan(0), dropRock), rE = over(x.add(1), y, x.lessThan(N - 1), dropRock);
      const rN = over(x, y.sub(1), y.greaterThan(0), dropRock), rS = over(x, y.add(1), y.lessThan(N - 1), dropRock);
      SL.element(i).assign(max(vec4(sW, sE, sN, sS).mul(k), vec4(rW, rE, rN, rS)));
    });
    this.k.slumpIn = perCell((i, x, y) => {
      const own = SL.element(i);
      const inW = select(x.greaterThan(0), SL.element(idx(x.sub(1), y)).y, float(0));
      const inE = select(x.lessThan(N - 1), SL.element(idx(x.add(1), y)).x, float(0));
      const inN = select(y.greaterThan(0), SL.element(idx(x, y.sub(1))).w, float(0));
      const inS = select(y.lessThan(N - 1), SL.element(idx(x, y.add(1))).z, float(0));
      const fin = inW.add(inE).add(inN).add(inS), fout = own.x.add(own.y).add(own.z).add(own.w);
      Z.element(i).addAssign(fin.sub(fout));
      T.element(i).assign(max(T.element(i).sub(fout), 0).add(fin));   // what leaves takes soil first; what arrives is loose
    });

    this.k.reset = perCell((i) => {
      S.element(i).assign(0); S2.element(i).assign(0); dZ.element(i).assign(0); SL.element(i).assign(vec4(0)); LG.element(i).assign(0);
    });
  }

  // Erosion on: the water step carries sediment and changes the bed. Off: the bed stays put.
  setEnabled(on) {
    this.enabled = !!on;
    this.water.setCoupled(this.enabled ? { afterFlux: [this.k.transport], afterDepth: [this.k.exchange, this.k.apply, this.k.slumpOut, this.k.slumpIn] } : null);
  }
  setMorphFactor(m) { this.u.morph.value = Math.min(C.MORPH_FACTOR_MAX, Math.max(1, m)); }
  get morphFactor() { return this.u.morph.value; }
  // Years of landscape change per minute of watching, at the given water seconds per frame and frames per second.
  yearsPerMinute(waterSecondsPerFrame, framesPerSecond) {
    return this.u.morph.value * waterSecondsPerFrame * framesPerSecond * 60 / C.SECONDS_PER_YEAR;
  }
  reset() { this.renderer.compute(this.k.reset); }
  // Slumping alone, n times, with no water (checks, and after big sculpting).
  slumpOnly(n = 1) {
    const b = [];
    for (let s = 0; s < n; s++) b.push(this.k.slumpOut, this.k.slumpIn);
    this.renderer.compute(b);
  }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  readSuspended() { return this._read(this.sed); }
  readLedger() { return this._read(this.ledger); }

  dispose() { for (const b of [this.sed, this.sed2, this.step, this.slump, this.ledger]) b.value.dispose?.(); }
}
