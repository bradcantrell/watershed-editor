// Long-term landscape evolution on the GPU (part 4 B3b): thousands of years per second, for the
// pattern that storms alone cannot reach at real rates (see docs/DECISIONS.md, entry 13).
//
// Each step of dt years, on the same ground (terrain height + change), soil and creep as the rest
// of the model:
//   0. a filled surface for routing (Planchon and Darboux 2002), so water crosses pits and lakes;
//   1. flow directions: every cell sends its water to its lower neighbours (8 directions), in
//      proportion to slope^p (multiple flow directions, Freeman 1991, Computers & Geosciences 17);
//      a very large p is D8 (all to the steepest), as Landlab's FlowDirectorD8.
//   2. discharge Q (m^3/yr) = annual rainfall x the area draining through the cell, accumulated by
//      Jacobi sweeps that start from the previous step's Q (the landscape changes little per step,
//      so a few sweeps keep it converged). Fast drainage-area estimates are what make stream-power
//      erosion interactive (Schott et al. 2023, ACM Trans. Graph. 42(5) 162); the warm-started
//      Jacobi form here is this sandbox's own.
//   3. SPACE (Shobe, Tucker and Barnhart 2017, Geosci. Model Dev. 10, 4577-4604), as Landlab's
//      SpaceLargeScaleEroder: sediment and bedrock entrainment
//        Es = K_sed Q^m S^n (1 - exp(-H/H*)),  Er = K_br Q^m S^n exp(-H/H*),
//      deposition v Qs / Q, and the local analytic solution for the soil depth H over dt.
//      The sediment flux Qs is accumulated downstream by Jacobi sweeps like Q.
//   4. the soil change of each cell comes from the divergence of that one converged flux field,
//      so what leaves a cell is exactly what arrives downstream (sediment is conserved exactly);
//      cells on an open edge hold their height (base level) and what reaches them leaves the map.
//   5. hillslope creep (model/erosion.js) over the same years; optional uplift.
// Before step 3, soil production (decision 117): rock weathers into soil at
//   P = P0 exp(-H / h*)  (Heimsath et al. 1997, Nature 388; decision 66's constants),
// as Landlab pairs SPACE with its ExponentialWeatherer. Over dt, exactly, H' = h* ln(exp(H / h*) +
// P0 dt / h*) = H + h* ln(1 + P0 dt / h* exp(-H / h*)). In place and with no change in the ground's height (isovolumetric weathering: the
// bedrock surface lowers by what the soil gains, and the solid the new soil's pores stand for, the
// porosity phi of it, leaves in solution); `weathered` counts it. Without it, SPACE and creep carry
// the soil away and nothing makes more: on grown hills seed 2 the mean soil fell from 1.02 m to
// 0.007 m in 120,000 years and the plants, which need soil, with it (decision 117).
// Ground years are years of average climate: discharge uses the annual rainfall.

import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec4, max, min, select, pow, exp, log, sqrt } from 'three/tsl';
import * as C from './constants.js';
import { PIPES, pipeInside } from './pipes.js';

