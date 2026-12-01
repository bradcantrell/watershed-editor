// Beavers (stage 3, docs/STAGE-3-PLAN-BEAVER.md; decision 87). Part 1: where a dam could be built.
//
// On the GPU, one value per cell, from what the model already has:
//   1. the reach slope: the drop of the long-term mode's filled routing surface along the steepest
//      path downstream over BEAVER_REACH_M, and the drainage area (its discharge over the runoff);
//   2. food and building wood: the woody cover (cove, oak-pine and riparian) within
//      BEAVER_STREAMSIDE_M and BEAVER_HARVEST_M (square windows, two separable passes), as BRAT's
//      30 m and 100 m buffers (Macfarlane et al. 2017);
//   3. the low-flow and 2-year flood discharges from the USGS Blue Ridge equations, their stream
//      power rho g Q S, and BRAT's classes for both (can a dam be built, will it last);
//   4. one suitability (gradient x food x building x lasting) and a code that says which rule
//      rules a cell out.
// Read back only for checks and probes (the colony cycle's free-site list comes in part 3).

import { Fn, If, Loop, instancedArray, instanceIndex, uniform, int, float, vec4, max, min, abs, floor, fract, sign, select, log, pow, clamp, sqrt, atomicAdd, atomicLoad, atomicStore } from 'three/tsl';
import * as C from './constants.js';
import { PIPES, pipeInside } from './pipes.js';

// Why a cell can or can't take a dam (site.x = code + suitability x 0.99).
export const SITE = { notStream: 0, site: 1, steep: 2, noFood: 3, floods: 4, lowFlow: 5 };
export const SITE_NAMES = ['not a stream', 'could build', 'too steep', 'no trees near', 'floods too strong', 'too much water to dam'];

