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
//
// The groundwater zone (decision 123; Scanlon et al. 2000's three-component TOPMODEL): a second
// instance of this class under the first, exponential, with its own m and T0, built first and
// passed as `below`. The layer above then stands for their storm-flow zone: its leakage is their
// eq. 5 per cell, min[C (mp - d), d_gw] (its perched water drains down, at most into the zone's
// room), handed over in pend.w and taken in full as the zone's recharge (`rechargeFrom`). The zone
// moves as the layer does and its water comes out where it saturates.

import { Fn, If, Loop, instancedArray, uniform, instanceIndex, int, float, vec2, vec4, max, min, select, exp, log, pow, storage } from 'three/tsl';
import * as C from './constants.js';
import { PIPES, pipeInside } from './pipes.js';

// Contour length of each of the eight directions, / dx (Quinn, Beven, Chevallier and Planchon 1991,
// Hydrological Processes 5, 59-79: 1/2 and sqrt(2)/4).
const B_AXIS = 0.5, B_DIAG = Math.SQRT2 / 4;

// The groundwater zone's transmissivity at saturation (m^2/s): T0gw = Q0gw exp(lambda), lambda SFBR's
// mean topographic index at GROUNDWATER_LAMBDA_AT_M, or, with 'model', at the grid's own cell size
// (interpolated in ln(cell size) over GROUNDWATER_SFBR_LAMBDA, held beyond its ends).
export function groundwaterT0(cellSize) {
  const L = C.GROUNDWATER_SFBR_LAMBDA, at = C.GROUNDWATER_LAMBDA_AT_M === 'model' ? cellSize : C.GROUNDWATER_LAMBDA_AT_M;
  const xs = Object.keys(L).map(Number).sort((a, b) => a - b), x = Math.min(Math.max(at, xs[0]), xs[xs.length - 1]);
  let lam = L[xs[0]];
  for (let k = 0; k + 1 < xs.length; k++) if (x >= xs[k] && x <= xs[k + 1]) { const t = Math.log(x / xs[k]) / Math.log(xs[k + 1] / xs[k]); lam = L[xs[k]] + t * (L[xs[k + 1]] - L[xs[k]]); }
  return C.GROUNDWATER_Q0_M_PER_H / 3600 * Math.exp(lam);
}