export class LongTerm {
  constructor(renderer, terrain, erosion, water) {
    this.renderer = renderer; this.terrain = terrain; this.erosion = erosion; this.water = water;
    const n = terrain.cellCount;
    this.weights = instancedArray(2 * n, 'vec4');   // share of the water sent to each of the 8 neighbours (axis, diagonal)
    this.slope = instancedArray(n, 'float');        // steepest descent slope (m/m)
    this.qA = instancedArray(n, 'float'); this.qB = instancedArray(n, 'float');      // discharge (m^3/yr), ping-pong
    this.sA = instancedArray(n, 'float'); this.sB = instancedArray(n, 'float');      // sediment flux leaving (m^3/yr), ping-pong
    this.ero = instancedArray(n, 'vec4');            // x: bedrock erosion rate with the new soil (m/yr), y: omega_sed, z: omega_br, w: new soil (provisional)
    this.ledger = instancedArray(n, 'float');        // m^3 of sediment that reached each open-edge cell (left the map)
    this.kMult = instancedArray(n, 'float');         // loose-soil erodibility multiplier from the plant cover (1 without plants' effects; model/ecology.js writes it)
    this.fillA = instancedArray(n, 'float'); this.fillB = instancedArray(n, 'float');   // filled surface for routing (m), ping-pong
    this.weathered = instancedArray(n, 'float');     // m of rock weathered into soil in place since the last reset (soil production)
    this.producing = true;                           // soil production on (off while generated hills are aged with sped-up erosion, main.js)
    this.u = {
      runoff: uniform(C.ANNUAL_RAINFALL_DEFAULT_MM * 1e-3), dt: uniform(C.LT_DT_YEARS), uplift: uniform(C.LT_UPLIFT_M_PER_YR),
      p: uniform(C.LT_MFD_EXPONENT), d8: uniform(0), kBr: uniform(C.LT_K_BR), kSed: uniform(C.LT_K_SED),
    };
    this.years = 0;
    this.cold = true;
    this._build();
    this.renderer.compute(this.k.kNeutral);
    this.reset();
  }

