// Water moving under the ground (open item 13; docs/PLAN-SUBSURFACE-FLOW.md; decisions 78, 80).
//
// TOPMODEL's saturated zone (Beven and Kirkby 1979; Beven 2012, Rainfall-Runoff Modelling, ch. 6),
// moved cell to cell as a kinematic wave on the GPU, as DHSVM does with its own transmissivity
// (Wigmosta, Vail and Lettenmaier 1994):
//   - state: d, each cell's storage deficit (m of water): how much more water the ground below it
//     would take before it is saturated to the surface. 0 is saturated; it has no lower bound
//     (the regolith and fractured rock beneath the soil, where base flow comes from);
//   - transmissivity falls exponentially with the deficit, T(d) = T0 exp(-d / m) (m^2/s);
//   - lateral flow down the ground's slope (kinematic: the water table parallel to the ground),
//     through the eight neighbours: Q_k = T tan(beta_k) b_k, tan(beta_k) the drop to neighbour k
//     over its distance, b_k the contour length (Quinn et al. 1991: 0.5 dx along the axes,
//     0.354 dx on the diagonals; with these the flow vector on a plane is the same in every
//     direction, sum(b_k l_k cos^2) = dx^2, derived here);
//   - sources and sinks: recharge (from the soil bucket, part 2; a uniform rate for checks) fills
//     the deficit; where it would go below 0 the rest comes out of the ground (exfiltration,
//     return flow, which part 2 hands to the surface water); leakage to deeper rock (none by
//     default);
//   - open edges let the flow out as if the slope went on (the ground beyond an edge mirrors the
//     cell behind); walls stop it.
// Two kernels a step, explicit in time: (1) each cell's transmissivity; (2) each cell gathers what
// its neighbours send it and updates its deficit and ledger. Sub-steps keep the kinematic wave's
// Courant number at most SUB_COURANT where the ground is soil-mantled; on steeper ground (cliffs)
// a cell's transmissivity is held to that same limit, so the step stays stable anywhere. The
// ledger (x recharge, y exfiltration, z leakage, w out through an edge; m of water) is a
// compensated (Kahan) sum, as the water's (decision 75).

import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec2, vec4, max, min, select, exp, storage } from 'three/tsl';
import * as C from './constants.js';
import { PIPES, pipeInside } from './pipes.js';

// Contour length of each of the eight directions, / dx (Quinn, Beven, Chevallier and Planchon 1991,
// Hydrological Processes 5, 59-79: 1/2 and sqrt(2)/4).
const B_AXIS = 0.5, B_DIAG = Math.SQRT2 / 4;

export class Subsurface {
  constructor(renderer, terrain, water) {
    this.renderer = renderer; this.terrain = terrain; this.water = water;
    const n = terrain.cellCount;
    this.deficit = instancedArray(n, 'vec2');       // d, m of water below saturation to the surface, as a compensated pair (hi, lo), as the water's depth (decision 79)
    this.te = instancedArray(n, 'float');           // this step's transmissivity (m^2/s)
    this.ledger = instancedArray(2 * n, 'vec4');    // compensated pair per cell (hi, lo): x recharge, y exfiltration, z leakage, w out through an edge (m)
    this.u = {
      dt: uniform(1),                                                // s, one sub-step
      recharge: uniform(0),                                          // m/s everywhere (checks; part 2 adds the bucket's)
      leak: uniform(C.SUB_LEAK_MM_PER_DAY * 1e-3 / 86400),           // m/s
      start: uniform(C.SUB_START_DEFICIT_M),                         // m, the deficit after reset
    };
    this.time = 0;
    this._build();
    this.reset();
  }