export class Subsurface {
  // opts: T0 (m^2/s, this store's transmissivity at saturation), form ('exponential' | 'power'), m,
  // below (the groundwater zone under this layer), rechargeFrom (the layer above, whose pend.w is
  // this store's recharge), cPerH (1/h, eq. 5's C from this layer down to the zone below; for fits).
  constructor(renderer, terrain, water, { T0 = C.SUB_T0_M2_PER_S, form, m, below = null, rechargeFrom = null, cPerH = C.GROUNDWATER_C_PER_H, pattern = C.GROUNDWATER_PATTERN, dcM = C.GROUNDWATER_LEAK_DC_M } = {}) {
    this.renderer = renderer; this.terrain = terrain; this.water = water;
    if (!(cPerH > 0)) throw new Error(`the zone's C must be above 0 per hour, not ${cPerH}`);
    this.cGw = cPerH / 3600;
    if (!['none', 'ramp', 'index'].includes(pattern)) throw new Error(`the layer's drainage pattern must be none, ramp or index, not ${pattern}`);
    if (!(dcM > 0)) throw new Error(`the ramp's Dc must be above 0 m, not ${dcM}`);
    this.pattern = pattern; this.dcM = dcM;
    this.T0 = T0; this.below = below; this.rechargeFrom = rechargeFrom;
    const n = terrain.cellCount;
    this.deficit = instancedArray(n, 'vec2');       // d, m of water below saturation to the surface, as a compensated pair (hi, lo), as the water's depth (decision 79)
    this.te = instancedArray(n, 'float');           // this step's transmissivity (m^2/s)
    this.ledger = instancedArray(2 * n, 'vec4');    // compensated pair per cell (hi, lo): x recharge, y exfiltration, z leakage, w out through an edge (m)
    // Water handed between the models (m), each taken in full by the next kernel: x recharge from
    // the plants' soil bucket (model/ecology.js adds its drainage), y exfiltration for the surface water;
    // z a copy of the deficit (m) for the bucket's drainage (its kernel has no room for another buffer).
    this.pend = instancedArray(n, 'vec4');
    this.sums = instancedArray(C.SUM_PARTS, 'vec4');   // whole-grid sums for the readout: x deficit, y exfiltration, z out through an edge, w recharge (m)
    this.outTotal = instancedArray(1, 'float');   // the shift's whole-grid outflow (m), summed by one thread from sums
    // With the groundwater zone: x the wetter of the two stores' implied wetness indices, y the
    // smaller of their deficits (m), for the plants, the soaked ground, the overlay and the beds.
    if (below) this.wet = instancedArray(n, 'vec2');
    // With the zone: eq. 5's C per cell over C (G3; GROUNDWATER_PATTERN): 1 ('none'); 1 / the mean of
    // min(1, Dgw / Dc) at the steady start ('ramp', which multiplies it by its own min(1, Dgw / Dc)
    // as the zone moves); (tan b / a) / its mean ('index'). Set by startSteady; cfSums its partial sums.
    if (below) { this.cf = instancedArray(new Float32Array(n).fill(1), 'float'); this.cfSums = instancedArray(C.SUM_PARTS + 1, 'float'); }   // the last slot their total
    this.u = {
      dt: uniform(1),                                                // s, one sub-step
      recharge: uniform(0),                                          // m/s everywhere (checks; part 2 adds the bucket's)
      leak: uniform(C.SUB_LEAK_MM_PER_DAY * 1e-3 / 86400),           // m/s
      start: uniform(C.SUB_START_DEFICIT_M),                         // m, the deficit after reset
      // The transmissivity's form (part 3 tests both): 0 TOPMODEL's exponential, T0 exp(-d / m); 1 the
      // power law of Ambroise, Beven and Freer 1996, T0 (1 - d / mp)^n (0 beyond mp).
      form: uniform(C.SUB_FORM), m: uniform(C.SUB_M_M), n: uniform(C.SUB_POWER_N), mp: uniform(C.SUB_POWER_MAX_DEFICIT_M),
      ramp: uniform(this.pattern === 'ramp' ? 1 : 0), dc: uniform(this.dcM),   // G3: the ramp on (1) and its Dc (m)
    };
    if (form !== undefined || m !== undefined) this.setTransmissivity({ form, m });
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
    const c = this.T0 * C.SUB_MAX_SLOPE * perStore;
    return C.SUB_COURANT * this.terrain.cellSize / c;
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, A = dx * dx;
    const Dd = this.deficit, TE = this.te, LG = this.ledger, u = this.u;
    const ground = t._ground, idx = t._idx, open = this.water.openU;
    const T0 = this.T0;
    const wg = [C.WORKGROUP_SIZE];
    const below = this.below, src = this.rechargeFrom, Cgw = this.cGw;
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
      let rech = u.recharge.mul(u.dt).add(pd.x), leak = u.leak.mul(u.dt);
      // The zone under it (eq. 5): the perched water drains at C, at most into the zone's room (its
      // deficit, less what already waits for it).
      // C per cell (G3): C times cf, and the ramp's min(1, Dgw / Dc); C dt at most 1 (no more than the
      // perched water drains in a sub-step).
      const down = below ? min(max(u.mp.sub(Dd.element(i).x), 0).mul(min(this.cFactor(i).mul(Cgw).mul(u.dt), 1)), max(below.deficit.element(i).x.sub(pd.w), 0)).toVar() : null;
      if (down) leak = leak.add(down);
      // The zone: the layer above's drainage is its recharge, taken in full.
      if (src) { const got = src.pend.element(i).w.toVar(); rech = rech.add(got); src.pend.element(i).w.assign(0); }   // read before it is cleared (TSL inlines a read where it is used)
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
      this.pend.element(i).assign(vec4(0, pd.y.add(exf), select(wet, float(0), sd.add(e)), down ? pd.w.add(down) : float(0)));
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
    // The steady start's last touch, for the zone (decision 123): its whole store relaxes slowly (about
    // m / R, 81 days), its deficits' pattern fast. So after the relaxation every cell's deficit moves by
    // m ln(out / (R A)), with out what it let out (seeping up and through the edges) over the last
    // `steadyS` seconds, summed on the GPU (k.sums first): TOPMODEL's outflow goes as exp(-S / m).
    this.u.steadyR = uniform(0); this.u.steadyS = uniform(1);
    this.k.outTotal = Fn(() => {   // one thread: each cell then reads one total, not SUM_PARTS parts (4 G reads at 2048)
      const acc = float(0).toVar();
      Loop(C.SUM_PARTS, ({ i: k }) => { const v = this.sums.element(k); acc.addAssign(v.y.add(v.z)); });
      this.outTotal.element(0).assign(acc);
    })().compute(1, [1]);
    this.k.shift = perCell((i) => {
      const ratio = this.outTotal.element(0).div(max(u.steadyR.mul(u.steadyS).mul(total), 1e-30));
      const d0 = Dd.element(i).x, d = d0.add(u.m.mul(log(max(ratio, 1e-6))));
      Dd.element(i).assign(vec2(select(d0.greaterThan(0), max(d, 0), d0), 0));   // saturated cells stay so (they seep)
    });
    if (below) this.k.wet = perCell((i) => {
      const d1 = Dd.element(i).x, dg = below.deficit.element(i).x;
      this.wet.element(i).assign(vec2(max(this.impliedIndex(d1), below.impliedIndex(dg)), min(d1, dg)));
    });
  }