  _build() {
    const t = this.terrain, e = this.erosion, N = t.size, dx = t.cellSize, total = t.cellCount, A = dx * dx;
    const Z = t.change, T = t.soil, W = this.weights, SL = this.slope, ER = this.ero, LG = this.ledger, u = this.u;
    const idx = t._idx, ground = t._ground, wg = [C.WORKGROUP_SIZE];
    const open = this.water.openU;
    const perCell = (body) => Fn(() => { const i = int(instanceIndex); If(i.lessThan(total), () => body(i, i.mod(N), i.div(N))); })().compute(total, wg);
    const onOpenEdge = (x, y) => x.equal(0).and(open.w.greaterThan(0.5)).or(x.equal(N - 1).and(open.e.greaterThan(0.5)))
      .or(y.equal(0).and(open.n.greaterThan(0.5))).or(y.equal(N - 1).and(open.s.greaterThan(0.5)));
    const slot = (k, p) => k.mul(2).add(p.buf === 'A' ? 0 : 1);
    const { LT_M: m, LT_N: nExp, LT_H_STAR: Hs, LT_PHI: phi, LT_V_S: vs, LT_F_F: Ff } = C;
    this.k = {};

    // 0. Filled surface for routing: the fixed point of F = z on open edges and elsewhere
    // F = max(z, min over neighbours of F_j + eps) (the surface Planchon and Darboux 2002, Catena 46,
    // iterate to), one Jacobi sweep of that equation, started from above each step (fillInit). Water crosses pits and lakes to their spill point as with Landlab's
    // DepressionFinderAndRouter; cells under a lake are "flooded".
    const F = [this.fillA, this.fillB];
    const fill = (from, to) => perCell((i, x, y) => {
      const z = ground(i);
      let m0 = float(3.4e38);
      for (const p of PIPES) {
        const { inside } = pipeInside(p, x, y, N);
        m0 = min(m0, select(inside, from.element(idx(x.add(p.ox), y.add(p.oy))).add(C.LT_FILL_EPS_M * Math.hypot(p.ox, p.oy)), float(3.4e38)));
      }
      to.element(i).assign(select(onOpenEdge(x, y), z, max(z, m0)));
    });
    this.k.fill = [fill(F[0], F[1]), fill(F[1], F[0])];
    // Each step the fill restarts from above: falling, it converges about one cell per sweep in from
    // the edges; rising from below it would gain only eps per sweep inside a flat lake (a lake raised
    // a few metres by deposition would need tens of thousands of sweeps; stale pits kept whole rivers'
    // sediment and grew needles hundreds of metres tall).
    // From above, but not from scratch: the filled surface can rise no more than the ground did in
    // a step, so the last one plus LT_FILL_RESTART_M is above it (from 3.4e38 every step, 2 sweeps
    // per cell did not settle the generated hills' nested basins).
    this.k.fillInit = perCell((i) => { this.fillA.element(i).assign(min(this.fillA.element(i).add(C.LT_FILL_RESTART_M), 3.4e38)); });

    // 1. Flow directions on the filled surface, and the steepest descent of the ground itself
    // (0 under a lake). Open-edge cells send nothing on (the water leaves).
    this.k.weights = perCell((i, x, y) => {
      const f = this.fillA.element(i).toVar(), z = ground(i).toVar();
      const slopes = PIPES.map((p) => {
        const { inside } = pipeInside(p, x, y, N);
        const dist = dx * Math.hypot(p.ox, p.oy);
        return select(inside, max(f.sub(this.fillA.element(idx(x.add(p.ox), y.add(p.oy)))).div(dist), 0), float(0)).toVar();
      });
      const steep = slopes.reduce((a, s) => max(a, s)).toVar();
      let ground8 = float(0);
      for (const p of PIPES) {
        const { inside } = pipeInside(p, x, y, N);
        ground8 = max(ground8, select(inside, z.sub(ground(idx(x.add(p.ox), y.add(p.oy)))).div(dx * Math.hypot(p.ox, p.oy)), float(0)));
      }
      const flooded = f.greaterThan(z.add(C.LT_FLOODED_M));
      // D8: all to the first steepest; MFD: slope^p.
      const taken = float(0).toVar();
      const raw = slopes.map((s) => {
        const d8 = select(s.greaterThanEqual(steep).and(steep.greaterThan(0)).and(taken.lessThan(0.5)), float(1), float(0)).toVar();
        taken.addAssign(d8);
        return select(u.d8.greaterThan(0.5), d8, select(s.greaterThan(0), pow(s, u.p), float(0))).toVar();
      });
      const sum = raw.reduce((a, r) => a.add(r)).toVar();
      const keep = select(onOpenEdge(x, y).or(sum.lessThanEqual(0)), float(0), float(1).div(max(sum, 1e-30)));
      W.element(i.mul(2)).assign(vec4(raw[0], raw[1], raw[2], raw[3]).mul(keep));
      W.element(i.mul(2).add(1)).assign(vec4(raw[4], raw[5], raw[6], raw[7]).mul(keep));
      SL.element(i).assign(select(flooded, float(0), ground8));
    });

    // Water or sediment arriving from the 8 neighbours, each through its share toward this cell.
    const gather = (F, x, y) => {
      let s = float(0);
      for (const p of PIPES) {
        const back = PIPES[p.opp];
        const j = idx(x.add(p.ox), y.add(p.oy));
        s = s.add(select(pipeInside(p, x, y, N).inside, W.element(slot(j, back))[back.c].mul(F.element(j)), float(0)));
      }
      return s;
    };

    // 2. Discharge, one Jacobi sweep (from -> to).
    const accQ = (from, to) => perCell((i, x, y) => { to.element(i).assign(gather(from, x, y).add(u.runoff.mul(A))); });
    this.k.accQ = [accQ(this.qA, this.qB), accQ(this.qB, this.qA)];

    // 3-4. Sediment, one Jacobi sweep: from the sediment arriving, the provisional new soil depth
    // (Shobe et al. 2017's local solution, as Landlab's calc_sequential_ero_depo), bedrock erosion
    // with it, and the flux leaving.
    const Q = this.qA;
    const accS = (from, to) => perCell((i, x, y) => {
      const q = Q.element(i).toVar(), S = SL.element(i).toVar(), H = T.element(i).toVar();
      const qsIn = gather(from, x, y).toVar();
      const Sn = nExp === 1 ? S : pow(S, nExp);
      const qm = m === 0.5 ? sqrt(q) : pow(q, m);
      const omSed = u.kSed.mul(this.kMult.element(i)).mul(qm).mul(Sn).toVar(), omBr = u.kBr.mul(qm).mul(Sn).toVar();   // plants hold the loose soil (decision 51)
      const flooded = S.lessThanEqual(0);
      const Es = select(flooded, float(0), omSed.mul(float(1).sub(exp(H.div(-Hs)))));
      const Er = select(flooded, float(0), omBr.mul(exp(H.div(-Hs))));
      const qsOut0 = qsIn.add(Es.mul(A)).add(Er.mul((1 - Ff) * A)).div(float(1).add(float(vs * A).div(max(q, 1e-30)))).toVar();
      const depo = qsOut0.mul(vs).div(max(q, 1e-30)).div(1 - phi).toVar();      // m/yr of soil
      const ent = select(flooded, float(0), omSed.div(1 - phi)).toVar();          // m/yr of soil, if fully covered
      const dt = u.dt;
      const linear = H.add(depo.sub(ent).mul(dt));
      // dH/dt = a + b exp(-H/H*), a = depo - ent, b = ent (Shobe et al. 2017, eq. 34, solved there
      // in closed form). With u = exp(H/H*) it is linear, du/dt = (a u + b) / H*, so
      //   a > 0: H = a dt + H* ln((u0 + b/a) - (b/a) exp(-a dt/H*))
      //   a < 0: H = H* ln((u0 + b/a) exp(a dt/H*) - b/a)
      //   a ~ 0: H = H* ln(u0 + (a u0 + b) dt/H*)
      // written so no exponential can overflow float32 (Landlab's form, in doubles, overflows
      // here for steps of centuries).
      const a = depo.sub(ent).toVar(), b = ent, tau = dt.div(Hs);
      const u0 = exp(min(H.div(Hs), 80)).toVar();
      const ba = b.div(select(a.abs().greaterThan(1e-30), a, float(1e-30))).toVar();
      const hSmall = log(max(u0.add(a.mul(u0).add(b).mul(tau)), 1e-30)).mul(Hs);
      const hPos = a.mul(dt).add(log(max(u0.add(ba).sub(ba.mul(exp(a.mul(tau).negate()))), 1e-30)).mul(Hs));
      const hNeg = log(max(u0.add(ba).mul(exp(a.mul(tau))).sub(ba), 1e-30)).mul(Hs);
      const analytic = select(a.mul(tau).abs().lessThan(1e-3), hSmall, select(a.greaterThan(0), hPos, hNeg));
      const useLinear = H.greaterThan(C.LT_THICKNESS_LIMIT_M).or(flooded).or(ent.lessThanEqual(0));
      const Hn = max(select(useLinear, linear, analytic), 0).toVar();
      const eroBed = select(flooded, float(0), omBr.mul(exp(Hn.div(-Hs)))).toVar();
      const qsOut = max(qsIn.sub(Hn.sub(H).mul((1 - phi) * A).div(dt)).add(eroBed.mul((1 - Ff) * A)), 0);
      // A cell with no lower neighbour (a pit) or on an open edge passes nothing on.
      let wsum = W.element(i.mul(2)).x;
      for (const c of ['y', 'z', 'w']) wsum = wsum.add(W.element(i.mul(2))[c]);
      for (const c of ['x', 'y', 'z', 'w']) wsum = wsum.add(W.element(i.mul(2).add(1))[c]);
      to.element(i).assign(select(wsum.greaterThan(0.5), qsOut, float(0)));
      ER.element(i).assign(vec4(eroBed, omSed, omBr, Hn));
    });
    this.k.accS = [accS(this.sA, this.sB), accS(this.sB, this.sA)];

    // 5. Commit: soil from the divergence of the converged flux (sA), bedrock by its erosion,
    // uplift; open-edge cells hold their height and count what reaches them as leaving the map.
    this.k.commit = perCell((i, x, y) => {
      const qsIn = gather(this.sA, x, y).toVar();
      const edge = onOpenEdge(x, y);
      If(edge, () => { LG.element(i).addAssign(qsIn.mul(u.dt)); });
      If(edge.not(), () => {
        const eroBed = ER.element(i).x;
        const dH = qsIn.sub(this.sA.element(i)).add(eroBed.mul((1 - Ff) * A)).mul(u.dt).div((1 - phi) * A);
        const H = T.element(i).toVar();
        const Hraw = H.add(dH).toVar();
        const Hn = max(Hraw, 0);
        // If the flux takes more soil than there is, the rest comes from bedrock (at its solid
        // volume, (1 - porosity) per metre of soil), so the balance still holds.
        const extraBed = min(Hraw, 0).mul(1 - phi);
        Z.element(i).addAssign(Hn.sub(H).sub(eroBed.mul(u.dt)).add(extraBed).add(u.uplift.mul(u.dt)));
        T.element(i).assign(Hn);
      });
    });

    // Soil production before SPACE (see the header; decision 117). Open-edge cells hold their
    // height and soil, as in the commit.
    const P0 = C.SOIL_PRODUCTION_MAX_M_PER_YR, hStar = C.SOIL_PRODUCTION_DEPTH_M, WL = this.weathered;
    this.k.produce = perCell((i, x, y) => {
      If(onOpenEdge(x, y).not(), () => {
        const H = T.element(i).toVar();
        const Hn = H.add(log(exp(H.div(-hStar)).mul(u.dt.mul(P0 / hStar)).add(1)).mul(hStar)).toVar();   // H' as below, written so deep soil (valley fill) does not overflow exp
        WL.element(i).addAssign(Hn.sub(H));   // the ground (terrain.change) is not touched: soil + (H' - H), the bedrock under it - (H' - H)
        T.element(i).assign(Hn);
      });
    });

    // Reset in two kernels (each stays within WebGPU's default of 8 storage buffers).
    this.k.reset = [
      perCell((i) => {
        for (const o of [0, 1]) W.element(i.mul(2).add(o)).assign(vec4(0));
        this.qA.element(i).assign(0); this.qB.element(i).assign(0); this.sA.element(i).assign(0); this.sB.element(i).assign(0);
      }),
      perCell((i) => {
        ER.element(i).assign(vec4(0)); LG.element(i).assign(0); SL.element(i).assign(0); this.weathered.element(i).assign(0);
        this.fillA.element(i).assign(3.4e38); this.fillB.element(i).assign(3.4e38);
      }),
    ];
    // The routing fill from the top (after the ground changed from outside the model).
    this.k.fillTop = perCell((i) => { this.fillA.element(i).assign(3.4e38); this.fillB.element(i).assign(3.4e38); });
    this.k.kNeutral = perCell((i) => { this.kMult.element(i).assign(1); });
    this.k.clearLedger = perCell((i) => { LG.element(i).assign(0); });
  }