export class Beaver {
  constructor(renderer, terrain, water, longTerm, ecology, erosion) {
    this.renderer = renderer; this.terrain = terrain; this.water = water; this.longTerm = longTerm; this.ecology = ecology; this.erosion = erosion;
    const n = terrain.cellCount;
    this.reach = instancedArray(n, 'vec4');     // x: reach slope (m/m), y: drainage area (m^2), z: reach length walked (m), w: first step downstream (index into PIPES, -1 at an outlet)
    this.foodRow = instancedArray(n, 'vec4');   // woody cover summed along the row: x within 30 m, y cells, z within 100 m, w cells
    this.site = instancedArray(n, 'vec4');      // x: code + suitability x 0.99, y: food score (0-1), z: 2-year flood stream power (W/m), w: low-flow stream power (W/m)
    // Part 2: dams. Per cell: x beaver material (m, in the ground's height), y the cell's soil set
    // aside under it (m), z owner (dam slot + 0.5 on the crest's centre line; -1 none), w material
    // washed out of dams here since the start (m).
    this.damCell = instancedArray(n, 'vec4');
    this.damBase = instancedArray(n, 'float');   // m, the ground before the dam (where a dam owns the cell): undo and brushes are reconciled against it
    // Per dam slot: A (site x, site z in m, flow direction x, z), B (crest height above sea level in m,
    // half-length in m, leak multiplier, reach slope), state (s over the breach power, s over the
    // blowout power, the last storm stream power W/m, 0), and the storm's flow over the crest
    // (int, 1e-4 m^3/s).
    this.damA = instancedArray(C.BEAVER_MAX_DAMS, 'vec4'); this.damB = instancedArray(C.BEAVER_MAX_DAMS, 'vec4');
    this.damState = instancedArray(C.BEAVER_MAX_DAMS, 'vec4');
    this.damFlow = instancedArray(C.BEAVER_MAX_DAMS, 'int').toAtomic();
    this.probeOut = instancedArray(3, 'vec4');
    this.u = { op: uniform(0), id: uniform(0), sx: uniform(0), sz: uniform(0), fx: uniform(1), fz: uniform(0), crest: uniform(0), half: uniform(0), share: uniform(0),
      probe: uniform(0), seconds: uniform(0), floods: uniform(0), erosionOn: uniform(0), morph: uniform(C.MORPH_FACTOR_DEFAULT) };
    this.dams = [];            // { id, x, y, height, crest, half, dir, slope, omega2, standing, breached, kind }
    this.floodsBreach = false;
    this.yearAcc = 0; this.years = 0;
    this.seed(1);
    this._build();
    this.resetDams();
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, idx = t._idx;
    const lt = this.longTerm, F = lt.fillA, Q = lt.qA, R = this.reach, FR = this.foodRow, S = this.site;
    const perCell = (body) => Fn(() => { const i = int(instanceIndex); If(i.lessThan(total), () => body(i, i.mod(N), i.div(N))); })().compute(total, [C.WORKGROUP_SIZE]);
    this.k = {};

    // 1. Reach slope and drainage area. Each step goes to the neighbour with the steepest drop of
    // the filled surface (the surface water crosses lakes on, so the walk does not stop in a pit),
    // until BEAVER_REACH_M is walked or nothing is lower (an outlet).
    const steps = Math.max(1, Math.round(C.BEAVER_REACH_M / dx));
    this.k.reach = perCell((i, x, y) => {
      const cx = x.toVar(), cy = y.toVar(), z = F.element(i).toVar(), walked = float(0).toVar(), done = int(0).toVar(), first = float(-1).toVar();
      const z0 = F.element(i);
      Loop(steps, () => {
        If(done.equal(0), () => {
          const bestS = float(0).toVar(), bx = cx.toVar(), by = cy.toVar(), bz = z.toVar(), bd = float(0).toVar(), bp = float(-1).toVar();
          PIPES.forEach((p, pi) => {
            const d = dx * Math.hypot(p.ox, p.oy);
            const { inside } = pipeInside(p, cx, cy, N);
            If(inside, () => {
              const zn = F.element(idx(cx.add(p.ox), cy.add(p.oy)));
              const s = z.sub(zn).div(d);
              If(s.greaterThan(bestS), () => { bestS.assign(s); bx.assign(cx.add(p.ox)); by.assign(cy.add(p.oy)); bz.assign(zn); bd.assign(d); bp.assign(pi); });
            });
          });
          If(bestS.lessThanEqual(0), () => { done.assign(1); }).Else(() => {
            If(walked.equal(0), () => { first.assign(bp); });
            cx.assign(bx); cy.assign(by); z.assign(bz); walked.addAssign(bd);
          });
        });
      });
      const slope = select(walked.greaterThan(0), z0.sub(z).div(max(walked, 1e-6)), lt.slope.element(i));
      R.element(i).assign(vec4(slope, Q.element(i).div(max(lt.u.runoff, 1e-9)), walked, first));
    });

    // 2. Woody cover within 30 m and 100 m: sums along the row, then down the column.
    const cover = this.ecology.cover[0];
    const r30 = Math.round(C.BEAVER_STREAMSIDE_M / dx), r100 = Math.max(r30, Math.round(C.BEAVER_HARVEST_M / dx));
    const woody = (k) => { const c = cover.element(k); return c.x.add(c.y).add(c.w); };
    this.k.foodRow = perCell((i, x, y) => {
      const acc = vec4(0).toVar();
      for (let o = -r100; o <= r100; o++) {
        const xx = x.add(o), inside = xx.greaterThanEqual(0).and(xx.lessThan(N));
        const v = select(inside, woody(idx(clamp(xx, 0, N - 1), y)), float(0)), one = select(inside, float(1), float(0));
        acc.addAssign(Math.abs(o) <= r30 ? vec4(v, one, v, one) : vec4(0, 0, v, one));
      }
      FR.element(i).assign(acc);
    });
    this.k.food = perCell((i, x, y) => {
      const acc = vec4(0).toVar();
      for (let o = -r100; o <= r100; o++) {
        const yy = y.add(o), inside = yy.greaterThanEqual(0).and(yy.lessThan(N));
        const row = FR.element(idx(x, clamp(yy, 0, N - 1)));
        const v = select(inside, row, vec4(0));
        acc.addAssign(Math.abs(o) <= r30 ? v : vec4(0, 0, v.z, v.w));
      }
      const w30 = acc.x.div(max(acc.y, 1)), w100 = acc.z.div(max(acc.w, 1));
      const food = w30.add(w100.mul(C.BEAVER_HARVEST_WEIGHT)).div(1 + C.BEAVER_HARVEST_WEIGHT);
      S.element(i).assign(vec4(0, food, 0, 0));
    });

    // 3-4. Stream power, BRAT's classes, one suitability and the reason a cell is ruled out.
    const log10 = (v) => log(v).div(Math.LN10);
    const usgs = (eq, daMi2) => pow(10, log10(daMi2).mul(eq[1]).add(eq[0])).mul(C.M3S_PER_CFS);
    // Piecewise linear through (xs[k], ys[k]), flat outside.
    const pl = (v, xs, ys) => {
      let out = float(ys[ys.length - 1]);
      for (let k = xs.length - 2; k >= 0; k--) {
        const f = clamp(v.sub(xs[k]).div(xs[k + 1] - xs[k]), 0, 1);
        out = select(v.lessThan(xs[k + 1]), float(ys[k]).add(f.mul(ys[k + 1] - ys[k])), out);
      }
      return select(v.lessThan(xs[0]), float(ys[0]), out);
    };
    const rhoG = C.WATER_DENSITY_KG_PER_M3 * C.GRAVITY_M_PER_S2;
    const g0 = C.BEAVER_GRADIENT_OPTIMAL, g1 = C.BEAVER_GRADIENT_SPARSE, g2 = C.BEAVER_GRADIENT_MAX, gs = C.BEAVER_SUIT_AT_SPARSE;
    this.k.site = perCell((i) => {
      const r = R.element(i), s = max(r.x, 0), area = r.y, food = S.element(i).y;
      const stream = area.greaterThanEqual(C.BEAVER_MIN_AREA_M2);
      const daMi2 = max(area, 1).div(C.M2_PER_MI2);
      const q2 = usgs(C.BEAVER_Q2_EQ, daMi2), qLow = usgs(C.BEAVER_LOWFLOW_EQ, daMi2);
      const w2 = q2.mul(s).mul(rhoG), wLow = qLow.mul(s).mul(rhoG);
      // Gradient (decision 87): 1 to g0, down to gs at g1; half of that across BRAT's sparse band, 0 above g2.
      const grad = select(s.lessThanEqual(g1), pl(s, [g0, g1], [1, gs]), select(s.lessThanEqual(g2), float(gs / 2).mul(float(1).sub(s.sub(g1).div(g2 - g1))), float(0)));
      const foodSuit = clamp(food.sub(C.BEAVER_FOOD_RANGE[0]).div(C.BEAVER_FOOD_RANGE[1] - C.BEAVER_FOOD_RANGE[0]), 0, 1);
      const build = pl(wLow, C.BEAVER_BASE_POWER_W, [1, 0.5, 0]);
      const last = pl(w2, C.BEAVER_Q2_POWER_W, [1, 0.5, 0]);
      const suit = grad.mul(foodSuit).mul(build).mul(last);
      const code = select(stream, select(grad.lessThanEqual(0), float(SITE.steep), select(last.lessThanEqual(0), float(SITE.floods),
        select(build.lessThanEqual(0), float(SITE.lowFlow), select(foodSuit.lessThanEqual(0), float(SITE.noFood), float(SITE.site))))), float(SITE.notStream));
      S.element(i).assign(vec4(code.add(select(code.equal(SITE.site), suit, float(0)).mul(0.99)), food, w2, wLow));
    });

    // Part 2: dams.
    const t2 = this.terrain, H = t2.height, Zc = t2.change, T = t2.soil, DC = this.damCell, u = this.u, ground = t2._ground;
    const SED = this.erosion?.sed;
    // A probe of one cell for the CPU: site, reach, and (ground, soil, dam material, owner).
    this.k.probe = Fn(() => {
      const i = int(u.probe);
      this.probeOut.element(0).assign(S.element(i)); this.probeOut.element(1).assign(R.element(i));
      this.probeOut.element(2).assign(vec4(ground(i), T.element(i), DC.element(i).x, DC.element(i).z));
    })().compute(1);
    // Build (op 1, also repair), remove (op 2, a blowout) or notch (op 3, a breach) dam u.id. The
    // dam is a line across the flow through the site (u.sx, u.sz), its crest level at u.crest; it
    // takes the cells within BEAVER_DAM_HALF_THICK_CELLS of the line and u.half of the site along
    // it, where the ground is below the crest all the way from the site (so it ends at the valley
    // sides and never jumps a ridge). Its material goes into the ground's height (like a brush),
    // the cell's soil is set aside under it (so the dam erodes only as rock), and what is taken away
    // goes into the water as suspended sediment (erosion on) or off the map (erosion off).
    const halfThick = C.BEAVER_DAM_HALF_THICK_CELLS * dx, march = Math.ceil(C.BEAVER_MAX_LENGTH_M / dx);
    this.k.dam = perCell((i, x, y) => {
      const px = float(x).add(0.5).mul(dx), pz = float(y).add(0.5).mul(dx);
      const rx = px.sub(u.sx), rz = pz.sub(u.sz);
      const along = rx.mul(u.fz.negate()).add(rz.mul(u.fx)), perp = abs(rx.mul(u.fx).add(rz.mul(u.fz)));
      const d = DC.element(i).toVar();
      const owner = floor(d.z), mine = d.z.greaterThanEqual(0).and(owner.equal(u.id));
      If(u.op.equal(1), () => {
        If(abs(along).lessThanEqual(u.half).and(perp.lessThanEqual(halfThick)).and(d.z.lessThan(0).or(mine)), () => {
          // Ground below the crest all the way back to the site along the line.
          const open = int(1).toVar();
          Loop(march, ({ i: k }) => {
            const tk = float(k).mul(dx * 0.5);
            If(tk.lessThan(abs(along)), () => {
              const ax = u.sx.add(u.fz.negate().mul(sign(along)).mul(tk)), az = u.sz.add(u.fx.mul(sign(along)).mul(tk));
              const cx = clamp(int(floor(ax.div(dx))), 0, N - 1), cz = clamp(int(floor(az.div(dx))), 0, N - 1);
              const j = idx(cx, cz), dj = DC.element(j);
              const gj = ground(j).sub(select(dj.z.greaterThanEqual(0).and(floor(dj.z).equal(u.id)), dj.x, float(0)));
              If(gj.greaterThanEqual(u.crest), () => { open.assign(0); });
            });
          });
          const g = ground(i);
          If(open.equal(1).and(g.lessThan(u.crest)), () => {
            const dh = u.crest.sub(g);
            If(d.x.lessThanEqual(0), () => { d.y.assign(T.element(i)); T.element(i).assign(0); this.damBase.element(i).assign(g); });
            H.element(i).addAssign(dh);
            const centre = select(perp.lessThanEqual(dx * 0.5), float(0.5), float(0));
            DC.element(i).assign(vec4(d.x.add(dh), d.y, float(u.id).add(centre), d.w));
          });
        });
      });
      const take = (m) => {
        H.element(i).subAssign(m);
        if (SED) If(u.erosionOn.greaterThan(0.5), () => { SED.element(i).addAssign(m.div(u.morph)); });
      };
      If(u.op.equal(2).and(mine), () => {
        take(d.x);
        T.element(i).addAssign(d.y);
        DC.element(i).assign(vec4(0, 0, -1, d.w.add(d.x)));
      });
      If(u.op.equal(3).and(mine).and(abs(along).lessThanEqual(u.half)), () => {
        const cut = d.x.mul(u.share);
        take(cut);
        DC.element(i).assign(vec4(d.x.sub(cut), d.y, d.z, d.w.add(cut)));
      });
    });
    this.k.damClear = perCell((i) => { DC.element(i).assign(vec4(0, 0, -1, 0)); });
    // After an undo or a brush stroke: each dam cell's material is what the ground stands above the
    // ground before the dam. Where none is left (the undo went back to before the dam, or a brush
    // took it away) the cell is no longer the dam's, and its soil is the ground's own again.
    this.k.damReconcile = perCell((i) => {
      const d = DC.element(i);
      If(d.z.greaterThanEqual(0), () => {
        const m = max(ground(i).sub(this.damBase.element(i)), 0);
        If(m.lessThan(1e-4), () => { DC.element(i).assign(vec4(0, 0, -1, d.w)); }).Else(() => { DC.element(i).assign(vec4(m, d.y, d.z, d.w)); });
      });
    });
    this.k.damSlotsClear = Fn(() => { const k = int(instanceIndex); this.damA.element(k).assign(vec4(0)); this.damB.element(k).assign(vec4(0)); this.damState.element(k).assign(vec4(0)); atomicStore(this.damFlow.element(k), int(0)); })().compute(C.BEAVER_MAX_DAMS, [64]);

    // A storm's flow over each dam's crest ("floods breach dams" on): each centre-line cell adds its
    // depth x speed x its share of the crest's width.
    const D = this.water.depth, V = this.water.velocity, A2 = this.damA, B2 = this.damB, ST = this.damState, FL = this.damFlow;
    this.k.damFlowAcc = perCell((i) => {
      const d = DC.element(i);
      If(d.z.greaterThanEqual(0).and(fract(d.z).greaterThan(0.25)), () => {
        const k = int(floor(d.z)), a = A2.element(k);
        const w = float(dx).div(max(max(abs(a.z), abs(a.w)), 0.5));   // the crest runs across the flow, so its cells are this far apart along it
        const v = V.element(i), q = sqrt(v.x.mul(v.x).add(v.y.mul(v.y))).mul(D.element(i)).mul(w);
        atomicAdd(FL.element(k), int(q.mul(1e4)));
      });
    });
    // Each dam after a batch of water: leakage from two cells upstream of the site to two cells
    // downstream, in proportion to the drop of the water surface (no more than a quarter of the drop
    // in one batch, or the water upstream); and the time over the breach and blowout powers.
    const rhoG2 = C.WATER_DENSITY_KG_PER_M3 * C.GRAVITY_M_PER_S2, area = dx * dx;
    this.k.damStep = Fn(() => {
      const k = int(instanceIndex), a = A2.element(k), b = B2.element(k);
      If(b.y.greaterThan(0), () => {
        const sx = int(floor(a.x.div(dx))), sz = int(floor(a.y.div(dx)));
        const ox = int(select(abs(a.z).greaterThan(0.3), sign(a.z), float(0)).mul(2)), oz = int(select(abs(a.w).greaterThan(0.3), sign(a.w), float(0)).mul(2));
        const ux = clamp(sx.sub(ox), 0, N - 1), uz = clamp(sz.sub(oz), 0, N - 1), dx2 = clamp(sx.add(ox), 0, N - 1), dz2 = clamp(sz.add(oz), 0, N - 1);
        const iu = idx(ux, uz), id2 = idx(dx2, dz2);
        const du = D.element(iu), dd = D.element(id2);
        const drop = ground(iu).add(du).sub(ground(id2).add(dd));
        const v = min(min(float(C.BEAVER_LEAK_M2_PER_S).mul(b.z).mul(max(drop, 0)).mul(u.seconds), max(drop, 0).mul(0.25 * area)), du.mul(area));
        D.element(iu).assign(du.sub(v.div(area))); D.element(id2).assign(dd.add(v.div(area)));
        const q = float(atomicLoad(FL.element(k))).mul(1e-4);
        atomicStore(FL.element(k), int(0));
        const omega = q.mul(b.w).mul(rhoG2), st = ST.element(k);
        const on = u.floods.greaterThan(0.5);
        ST.element(k).assign(vec4(select(on.and(omega.greaterThan(C.BEAVER_Q2_POWER_W[0])), st.x.add(u.seconds), float(0)),
          select(on.and(omega.greaterThan(C.BEAVER_Q2_POWER_W[2])), st.y.add(u.seconds), float(0)), omega, 0));
      });
    })().compute(C.BEAVER_MAX_DAMS, [64]);

    // The overlay: the code and suitability into the plant overlay's z (heat is not drawn meanwhile).
    const OD = this.ecology.overlayData;
    this.k.overlay = perCell((i) => { const o = OD.element(i); OD.element(i).assign(vec4(o.x, o.y, S.element(i).x, o.w)); });
  }