  // The longest stable sub-step (s) on soil-mantled ground: the kinematic wave's speed is at most
  // T0 tan(beta) / m (dQ/d(-d) per unit width).
  get maxStep() {
    const c = C.SUB_T0_M2_PER_S * C.SUB_MAX_SLOPE / C.SUB_M_M;
    return C.SUB_COURANT * this.terrain.cellSize / c;
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, A = dx * dx;
    const Dd = this.deficit, TE = this.te, LG = this.ledger, u = this.u;
    const ground = t._ground, idx = t._idx, open = this.water.openU;
    const T0 = C.SUB_T0_M2_PER_S, m = C.SUB_M_M;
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
    this.k = {};

    // 1. Transmissivity of each cell, held to the Courant limit on ground steeper than soil-mantled
    //    slopes: its wave speed T sum(b tan beta) / (m dx) times dt over dx at most SUB_COURANT.
    this.k.te = perCell((i, x, y) => {
      const T = exp(Dd.element(i).x.div(-m)).mul(T0).toVar();
      const cap = float(C.SUB_COURANT * m * A).div(max(drops(i, x, y).all.mul(u.dt), 1e-30));
      TE.element(i).assign(min(T, cap));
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
      const rech = u.recharge.mul(u.dt), leak = u.leak.mul(u.dt);
      // The change added to hi + lo exactly (TwoSum, Knuth 1969); where it would leave the deficit
      // below 0 the rest comes out of the ground and the cell is exactly saturated.
      const dv = Dd.element(i).toVar();
      const ch = te.mul(all).sub(inflow).mul(u.dt.div(A)).sub(rech).add(leak).toVar();
      const d1 = dv.x.add(dv.y).add(ch);
      const exf = max(d1.negate(), 0);
      const xd = dv.y.add(ch).toVar(), sd = dv.x.add(xd).toVar(), bp = sd.sub(dv.x).toVar();
      const e = dv.x.sub(sd.sub(bp)).add(xd.sub(bp));
      const wet = d1.lessThanEqual(0).or(sd.lessThanEqual(0));
      Dd.element(i).assign(select(wet, vec2(0, 0), vec2(sd, e)));
      // Kahan: y = add - lo; t = hi + y; lo = (t - hi) - y; hi = t.
      const add = vec4(rech, exf, leak, te.mul(edge).mul(u.dt.div(A)));
      const hi = LG.element(i.mul(2)).toVar(), lo = LG.element(i.mul(2).add(1)).toVar();
      const yv = add.sub(lo).toVar(), tv = hi.add(yv).toVar();
      LG.element(i.mul(2).add(1)).assign(tv.sub(hi).sub(yv));
      LG.element(i.mul(2)).assign(tv);
    });

    this.k.reset = perCell((i) => { Dd.element(i).assign(vec2(u.start, 0)); TE.element(i).assign(0); LG.element(i.mul(2)).assign(vec4(0)); LG.element(i.mul(2).add(1)).assign(vec4(0)); });
    this.k.clearLedger = perCell((i) => { LG.element(i.mul(2)).assign(vec4(0)); LG.element(i.mul(2).add(1)).assign(vec4(0)); });
    this.k.touch = Fn(() => { TE.element(0).assign(Dd.element(0).x); })().compute(1);
  }

  // Advance by `seconds`, in sub-steps no longer than maxStep (a check on ground of known, gentler
  // slope may allow longer ones; the kernel's limit keeps any steeper cell stable).
  step(seconds, maxStep = this.maxStep) {
    if (!(seconds > 0)) return;
    const n = Math.max(1, Math.ceil(seconds / maxStep));
    this.u.dt.value = seconds / n;
    const b = [];
    for (let k = 0; k < n; k++) b.push(this.k.te, this.k.move);
    this.renderer.compute(b);
    this.time += seconds;
  }
  // m/s of recharge everywhere (checks).
  setRecharge(mPerS) { this.u.recharge.value = Math.max(0, mPerS); }
  // Leakage to deeper rock (mm/day).
  setLeak(mmPerDay = C.SUB_LEAK_MM_PER_DAY) { this.u.leak.value = Math.max(0, mmPerDay) * 1e-3 / 86400; }
  // Every cell's deficit set to `deficit` (m), the ledger cleared.
  reset(deficit = C.SUB_START_DEFICIT_M) { this.u.start.value = deficit; this.renderer.compute(this.k.reset); this.time = 0; }
  clearLedger() { this.renderer.compute(this.k.clearLedger); }
  setDeficit(array) {
    if (array.length !== this.terrain.cellCount) throw new Error('Subsurface.setDeficit: wrong length');
    const a = this.deficit.value; for (let k = 0; k < array.length; k++) { a.array[2 * k] = array[k]; a.array[2 * k + 1] = 0; } a.needsUpdate = true;
    this.renderer.compute(this.k.touch);
  }

  // The deficit for other models' kernels (the plants' wetness, part 4) and the view's overlay:
  // a vec2 per cell, m; .x is the deficit (.y its tiny compensation).
  deficitNode() { return this.deficit; }
  deficitReadOnly() { return storage(this.deficit.value, 'vec2', this.terrain.cellCount).toReadOnly(); }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  // The deficit per cell (m), hi + lo in double precision.
  async readDeficit() {
    const a = await this._read(this.deficit), out = new Float64Array(a.length / 2);
    for (let k = 0; k < out.length; k++) out[k] = a[2 * k] + a[2 * k + 1];
    return out;
  }
  // The ledger per cell (x recharge, y exfiltration, z leakage, w out through an edge; m), in double precision.
  async readLedger() {
    const a = await this._read(this.ledger), n = a.length / 8, out = new Float64Array(4 * n);
    for (let k = 0; k < n; k++) for (let c = 0; c < 4; c++) out[4 * k + c] = a[8 * k + c] + a[8 * k + 4 + c];
    return out;
  }

  dispose() { for (const b of [this.deficit, this.te, this.ledger]) b.value.dispose?.(); }
}