  // ---- settings ----------------------------------------------------------------
  setRouting(kind) { this.u.d8.value = kind === 'd8' ? 1 : 0; }            // 'mfd' (default) or 'd8'
  setUplift(mPerYr) { this.u.uplift.value = mPerYr; }
  setErodibility({ kBr, kSed } = {}) { if (kBr !== undefined) this.u.kBr.value = kBr; if (kSed !== undefined) this.u.kSed.value = kSed; }
  setStepYears(dt) { this.u.dt.value = Math.min(C.LT_DT_MAX_YEARS, Math.max(1, dt)); }
  setAnnualRainfall(mm) { this.u.runoff.value = mm * 1e-3; }

  reset() { this.renderer.compute(this.k.reset); this.years = 0; this.cold = true; }
  // The ground was changed from outside the model (a brush stroke, undo, new heights): the next
  // step starts cold, its routing fill from the top. Restarting a little above the last fill
  // (LT_FILL_RESTART_M) would leave it below where the ground rose more than that; it then creeps up
  // by LT_FILL_EPS_M a sweep, river cells there become pits with no way out, and a pit keeps the
  // whole river's sediment: tens of metres in a step, a needle (open item 6, decision 68).
  groundChanged() { this.renderer.compute(this.k.fillTop); this.cold = true; }