  // ---- Dams (part 2) ----
  // A seeded random stream (mulberry32) for the yearly rules, so the same seed tells the same story.
  seed(n) { this.rngState = n >>> 0; }
  random() { let a = (this.rngState = (this.rngState + 0x6D2B79F5) >>> 0); a = Math.imul(a ^ (a >>> 15), a | 1); a ^= a + Math.imul(a ^ (a >>> 7), a | 61); return ((a ^ (a >>> 14)) >>> 0) / 4294967296; }
  // One cell's siting and ground, read back (a probe: a site chosen, a dam built).
  async probeCell(i) {
    this.u.probe.value = i; this.renderer.compute(this.k.probe);
    const o = await this._read(this.probeOut);
    return { code: Math.floor(o[0]), suit: (o[0] - Math.floor(o[0])) / 0.99, food: o[1], omega2: o[2], omegaLow: o[3], slope: o[4], area: o[5], dir: o[7], ground: o[8], soil: o[9], material: o[10], owner: o[11] };
  }
  _uniformsFor(d, op) {
    const dx = this.terrain.cellSize, u = this.u;
    u.op.value = op; u.id.value = d.id; u.sx.value = (d.x + 0.5) * dx; u.sz.value = (d.y + 0.5) * dx;
    u.fx.value = d.fx; u.fz.value = d.fz; u.crest.value = d.crest; u.half.value = d.half;
    u.erosionOn.value = this.erosion?.enabled ? 1 : 0; u.morph.value = this.erosion?.morphFactor ?? 1;
  }
  _writeSlots() {
    const A = this.damA.value, B = this.damB.value, dx = this.terrain.cellSize;
    A.array.fill(0); B.array.fill(0);
    for (const d of this.dams) {
      if (!d.standing) continue;
      A.array.set([(d.x + 0.5) * dx, (d.y + 0.5) * dx, d.fx, d.fz], 4 * d.id);
      B.array.set([d.crest, d.half, d.leak, d.slope], 4 * d.id);
    }
    A.needsUpdate = true; B.needsUpdate = true;
  }
  // Build a dam across the stream at cell (x, y). kind 'primary' or 'secondary' sets the default
  // height (Hafen et al. 2020's means). Returns { dam } or { dam: null, why } when the site can't take one.
  async buildDam({ x, y, height, kind = 'primary', leak = 1 } = {}) {
    const N = this.terrain.size;
    if (!(x >= 0 && x < N && y >= 0 && y < N)) throw new Error(`Beaver.buildDam: cell (${x}, ${y}) is off the map`);
    const id = [...Array(C.BEAVER_MAX_DAMS).keys()].find((k) => !this.dams.some((d) => d.id === k && d.standing));
    if (id === undefined) return { dam: null, why: 'too many dams' };
    const p = await this.probeCell(y * N + x);
    if (p.code !== SITE.site) return { dam: null, why: SITE_NAMES[p.code], probe: p };
    const pipe = PIPES[p.dir] ?? PIPES[1], len = Math.hypot(pipe.ox, pipe.oy);
    const h = height ?? (kind === 'secondary' ? C.BEAVER_SECONDARY_HEIGHT_M[0] : C.BEAVER_PRIMARY_HEIGHT_M[0]);
    const d = { id, x, y, kind, height: h, crest: p.ground + h, half: C.BEAVER_MAX_LENGTH_M / 2, fx: pipe.ox / len, fz: pipe.oy / len, slope: p.slope, omega2: p.omega2, leak, standing: true, breached: false };
    this.dams = this.dams.filter((o) => o.id !== id);
    this.dams.push(d);
    this._uniformsFor(d, 1); this.renderer.compute(this.k.dam);
    this._writeSlots();
    return { dam: d, probe: p };
  }
  // Bring a breached dam back to its crest (a colony's repairs).
  repairDam(d) { if (!d.standing) return; this._uniformsFor(d, 1); this.renderer.compute(this.k.dam); d.breached = false; }
  // A breach: a notch BEAVER_NOTCH_M either side of the site, BEAVER_BREACH_SHARE of the height.
  breachDam(d) { if (!d.standing) return; this._uniformsFor(d, 3); this.u.half.value = C.BEAVER_NOTCH_M; this.u.share.value = C.BEAVER_BREACH_SHARE; this.renderer.compute(this.k.dam); d.breached = true; }
  // A blowout: the whole dam goes.
  removeDam(d) { if (!d.standing) return; this._uniformsFor(d, 2); this.renderer.compute(this.k.dam); d.standing = false; this._writeSlots(); }
  // The ground was changed from outside (an undo, a brush or line stroke): the dams' records follow it.
  afterGroundEdit() { if (this.dams.some((d) => d.standing)) this.renderer.compute(this.k.damReconcile); }
  // Everything gone (a new landscape or a reset).
  resetDams() { this.renderer.compute([this.k.damClear, this.k.damSlotsClear]); this.dams = []; this.yearAcc = 0; this.years = 0; }
  setFloodsBreach(on) { this.floodsBreach = !!on; this.u.floods.value = on ? 1 : 0; }
  // Yearly chances of a breach and a blowout from the 2-year flood's stream power (BRAT's classes).
  static odds(omega2) {
    const pl = (v, [xs, ys]) => { if (v <= xs[0]) return ys[0]; for (let k = 0; k < xs.length - 1; k++) if (v < xs[k + 1]) return ys[k] + (v - xs[k]) / (xs[k + 1] - xs[k]) * (ys[k + 1] - ys[k]); return ys[ys.length - 1]; };
    return { breach: pl(omega2, C.BEAVER_BREACH_ODDS), blowout: pl(omega2, C.BEAVER_BLOWOUT_ODDS) };
  }
  // After a batch of water steps (seconds of water time): leakage, and with "floods breach dams"
  // the storm's flow over the crests.
  afterWater(seconds) {
    if (!this.dams.some((d) => d.standing)) return;
    this.u.seconds.value = seconds;
    this.renderer.compute(this.floodsBreach ? [this.k.damFlowAcc, this.k.damStep] : [this.k.damStep]);
  }
  // Years of the ground clock: each whole year, each standing dam may breach or blow out by the
  // yearly 2-year-flood rule, drawn in the order the dams were built. Returns the events.
  advance(years) {
    const events = [];
    this.yearAcc += years;
    while (this.yearAcc >= 1) {
      this.yearAcc -= 1; this.years += 1;
      for (const d of this.dams) {
        if (!d.standing) continue;
        const o = Beaver.odds(d.omega2), r = this.random();
        if (r < o.blowout) { this.removeDam(d); events.push({ year: this.years, id: d.id, what: 'blowout' }); }
        else if (!d.breached && r < o.blowout + o.breach) { this.breachDam(d); events.push({ year: this.years, id: d.id, what: 'breach' }); }
      }
    }
    return events;
  }
  // "Floods breach dams": a small readback of the dams' timers, made only after water has run (so
  // never while the page rests). A dam whose storm power stayed over the blowout level for
  // BEAVER_FLOOD_HOLD_S blows out; over the breach level that long, it breaches.
  async floodEvents() {
    if (!this.floodsBreach || !this.dams.some((d) => d.standing)) return [];
    const st = await this._read(this.damState), events = [];
    for (const d of this.dams) {
      if (!d.standing) continue;
      const tb = st[4 * d.id], tx = st[4 * d.id + 1];
      if (tx >= C.BEAVER_FLOOD_HOLD_S) { this.removeDam(d); events.push({ id: d.id, what: 'blowout', omega: st[4 * d.id + 2] }); }
      else if (tb >= C.BEAVER_FLOOD_HOLD_S && !d.breached) { this.breachDam(d); events.push({ id: d.id, what: 'breach', omega: st[4 * d.id + 2] }); }
    }
    return events;
  }
  // For checks: per cell, the dam buffer (material, soil set aside, owner, washed out); per dam slot, the state.
  readDamCells() { return this._read(this.damCell); }
  readDamState() { return this._read(this.damState); }

  // Recompute the siting map from the current routing (the plants' wetness index refresh) and cover.
  refresh() { this.renderer.compute([this.k.reach, this.k.foodRow, this.k.food, this.k.site]); }
  // Each frame while the beaver overlay is shown, after the plant overlay's own update.
  updateOverlay() { this.renderer.compute(this.k.overlay); }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  // For checks and probes: per cell, site (code + suit x 0.99, food, Q2 power, low-flow power) and reach (slope, area, walked).
  async readSiting() { const [site, reach] = await Promise.all([this._read(this.site), this._read(this.reach)]); return { site, reach }; }

  dispose() { for (const b of [this.reach, this.foodRow, this.site, this.damCell, this.damBase, this.damA, this.damB, this.damState, this.damFlow, this.probeOut]) b.value.dispose?.(); }
}
