// Water moving under the ground (open item 13; docs/PLAN-SUBSURFACE-FLOW.md, part 1).
//
// Shallow subsurface stormflow as a kinematic wave in the soil, one saturated layer per cell above
// the bedrock, as in TOPMODEL's derivation (Beven and Kirkby 1979) and DHSVM (Wigmosta, Vail and
// Lettenmaier 1994):
//   - state: S, the water held in the saturated layer (m of water); its thickness h = S / phi
//     (phi the drainable porosity), at most the soil depth D the terrain carries;
//   - transmissivity, with the saturated conductivity falling with depth z below the surface as
//     K0 exp(-z / f) (TOPMODEL's form): T(h) = K0 f (exp(-(D - h) / f) - exp(-D / f)) (m^2/s);
//   - lateral flow down the ground's slope (kinematic: the water table parallel to the ground),
//     through the eight neighbours: Q_k = T tan(beta_k) b_k, tan(beta_k) the drop to neighbour k
//     over its distance, b_k the contour length (Quinn et al. 1991: 0.5 dx along the axes,
//     0.354 dx on the diagonals; with these the flow vector on a plane is the same in every
//     direction, sum(b_k l_k cos^2) = dx^2, derived here);
//   - sources and sinks: recharge (from the soil bucket in part 2; a uniform rate for the checks
//     of part 1); leakage to the bedrock below (small); exfiltration where the layer fills the
//     soil, which part 2 hands to the surface water (return flow);
//   - open edges let the flow out as if the slope went on (the ground beyond an edge mirrors the
//     cell behind); closed edges stop it.
// Two kernels a step, explicit in time: (1) each cell's outflow, limited to what the cell holds,
// as a transmissivity (so no cell ever goes below empty); (2) each cell gathers what its
// neighbours send it and updates its store and ledger. Steps are sub-stepped to the kinematic
// Courant limit. The ledger (x recharge, y exfiltration, z leakage, w out through an edge; m of
// water) is a compensated (Kahan) sum, as the water's (decision 75).

import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec4, max, min, select, exp, clamp } from 'three/tsl';
import * as C from './constants.js';
import { PIPES, pipeInside } from './pipes.js';

// Contour length of each of the eight directions, / dx (Quinn, Beven, Chevallier and Planchon 1991,
// Hydrological Processes 5, 59-79: 1/2 and sqrt(2)/4).
const B_AXIS = 0.5, B_DIAG = Math.SQRT2 / 4;

export class Subsurface {
  constructor(renderer, terrain, water) {
    this.renderer = renderer; this.terrain = terrain; this.water = water;
    const n = terrain.cellCount;
    this.store = instancedArray(n, 'float');        // S, m of water in the saturated layer
    this.te = instancedArray(n, 'float');           // this step's transmissivity, limited to what the cell holds (m^2/s)
    this.ledger = instancedArray(2 * n, 'vec4');    // compensated pair per cell (hi, lo): x recharge, y exfiltration, z leakage, w out through an edge (m)
    this.u = {
      dt: uniform(1),                                                // s, one sub-step
      recharge: uniform(0),                                          // m/s everywhere (checks; part 2 adds the bucket's)
      leak: uniform(C.SUB_LEAK_MM_PER_DAY * 1e-3 / 86400),           // m/s
    };
    this.time = 0;
    this._build();
    this.reset();
  }