  // Sweeps so the discharge and sediment flux reach steady values; a cold start needs about the
  // length of the longest flow path in cells.
  _sweeps(list, n) {
    const b = [];
    for (let s = 0; s < n; s++) b.push(list[s & 1]);
    if (n & 1) b.push(list[1]);   // an even number of sweeps, so the result is back in the A buffer
    return b;
  }

  // Longest stable sub-step (years): knickpoints and sediment fronts travel at K Q^m (n = 1), so
  // K Q^m dt / dx must stay below LT_COURANT; Q is bounded by rain on the whole map.
  stableStepYears() {
    const t = this.terrain, qMax = this.u.runoff.value * t.extent * t.extent;
    const k = Math.max(this.u.kBr.value, this.u.kSed.value);
    return C.LT_COURANT * t.cellSize / (k * qMax ** C.LT_M);
  }

  // Advance by n steps of the step length (years); a step longer than stableStepYears() is done
  // as equal sub-steps.
  step(n = 1) {
    this.u.runoff.value = this.erosion.annualRainfallMm * 1e-3;
    const full = this.u.dt.value, sub = Math.max(1, Math.ceil(full / this.stableStepYears()));
    this.u.dt.value = full / sub;
    this._step(n * sub);
    this.u.dt.value = full;
  }