  // The groundwater zone: the layer above it, whose drainage (pend.w) is its recharge. The zone is
  // built before the layer (the layer reads its deficit), so its kernels are built again here.
  attachAbove(layer) { this.rechargeFrom = layer; this._build(); }

  // Advance by `seconds`, in sub-steps no longer than maxStep (a check on ground of known, gentler
  // slope may allow longer ones; the kernel's limit keeps any steeper cell stable).
  // With the groundwater zone: one sub-step for both, the shorter of their limits, the zone after the
  // layer in each, so it takes each sub-step's drainage as it comes (not a whole span's at once).
  step(seconds, maxStep = this.maxStep) {
    if (!(seconds > 0)) return;
    const Z = this.below, lim = Z ? Math.min(maxStep, Z.maxStep) : maxStep;
    const n = Math.max(1, Math.ceil(seconds / lim));
    this.u.dt.value = seconds / n;
    if (Z) Z.u.dt.value = seconds / n;
    const b = [];
    for (let k = 0; k < n; k++) { b.push(this.k.te, this.k.move); if (Z) b.push(Z.k.te, Z.k.move); }
    this.renderer.compute(b);
    this.time += seconds;
    if (Z) Z.time += seconds;
  }
  // After a batch of water steps: the layer over the same seconds (the bucket's drainage, handed
  // over in pend.x, is its recharge), then what came out of the ground onto the surface.
  // Steps wait until SUB_STEP_S of water time has gathered (the recharge waits in pend.x).
  // On the page (spread: true) a step's kernels go on three frames in turn, transmissivity, then
  // the move, then the hand-off and the plants' effects, so no frame carries all of it (at 2048 a
  // 0.8 ms spike costs a frame its vsync and the step governor cuts water steps; decision 81). A
  // step that needs more than one sub-step runs whole.
  afterWater(seconds, { spread = false } = {}) {
    if (this.relaxing) return;   // the start is still relaxing (relaxTick): the water's seconds pass without the ground
    if (this.phase) {   // a step under way: its next kernel
      if (this.phase === 1) { this.renderer.compute(this.k.move); this.phase = 2; }
      else { this._finishStep(); }
      this.waiting = (this.waiting ?? 0) + seconds;
      return;
    }
    this.waiting = (this.waiting ?? 0) + seconds;
    if (this.waiting < C.SUB_STEP_S) return;
    if (spread && this.waiting <= this.maxStep) {
      this.u.dt.value = this.waiting; this.time += this.waiting; this._stepS = this.waiting; this.waiting = 0; this._spread = true;
      this.renderer.compute(this.k.te); this.phase = 1;
      return;
    }
    this._stepS = this.waiting; this._spread = false; this.step(this.waiting); this.waiting = 0;
    this._finishStep();
  }
  _finishStep() {
    if (this.below) {   // the zone: stepped here when the layer's own step was spread over frames (step() steps it otherwise)
      if (this._spread) this.below.step(this._stepS);
      this.renderer.compute(this.below.k.toSurface);
    }
    this.renderer.compute(this.k.toSurface);
    if (this.below) this.renderer.compute(this.k.wet);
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
  // With the groundwater zone under it (decision 123): nearly all the recharge passes to the zone
  // (eq. 5 drains the perched water at C, 17 h, against a recharge of about 0.02 mm/h), so the zone
  // takes the formula under R, and the layer, where the zone has room, holds only the perched water
  // R / C that drains it (mp - R / C, if drier than the formula's); where the zone is saturated it
  // drains as before. Then the relaxation, both together.
  // deferred: the formula now, the relaxation later, a slice a frame (relaxTick; the page's openings,
  // decision 127): until it ends, `relaxing` is set and afterWater lets the water's seconds pass.
  startSteady(env, rechargeMPerS = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / (365.25 * 86400), { relaxDays = this.below ? C.GROUNDWATER_RELAX_DAYS : C.SUB_RELAX_DAYS, deferred = false } = {}) {
    this.relaxing = null;
    if (this.below) this.below.startSteady(env, rechargeMPerS, { relaxDays: 0 });
    if (this._steadyEnv !== env) {
      const T0 = this.T0, total = this.terrain.cellCount, u = this.u, below = this.below, Cgw = this.cGw;
      this._steadyR = uniform(0);
      this.k.steady = Fn(() => {
        const i = int(instanceIndex);
        If(i.lessThan(total), () => {
          // Exponential: d = -m (ln(R / T0) + ln(a / tan b)); power law: d = mp (1 - (R a / (T0 tan b))^(1 / n)).
          const lnx = this._steadyR.div(T0).log().add(env.element(i).w);
          const dExp = lnx.mul(u.m.negate()), dPow = float(1).sub(exp(lnx.div(u.n))).mul(u.mp);
          let d = max(select(u.form.equal(1), dPow, dExp), 0);
          if (below) d = select(below.deficit.element(i).x.greaterThan(0), max(d, max(u.mp.sub(this._steadyR.div(max(this.cFactor(i), 1e-12).mul(Cgw))), 0)), d);
          this.deficit.element(i).assign(vec2(d, 0));
          this.pend.element(i).assign(vec4(0, 0, d, 0));
        });
      })().compute(total, [C.WORKGROUP_SIZE]);
      if (below) {   // G3: cf from the zone's steady start or the index, then over its mean
        const SP = C.SUM_PARTS, perS = total / SP, cf = this.cf, sums = this.cfSums;
        this.k.cfRaw = Fn(() => {
          const i = int(instanceIndex);
          If(i.lessThan(total), () => {
            const ramp = min(max(below.deficit.element(i).x, 0).div(u.dc), 1);
            const index = exp(min(env.element(i).w.negate(), 30));   // tan b / a (a / tan b = exp(the index))
            cf.element(i).assign(select(u.ramp.equal(1), ramp, index));
          });
        })().compute(total, [C.WORKGROUP_SIZE]);
        this.k.cfSum = Fn(() => {
          const tid = int(instanceIndex), acc = float(0).toVar();
          Loop(perS, ({ i: k }) => { acc.addAssign(cf.element(k.mul(SP).add(tid))); });
          sums.element(tid).assign(acc);
        })().compute(SP, [64]);
        this.k.cfTotal = Fn(() => {   // one thread: each cell then reads one total, not SP parts (4 G reads at 2048)
          const acc = float(0).toVar();
          Loop(SP, ({ i: k }) => { acc.addAssign(sums.element(k)); });
          sums.element(SP).assign(acc);
        })().compute(1, [1]);
        this.k.cfNorm = Fn(() => {
          const i = int(instanceIndex);
          If(i.lessThan(total), () => {
            const mean = max(sums.element(SP).div(total), 1e-12);
            cf.element(i).assign(select(u.ramp.equal(1), float(1), cf.element(i)).div(mean));
          });
        })().compute(total, [C.WORKGROUP_SIZE]);
        this.k.cfOne = Fn(() => { const i = int(instanceIndex); If(i.lessThan(total), () => { cf.element(i).assign(1); }); })().compute(total, [C.WORKGROUP_SIZE]);
      }
      this._steadyEnv = env;
    }
    this._steadyR.value = rechargeMPerS;
    if (this.below) this.renderer.compute(this.pattern === 'none' ? this.k.cfOne : [this.k.cfRaw, this.k.cfSum, this.k.cfTotal, this.k.cfNorm]);
    this.renderer.compute(this.k.steady);
    if (relaxDays > 0 && deferred) {
      this.relaxing = { R: rechargeMPerS, days: relaxDays, left: relaxDays * 86400, lastDay: false, ticks: 0, subSteps: 0 };
      this._settle();
      return;
    }
    if (relaxDays > 0) {
      const keep = this.u.recharge.value;
      this.u.recharge.value = rechargeMPerS;
      if (this.below && relaxDays > 1) {   // the zone: the last day measured, then its store set to let out R
        const Z = this.below;
        this.step((relaxDays - 1) * 86400);
        this.renderer.compute(Z.k.clearLedger);
        this.step(86400);
        Z.u.steadyR.value = rechargeMPerS; Z.u.steadyS.value = 86400;
        this.renderer.compute([Z.k.sums, Z.k.outTotal, Z.k.shift]);
      } else this.step(relaxDays * 86400);
      this.u.recharge.value = keep;
      this.renderer.compute(this.k.clearPend);
      if (this.below) this.renderer.compute(this.below.k.clearPend);
    }
    this._settle();
  }
  // The start's bookkeeping: the ledgers cleared, the clocks at 0, a new start counted.
  _settle(why = 'start') {
    this.renderer.compute(this.k.clearLedger);
    if (this.below) { this.renderer.compute([this.below.k.clearLedger, this.k.wet]); this.below.time = 0; this.below.waiting = 0; }
    this.time = 0; this.waiting = 0; this.phase = 0; this.starts++; this.handed = 0;
    this.afterStart?.(why);   // the plants' lasting wetness starts again from the ground as it now is (model/ecology.js)
  }
  // A slice of a deferred relaxation: at most `maxSubSteps` sub-steps under the start's recharge,
  // as startSteady would have run them (the zone's last day measured, then its store set to let
  // out R; what came out of the ground dropped). True when it has ended (or none was pending).
  relaxTick(maxSubSteps) {
    const r = this.relaxing;
    if (!r) return true;
    const Z = this.below, lim = Z ? Math.min(this.maxStep, Z.maxStep) : this.maxStep, shift = Z && r.days > 1;
    if (shift && !r.lastDay && r.left <= 86400) { this.renderer.compute(Z.k.clearLedger); r.lastDay = true; }
    let span = Math.min(r.left, Math.max(1, Math.floor(maxSubSteps)) * lim);
    if (shift && !r.lastDay) span = Math.min(span, r.left - 86400);
    const keep = this.u.recharge.value;
    this.u.recharge.value = r.R;
    this.step(span);
    this.u.recharge.value = keep;
    r.left -= span; r.ticks++; r.subSteps += Math.max(1, Math.ceil(span / lim));
    if (r.left > 1e-6) return false;
    if (shift) { Z.u.steadyR.value = r.R; Z.u.steadyS.value = 86400; this.renderer.compute([Z.k.sums, Z.k.outTotal, Z.k.shift]); }
    this.renderer.compute(this.k.clearPend);
    if (Z) this.renderer.compute(Z.k.clearPend);
    this.relaxed = { ticks: r.ticks, subSteps: r.subSteps, days: r.days };
    this.relaxing = null;
    this._settle('relaxed');
    return true;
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
    const r = { time, start, handed, stale: start !== this.starts, deficit: s[0] * A, returned: s[1] * A, outUnder: s[2] * A, recharged: s[3] * A };
    // With the groundwater zone: what came out of either store and what left under the edges from
    // either (the readout's seeping counts both); the zone's own, and its deficit, besides.
    if (this.below) { const z = await this.below.readout(); r.returned += z.returned; r.outUnder += z.outUnder; r.deepReturned = z.returned; r.deepDeficit = z.deficit; }
    return r;
  }
  async readPending() { return this._read(this.pend); }
  async readCFactor() { return this.cf ? this._read(this.cf) : null; }   // G3: cf per cell (checks)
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
  reset(deficit = C.SUB_START_DEFICIT_M) { this.relaxing = null; this.u.start.value = deficit; this.renderer.compute(this.k.reset); this.time = 0; this.waiting = 0; this.phase = 0; this.starts++; this.handed = 0; if (this.below) { this.below.reset(deficit); this.renderer.compute(this.k.wet); } this.afterStart?.('start'); }
  clearLedger() { this.renderer.compute(this.k.clearLedger); this.below?.clearLedger(); }
  setDeficit(array) {
    if (array.length !== this.terrain.cellCount) throw new Error('Subsurface.setDeficit: wrong length');
    this.relaxing = null;   // a deficit set by hand (a spun-up start) ends a pending relaxation
    const a = this.deficit.value; for (let k = 0; k < array.length; k++) { a.array[2 * k] = array[k]; a.array[2 * k + 1] = 0; } a.needsUpdate = true;
    this.renderer.compute([this.k.touch, this.k.syncPend]);
    if (this.below) this.renderer.compute(this.k.wet);
    this.afterStart?.('start');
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
    return lnT.add(Math.log(this.T0 / R));
  }
  // eq. 5's C at cell i over C (G3): cf, times min(1, Dgw / Dc) with the ramp. A node.
  cFactor(i) {
    const u = this.u, ramp = min(max(this.below.deficit.element(i).x, 0).div(u.dc), 1);
    return select(u.ramp.equal(1), ramp, float(1)).mul(this.cf.element(i));
  }
  // With the groundwater zone (decision 123; Claude (hub)'s pick, revisable): the plants' wetness,
  // the soaked ground and the overlay read the wetter of the two stores, as Scanlon et al. 2000 let
  // both contribute to the surface's saturation. d1 is this layer's deficit at cell i (a node).
  // Read from `wet` (refreshed after each step), so the readers' kernels read no more buffers than
  // before (several are at WebGPU's 8).
  indexAt(i, d1) { return this.below ? this.wet.element(i).x : this.impliedIndex(d1); }
  saturationAt(i, d1) { return this.below ? this.wet.element(i).y : d1; }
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

  dispose() { for (const b of [this.deficit, this.te, this.ledger, this.pend, this.sums, this.outTotal, this.wet, this.cf, this.cfSums].filter(Boolean)) b.value.dispose?.(); this.below?.dispose(); }
}