  // The longest stable sub-step (s): the kinematic wave's speed is at most K0 tan(beta) / phi.
  get maxStep() {
    const c = C.SUB_KSAT0_M_PER_S * C.SUB_MAX_SLOPE / C.SUB_DRAINABLE_POROSITY;
    return C.SUB_COURANT * this.terrain.cellSize / c;
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, A = dx * dx;
    const S = this.store, TE = this.te, LG = this.ledger, Dsoil = t.soil, u = this.u;
    const ground = t._ground, idx = t._idx, open = this.water.openU;
    const phi = C.SUB_DRAINABLE_POROSITY, f = C.SUB_DECAY_M, K0 = C.SUB_KSAT0_M_PER_S;
    const wg = [C.WORKGROUP_SIZE];
    const perCell = (body) => Fn(() => { const i = int(instanceIndex); If(i.lessThan(total), () => body(i, i.mod(N), i.div(N))); })().compute(total, wg);
    const dirs = PIPES.map((p) => ({ ...p, L: (p.diag ? Math.SQRT2 : 1) * dx, b: (p.diag ? B_DIAG : B_AXIS) * dx }));
    // Through an edge only if every edge the direction crosses is open (as the surface water).
    const passable = (p, x, y) => {
      const { ix, iy } = pipeInside(p, x, y, N);
      const xs = ix ? ix.or((p.ox < 0 ? open.w : open.e).greaterThan(0.5)) : null;
      const ys = iy ? iy.or((p.oy < 0 ? open.n : open.s).greaterThan(0.5)) : null;
      return xs && ys ? xs.and(ys) : (xs ?? ys);
    };
    // The sum of b_k tan(beta_k) over the directions downslope of cell i (m), and its part through edges.
    const drops = (i, x, y) => {
      const z = ground(i).toVar();
      let all = float(0), edge = float(0);
      for (const p of dirs) {
        const inside = pipeInside(p, x, y, N).inside;
        const zIn = ground(idx(x.add(p.ox), y.add(p.oy)));
        const zOut = z.mul(2).sub(ground(idx(x.sub(p.ox), y.sub(p.oy))));   // beyond an edge: the slope goes on
        const zn = select(inside, zIn, zOut);
        const s = select(inside.or(passable(p, x, y)), max(z.sub(zn), 0).mul(p.b / p.L), float(0)).toVar();
        all = all.add(s);
        edge = edge.add(select(inside, float(0), s));
      }
      return { all, edge, z };
    };
    const soilDepth = (i) => max(Dsoil.element(i), 0);
    this.k = {};

    // 1. Transmissivity of each cell's saturated layer, limited so its outflow over dt is no more
    //    than it holds.
    this.k.te = perCell((i, x, y) => {
      const D = soilDepth(i), s = S.element(i), h = min(s.div(phi), D);
      const T = exp(h.sub(D).div(f)).sub(exp(D.div(-f))).mul(K0 * f).toVar();
      const out = T.mul(drops(i, x, y).all).mul(u.dt);   // m^3
      const k = select(out.greaterThan(0), min(float(1), s.mul(A).div(out)), float(1));
      TE.element(i).assign(T.mul(k));
    });

    // 2. Gather: what the neighbours send, what leaves, the sources and sinks; the ledger.
    this.k.move = perCell((i, x, y) => {
      const { all, edge, z } = drops(i, x, y);
      const te = TE.element(i);
      let inflow = float(0);
      for (const p of dirs) {
        // From the neighbour behind p (it sends along p to this cell).
        const back = pipeInside(PIPES[p.opp], x, y, N).inside;
        const j = idx(x.sub(p.ox), y.sub(p.oy));
        inflow = inflow.add(select(back, TE.element(j).mul(max(ground(j).sub(z), 0)).mul(p.b / p.L), float(0)));
      }
      const D = soilDepth(i), s0 = S.element(i);
      const rech = u.recharge.mul(u.dt);
      const s1 = max(s0.add(rech).add(inflow.sub(te.mul(all)).mul(u.dt.div(A))), 0).toVar();
      const leak = min(s1, u.leak.mul(u.dt));
      const s2 = s1.sub(leak).toVar();
      const exf = max(s2.sub(D.mul(phi)), 0);
      S.element(i).assign(s2.sub(exf));
      // Kahan: y = add - lo; t = hi + y; lo = (t - hi) - y; hi = t.
      const add = vec4(rech, exf, leak, te.mul(edge).mul(u.dt.div(A)));
      const hi = LG.element(i.mul(2)).toVar(), lo = LG.element(i.mul(2).add(1)).toVar();
      const yv = add.sub(lo).toVar(), tv = hi.add(yv).toVar();
      LG.element(i.mul(2).add(1)).assign(tv.sub(hi).sub(yv));
      LG.element(i.mul(2)).assign(tv);
    });

    this.k.reset = perCell((i) => { S.element(i).assign(0); TE.element(i).assign(0); LG.element(i.mul(2)).assign(vec4(0)); LG.element(i.mul(2).add(1)).assign(vec4(0)); });
    this.k.clearLedger = perCell((i) => { LG.element(i.mul(2)).assign(vec4(0)); LG.element(i.mul(2).add(1)).assign(vec4(0)); });
    this.k.touch = Fn(() => { TE.element(0).assign(S.element(0)); })().compute(1);
  }

  // Advance by `seconds`, in sub-steps no longer than maxStep.
  step(seconds) {
    if (!(seconds > 0)) return;
    const n = Math.max(1, Math.ceil(seconds / this.maxStep));
    this.u.dt.value = seconds / n;
    const b = [];
    for (let k = 0; k < n; k++) b.push(this.k.te, this.k.move);
    this.renderer.compute(b);
    this.time += seconds;
  }
  // m/s of recharge everywhere (checks).
  setRecharge(mPerS) { this.u.recharge.value = Math.max(0, mPerS); }
  // Leakage to the bedrock (mm/day; checks with an analytic answer switch it off).
  setLeak(mmPerDay = C.SUB_LEAK_MM_PER_DAY) { this.u.leak.value = Math.max(0, mmPerDay) * 1e-3 / 86400; }
  reset() { this.renderer.compute(this.k.reset); this.time = 0; }
  clearLedger() { this.renderer.compute(this.k.clearLedger); }
  setStore(array) {
    if (array.length !== this.terrain.cellCount) throw new Error('Subsurface.setStore: wrong length');
    const a = this.store.value; a.array.set(array); a.needsUpdate = true;
    this.renderer.compute(this.k.touch);
  }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  readStore() { return this._read(this.store); }
  // The ledger per cell (x recharge, y exfiltration, z leakage, w out through an edge; m), in double precision.
  async readLedger() {
    const a = await this._read(this.ledger), n = a.length / 8, out = new Float64Array(4 * n);
    for (let k = 0; k < n; k++) for (let c = 0; c < 4; c++) out[4 * k + c] = a[8 * k + c] + a[8 * k + 4 + c];
    return out;
  }

  dispose() { for (const b of [this.store, this.te, this.ledger]) b.value.dispose?.(); }
}