  // Flow routing only (fill, directions, discharge), the ground unchanged: for the plants' wetness
  // index. Discharge gets a cold start's sweeps, so it is converged whatever came before.
  route() {
    const N = this.terrain.size;
    this.renderer.compute([this.k.fillInit, ...this._sweeps(this.k.fill, this.fillSweeps ?? C.LT_FILL_SWEEPS_PER_CELL * N), this.k.weights, ...this._sweeps(this.k.accQ, C.LT_COLD_SWEEPS_PER_CELL * N)]);
  }

  _step(n) {
    const warm = this.warmSweeps ?? C.LT_WARM_SWEEPS_PER_CELL * this.terrain.size;
    const dt = this.u.dt.value, sweeps = this.cold ? C.LT_COLD_SWEEPS_PER_CELL * this.terrain.size : warm;
    const b = [];
    for (let s = 0; s < n; s++) {
      const fillSweeps = Math.max(this.fillSweeps ?? C.LT_FILL_SWEEPS_PER_CELL * this.terrain.size, this.cold && s === 0 ? C.LT_COLD_FILL_SWEEPS_PER_CELL * this.terrain.size : 0);
      if (this.producing) b.push(this.k.produce);
      b.push(this.k.fillInit, ...this._sweeps(this.k.fill, fillSweeps), this.k.weights, ...this._sweeps(this.k.accQ, s === 0 ? sweeps : warm), ...this._sweeps(this.k.accS, s === 0 ? sweeps : warm), this.k.commit);
    }
    this.renderer.compute(b);
    this.cold = false;
    for (let s = 0; s < n; s++) this.erosion.creep(dt);   // creep over the same years, on soil
    this.years += n * dt;
  }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  readDischarge() { return this._read(this.qA); }
  readSedimentFlux() { return this._read(this.sA); }
  readLedger() { return this._read(this.ledger); }
  readWeathered() { return this._read(this.weathered); }
  // Soil production on or off (on by default; generated hills are aged with it off, as erosion is sped up there).
  setProduction(on) { this.producing = !!on; }

  dispose() { for (const b of [this.fillA, this.fillB, this.weights, this.slope, this.qA, this.qB, this.sA, this.sB, this.ero, this.ledger, this.kMult, this.weathered]) b.value.dispose?.(); }
}
