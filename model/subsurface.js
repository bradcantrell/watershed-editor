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

import { Fn, If, Loop, instancedArray, uniform, instanceIndex, int, float, vec2, vec4, max, min, select, exp, log, pow, storage } from 'three/tsl';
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
    // Water handed between the models (m), each taken in full by the next kernel: x recharge from
    // the plants' soil bucket (model/ecology.js adds its drainage), y exfiltration for the surface water;
    // z a copy of the deficit (m) for the bucket's drainage (its kernel has no room for another buffer).
    this.pend = instancedArray(n, 'vec4');
    this.sums = instancedArray(C.SUM_PARTS, 'vec4');   // whole-grid sums for the readout: x deficit, y exfiltration, z out through an edge, w recharge (m)
    this.u = {
      dt: uniform(1),                                                // s, one sub-step
      recharge: uniform(0),                                          // m/s everywhere (checks; part 2 adds the bucket's)
      leak: uniform(C.SUB_LEAK_MM_PER_DAY * 1e-3 / 86400),           // m/s
      start: uniform(C.SUB_START_DEFICIT_M),                         // m, the deficit after reset
      // The transmissivity's form (part 3 tests both): 0 TOPMODEL's exponential, T0 exp(-d / m); 1 the
      // power law of Ambroise, Beven and Freer 1996, T0 (1 - d / mp)^n (0 beyond mp).
      form: uniform(C.SUB_FORM), m: uniform(C.SUB_M_M), n: uniform(C.SUB_POWER_N), mp: uniform(C.SUB_POWER_MAX_DEFICIT_M),
    };
    this.time = 0;
    this.starts = 0;   // resets and steady starts so far (readout)
    this.handed = 0;   // hand-offs to the surface since the last reset or steady start (readout)
    this._build();
    this.reset();
  }

  // The longest stable sub-step (s) on soil-mantled ground: the kinematic wave's speed is at most
  // T0 tan(beta) / m (dQ/d(-d) per unit width).
  get maxStep() {
    // dT/d(-d) at saturation, per T0: 1 / m (exponential) or n / mp (power law).
    const u = this.u, perStore = u.form.value === 1 ? u.n.value / u.mp.value : 1 / u.m.value;
    const c = C.SUB_T0_M2_PER_S * C.SUB_MAX_SLOPE * perStore;
    return C.SUB_COURANT * this.terrain.cellSize / c;
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, A = dx * dx;
    const Dd = this.deficit, TE = this.te, LG = this.ledger, u = this.u;
    const ground = t._ground, idx = t._idx, open = this.water.openU;
    const T0 = C.SUB_T0_M2_PER_S;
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
      const d = Dd.element(i).x.toVar(), power = u.form.equal(1);
      const T = select(power, pow(max(float(1).sub(d.div(u.mp)), 0), u.n), exp(d.div(u.m.negate()))).mul(T0).toVar();
      // The store per unit change of T over T (the wave's speed is T / that): m, or (mp - d) / n.
      const store = select(power, max(u.mp.sub(d), 1e-6).div(u.n), u.m);
      const cap = store.mul(C.SUB_COURANT * A).div(max(drops(i, x, y).all.mul(u.dt), 1e-30));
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
      const pd = this.pend.element(i).toVar();
      const rech = u.recharge.mul(u.dt).add(pd.x), leak = u.leak.mul(u.dt);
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
      this.pend.element(i).assign(vec4(0, pd.y.add(exf), select(wet, float(0), sd.add(e)), 0));
      // Kahan: y = add - lo; t = hi + y; lo = (t - hi) - y; hi = t.
      const add = vec4(rech, exf, leak, te.mul(edge).mul(u.dt.div(A)));
      const hi = LG.element(i.mul(2)).toVar(), lo = LG.element(i.mul(2).add(1)).toVar();
      const yv = add.sub(lo).toVar(), tv = hi.add(yv).toVar();
      LG.element(i.mul(2).add(1)).assign(tv.sub(hi).sub(yv));
      LG.element(i.mul(2)).assign(tv);
    });

    // 3. Exfiltration to the surface water (return flow and base flow): added to the water's
    //    compensated depth (decision 79) and counted in its ledger's water in.
    const W = this.water, WD = W.depth, WV = W.velocity, WL = W.ledger;
    this.k.toSurface = perCell((i) => {
      const pd = this.pend.element(i).toVar();
      If(pd.y.greaterThan(0), () => {   // most cells have nothing to hand over: they only read
        const hi = WD.element(i).toVar(), lo = WV.element(i).w.toVar();
        const xd = lo.add(pd.y).toVar(), sd = hi.add(xd).toVar(), bp = sd.sub(hi).toVar();
        WD.element(i).assign(sd);
        WV.element(i).w.assign(hi.sub(sd.sub(bp)).add(xd.sub(bp)));
        WL.element(i).x.addAssign(pd.y);
        this.pend.element(i).y.assign(0);
      });
    });

    // Whole-grid sums for the readout (strided, as the water's).
    const SP = C.SUM_PARTS, perS = total / SP;
    this.k.sums = Fn(() => {
      const tid = int(instanceIndex), acc = vec4(0).toVar();
      Loop(perS, ({ i: k }) => {
        const c = k.mul(SP).add(tid), hi = LG.element(c.mul(2)), lo = LG.element(c.mul(2).add(1));
        const l = hi.add(lo);
        acc.addAssign(vec4(Dd.element(c).x, l.y, l.w, l.x));
      });
      this.sums.element(tid).assign(acc);
    })().compute(SP, [64]);

    this.k.reset = perCell((i) => { Dd.element(i).assign(vec2(u.start, 0)); this.pend.element(i).assign(vec4(0, 0, u.start, 0)); TE.element(i).assign(0); LG.element(i.mul(2)).assign(vec4(0)); LG.element(i.mul(2).add(1)).assign(vec4(0)); });
    this.k.syncPend = perCell((i) => { this.pend.element(i).z.assign(Dd.element(i).x); });   // the deficit's copy for the bucket's drainage, after a set deficit
    this.k.clearPend = perCell((i) => { const pd = this.pend.element(i).toVar(); this.pend.element(i).assign(vec4(0, 0, pd.z, 0)); });   // what came out of the ground and what waits to recharge, dropped (the relaxed start)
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
  // After a batch of water steps: the layer over the same seconds (the bucket's drainage, handed
  // over in pend.x, is its recharge), then what came out of the ground onto the surface.
  // Steps wait until SUB_STEP_S of water time has gathered (the recharge waits in pend.x).
  // On the page (spread: true) a step's kernels go on three frames in turn, transmissivity, then
  // the move, then the hand-off and the plants' effects, so no frame carries all of it (at 2048 a
  // 0.8 ms spike costs a frame its vsync and the step governor cuts water steps; decision 81). A
  // step that needs more than one sub-step runs whole.
  afterWater(seconds, { spread = false } = {}) {
    if (this.phase) {   // a step under way: its next kernel
      if (this.phase === 1) { this.renderer.compute(this.k.move); this.phase = 2; }
      else { this._finishStep(); }
      this.waiting = (this.waiting ?? 0) + seconds;
      return;
    }
    this.waiting = (this.waiting ?? 0) + seconds;
    if (this.waiting < C.SUB_STEP_S) return;
    if (spread && this.waiting <= this.maxStep) {
      this.u.dt.value = this.waiting; this.time += this.waiting; this._stepS = this.waiting; this.waiting = 0;
      this.renderer.compute(this.k.te); this.phase = 1;
      return;
    }
    this._stepS = this.waiting; this.step(this.waiting); this.waiting = 0;
    this._finishStep();
  }
  _finishStep() {
    this.renderer.compute(this.k.toSurface);
    this.phase = 0; this.handed++;
    this.afterStep?.();   // the plants' effects on the water follow the new deficits (model/ecology.js)
    this.channel?.afterLayerStep(this._stepS);   // the channel cells follow the water's flow (model/channel.js)
  }
  // TOPMODEL's steady state under a recharge rate R everywhere (Beven and Kirkby 1979): a cell's
  // flow is R a, so T0 exp(-d / m) tan(b) = R a and d = -m (ln(R / T0) + ln(a / tan b)), from the
  // plants' wetness index (env.w, model/ecology.js) of the long-term mode's routing; 0 where that
  // is below 0 (saturated). A new landscape starts here, so its streams run from the first frame.
  // The formula's routing is the long-term mode's D8, not the layer's own eight neighbours, so it is
  // then relaxed: `relaxDays` of the layer's own steps under the same recharge, what comes out of the
  // ground meanwhile thrown away (it is the start, not water the surface should get), the ledger
  // cleared after (open item 32; SUB_RELAX_DAYS).
  startSteady(env, rechargeMPerS = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / (365.25 * 86400), { relaxDays = C.SUB_RELAX_DAYS } = {}) {
    if (this._steadyEnv !== env) {
      const T0 = C.SUB_T0_M2_PER_S, total = this.terrain.cellCount, u = this.u;
      this._steadyR = uniform(0);
      this.k.steady = Fn(() => {
        const i = int(instanceIndex);
        If(i.lessThan(total), () => {
          // Exponential: d = -m (ln(R / T0) + ln(a / tan b)); power law: d = mp (1 - (R a / (T0 tan b))^(1 / n)).
          const lnx = this._steadyR.div(T0).log().add(env.element(i).w);
          const dExp = lnx.mul(u.m.negate()), dPow = float(1).sub(exp(lnx.div(u.n))).mul(u.mp);
          const d = max(select(u.form.equal(1), dPow, dExp), 0);
          this.deficit.element(i).assign(vec2(d, 0));
          this.pend.element(i).assign(vec4(0, 0, d, 0));
        });
      })().compute(total, [C.WORKGROUP_SIZE]);
      this._steadyEnv = env;
    }
    this._steadyR.value = rechargeMPerS;
    this.renderer.compute(this.k.steady);
    if (relaxDays > 0) {
      const keep = this.u.recharge.value;
      this.u.recharge.value = rechargeMPerS;
      this.step(relaxDays * 86400);
      this.u.recharge.value = keep;
      this.renderer.compute(this.k.clearPend);
    }
    this.renderer.compute(this.k.clearLedger);
    this.time = 0; this.waiting = 0; this.phase = 0; this.starts++; this.handed = 0;
  }
  // Small readout: m^3 held below saturation (the deficit summed), come out of the ground, left
  // through the edges and recharged, since the last reset. `start` counts the resets and steady
  // starts, and `time` and `handed` (hand-offs so far) are taken when the readout is asked for, so a
  // readout that was under way across a reset can be told apart (main.js's seeping rate).
  async readout() {
    const time = this.time, start = this.starts, handed = this.handed;
    this.renderer.compute(this.k.sums);
    const a = await this._read(this.sums), A = this.terrain.cellSize ** 2, s = [0, 0, 0, 0];
    for (let k = 0; k < a.length; k += 4) for (let c = 0; c < 4; c++) s[c] += a[k + c];
    return { time, start, handed, stale: start !== this.starts, deficit: s[0] * A, returned: s[1] * A, outUnder: s[2] * A, recharged: s[3] * A };
  }
  async readPending() { return this._read(this.pend); }
  // The transmissivity's form and parameters (part 3): { form: 'exponential' | 'power', m, n, mp }.
  setTransmissivity({ form, m, n, mp } = {}) {
    const u = this.u;
    if (form !== undefined) { if (form !== 'exponential' && form !== 'power') throw new Error(`Subsurface: unknown form "${form}"`); u.form.value = form === 'power' ? 1 : 0; }
    if (m !== undefined) u.m.value = m;
    if (n !== undefined) u.n.value = n;
    if (mp !== undefined) u.mp.value = mp;
  }
  // m/s of recharge everywhere (checks).
  setRecharge(mPerS) { this.u.recharge.value = Math.max(0, mPerS); }
  // Leakage to deeper rock (mm/day).
  setLeak(mmPerDay = C.SUB_LEAK_MM_PER_DAY) { this.u.leak.value = Math.max(0, mmPerDay) * 1e-3 / 86400; }
  // Every cell's deficit set to `deficit` (m), the ledger cleared.
  reset(deficit = C.SUB_START_DEFICIT_M) { this.u.start.value = deficit; this.renderer.compute(this.k.reset); this.time = 0; this.waiting = 0; this.phase = 0; this.starts++; this.handed = 0; }
  clearLedger() { this.renderer.compute(this.k.clearLedger); }
  setDeficit(array) {
    if (array.length !== this.terrain.cellCount) throw new Error('Subsurface.setDeficit: wrong length');
    const a = this.deficit.value; for (let k = 0; k < array.length; k++) { a.array[2 * k] = array[k]; a.array[2 * k + 1] = 0; } a.needsUpdate = true;
    this.renderer.compute([this.k.touch, this.k.syncPend]);
  }

  // The deficit for other models' kernels (the plants' wetness, part 4) and the view's overlay:
  // a vec2 per cell, m; .x is the deficit (.y its tiny compensation).
  deficitNode() { return this.deficit; }
  // The wetness index a deficit d implies (decision 82): ln(a / tan b) = ln(T(d) / R) at steady
  // state, with R the steady start's recharge. At the steady start it is the topographic index,
  // capped at ln(T0 / R) (10.7) where the ground is saturated. For the plants and the overlay.
  impliedIndex(d) {
    const u = this.u, R = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / (365.25 * 86400);
    const lnT = select(u.form.equal(1), log(max(float(1).sub(d.div(u.mp)), 1e-6)).mul(u.n), d.div(u.m).negate());
    return lnT.add(Math.log(C.SUB_T0_M2_PER_S / R));
  }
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

  dispose() { for (const b of [this.deficit, this.te, this.ledger, this.pend, this.sums]) b.value.dispose?.(); }
}
