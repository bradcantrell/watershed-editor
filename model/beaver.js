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
// Read back only for checks, probes, saving, and (part 3) the colony cycle's list of free sites,
// at most once every BEAVER_SITE_REFRESH_YR ground years, plus one cell's probe when a dam is built.

import { Fn, If, Loop, instancedArray, instanceIndex, uniform, int, uint, float, vec2, vec4, max, min, abs, floor, fract, sign, select, log, pow, clamp, sqrt, atomicAdd, atomicLoad, atomicStore } from 'three/tsl';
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
    // Part 3: the sites as a list for the colony cycle (A: cell, suitability, first step downstream,
    // 2-year flood power; B: reach slope, drainage area, food), its count, and the active colonies'
    // sites for the food kernel (x, z in m, 1 if active).
    this.siteCount = instancedArray(1, 'uint').toAtomic();
    this.siteListA = instancedArray(C.BEAVER_MAX_SITES, 'vec4'); this.siteListB = instancedArray(C.BEAVER_MAX_SITES, 'vec4');
    this.colonySites = instancedArray(C.BEAVER_MAX_COLONIES, 'vec4');
    this.countOut = instancedArray(1, 'vec4');
    // Part 4: per cell, x years under a beaver pond, y years since its pond drained (0 if never one);
    // and their counts for the readout (pond cells, meadow cells).
    this.pondAge = instancedArray(n, 'vec2');
    this.ageCount = instancedArray(2, 'uint').toAtomic();
    ecology.setPonds(this.pondAge);   // under a beaver pond the plants read the moment's water, and drown on their own clock (open item 73)
    this.u = { op: uniform(0), id: uniform(0), sx: uniform(0), sz: uniform(0), fx: uniform(1), fz: uniform(0), crest: uniform(0), half: uniform(0), share: uniform(0),
      probe: uniform(0), seconds: uniform(0), floods: uniform(0), erosionOn: uniform(0), morph: uniform(C.MORPH_FACTOR_DEFAULT), cutYears: uniform(0), overlayMode: uniform(0), dilate: uniform(0) };
    this.dams = [];            // { id, x, y, height, crest, half, dir, slope, omega2, standing, breached, kind, colony, abandoned }
    this.colonies = [];        // { id, x, y, i, age, active, target, dams: [dam ids], arrived, left }
    this.stats = { pondCells: 0, meadowCells: 0 };
    this.sites = null; this.sitesYear = -Infinity; this.nextColony = 0; this.cycleEvents = [];
    this.floodsBreach = false;
    this.yearAcc = 0; this.years = 0;
    this.seed(1);
    this._build();
    this.resetDams();
    this.renderer.compute(this.k.damTouch);   // the dam buffers exist on the GPU from the start (a scene saved with no dams reads them)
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
    // Uses the dam buffers once, so values set from the CPU (a scene opened) are on the GPU before anything reads them back.
    this.k.damTouch = Fn(() => { DC.element(0).assign(DC.element(0)); this.damBase.element(0).assign(this.damBase.element(0)); this.pondAge.element(0).assign(this.pondAge.element(0)); })().compute(1);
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

    // Part 3: the free-site list (every cell that could take a dam, up to BEAVER_MAX_SITES).
    const SC = this.siteCount, LA = this.siteListA, LB = this.siteListB;
    this.k.siteReset = Fn(() => { atomicStore(SC.element(0), uint(0)); })().compute(1);
    this.k.siteCollect = perCell((i) => {
      const s = S.element(i);
      If(floor(s.x).equal(SITE.site), () => {
        const k = atomicAdd(SC.element(0), uint(1));
        If(k.lessThan(uint(C.BEAVER_MAX_SITES)), () => {
          const r = R.element(i);
          LA.element(k).assign(vec4(float(i), fract(s.x).div(0.99), r.w, s.z)); LB.element(k).assign(vec4(r.x, r.y, s.y, 0));
        });
      });
    });
    this.k.siteCountRead = Fn(() => { this.countOut.element(0).assign(vec4(float(atomicLoad(SC.element(0))), 0, 0, 0)); })().compute(1);
    // Food: active colonies cut the woody cover (cove, oak-pine, riparian) within BEAVER_HARVEST_M
    // of their sites by BEAVER_FOOD_CUT_PER_YR a year; meadow is left as it is.
    const CS = this.colonySites, cover0 = this.ecology.cover[0], harvest2 = C.BEAVER_HARVEST_M ** 2;
    this.k.foodCut = perCell((i, x, y) => {
      const px = float(x).add(0.5).mul(dx), pz = float(y).add(0.5).mul(dx);
      const near = int(0).toVar();
      Loop(C.BEAVER_MAX_COLONIES, ({ i: k }) => {
        const c = CS.element(k);
        If(c.z.greaterThan(0.5).and(px.sub(c.x).mul(px.sub(c.x)).add(pz.sub(c.y).mul(pz.sub(c.y))).lessThanEqual(harvest2)), () => { near.assign(1); });
      });
      If(near.equal(1), () => {
        const keep = max(float(1).sub(u.cutYears.mul(C.BEAVER_FOOD_CUT_PER_YR)), 0), c = cover0.element(i);
        cover0.element(i).assign(vec4(c.x.mul(keep), c.y.mul(keep), c.z, c.w.mul(keep)));
      });
    });

    // The overlay: the code and suitability into the plant overlay's z (heat is not drawn meanwhile).
    const OD = this.ecology.overlayData;
    // On the map the streams are one cell wide, under a pixel; a cell off the streams takes the most
    // telling value within u.dilate cells (a site before a reason, the better site first), so the
    // streams draw about 3 px wide (the view's SITE_LINE_PX) (Claude (hub)'s part 1 review). u.overlayMode 1
    // writes the ponds' and meadows' ages instead: 0 neither, -(1 + pond years / 100) for a pond, 1 + meadow
    // years / 200 for a meadow (opposite signs, so the view's interpolation between cells never passes
    // through the other kind).
    const PA = this.pondAge;
    const rank = (v) => { const c = floor(v); return select(c.equal(SITE.site), float(10).add(fract(v)), c); };
    this.k.overlay = perCell((i, x, y) => {
      const o = OD.element(i);
      If(u.overlayMode.equal(0), () => {
        const best = S.element(i).x.toVar(), bestRank = rank(best).toVar();
        If(floor(best).equal(SITE.notStream).and(u.dilate.greaterThan(0)), () => {
          for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) {
            if (!ox && !oy) continue;
            const xx = x.add(ox), yy = y.add(oy);
            If(float(Math.max(Math.abs(ox), Math.abs(oy))).lessThanEqual(u.dilate).and(xx.greaterThanEqual(0)).and(xx.lessThan(N)).and(yy.greaterThanEqual(0)).and(yy.lessThan(N)), () => {
              const v = S.element(idx(xx, yy)).x, r = rank(v);
              If(r.greaterThan(bestRank), () => { best.assign(v); bestRank.assign(r); });
            });
          }
        });
        OD.element(i).assign(vec4(o.x, o.y, best, o.w));
      }).Else(() => {
        const a = PA.element(i);
        const v = select(a.y.greaterThan(0), float(1).add(min(a.y, 199).div(200)), select(a.x.greaterThan(0), float(-1).sub(min(a.x, 99).div(100)), float(0)));
        OD.element(i).assign(vec4(o.x, o.y, v, o.w));
      });
    });
    // Once a ground year: is each cell under a beaver pond now (water over BEAVER_POND_DEPTH_M,
    // below a standing dam's crest, within BEAVER_POND_REACH_M upstream of it and its half-length
    // across)? Pond years count up; once it is not, years since it drained count up.
    const AC = this.ageCount;
    this.k.ageReset = Fn(() => { atomicStore(AC.element(0), uint(0)); atomicStore(AC.element(1), uint(0)); })().compute(1);
    this.k.ages = perCell((i, x, y) => {
      const px = float(x).add(0.5).mul(dx), pz = float(y).add(0.5).mul(dx), g = ground(i), dep = this.water.depth.element(i);
      const inPond = int(0).toVar();
      If(dep.greaterThan(C.BEAVER_POND_DEPTH_M), () => {
        Loop(C.BEAVER_MAX_DAMS, ({ i: k }) => {
          const a = this.damA.element(k), b = this.damB.element(k);
          const rx = px.sub(a.x), rz = pz.sub(a.y);
          const up = rx.mul(a.z).add(rz.mul(a.w)).negate(), across = abs(rx.mul(a.w.negate()).add(rz.mul(a.z)));
          If(b.y.greaterThan(0).and(up.greaterThanEqual(-dx)).and(up.lessThanEqual(C.BEAVER_POND_REACH_M)).and(across.lessThanEqual(b.y)).and(g.lessThan(b.x)), () => { inPond.assign(1); });
        });
      });
      const a = PA.element(i);
      If(inPond.equal(1), () => { PA.element(i).assign(vec2(a.x.add(1), 0)); atomicAdd(AC.element(0), uint(1)); })
        .ElseIf(a.x.greaterThan(0), () => { PA.element(i).assign(vec2(a.x, a.y.add(1))); atomicAdd(AC.element(1), uint(1)); });
    });
    this.k.ageCountRead = Fn(() => { this.countOut.element(0).assign(vec4(float(atomicLoad(AC.element(0))), float(atomicLoad(AC.element(1))), 0, 0)); })().compute(1);
    this.k.agesClear = perCell((i) => { PA.element(i).assign(vec2(0, 0)); });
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
    this._uniformsFor(d, 1); this.renderer.compute(this.k.dam); this.channel?.damsChanged();
    this._writeSlots();
    return { dam: d, probe: p };
  }
  // Bring a breached dam back to its crest (a colony's repairs).
  repairDam(d) { if (!d.standing) return; this._uniformsFor(d, 1); this.renderer.compute(this.k.dam); this.channel?.damsChanged(); d.breached = false; d.heightLeft = undefined; }
  // A breach: a notch BEAVER_NOTCH_M either side of the site, BEAVER_BREACH_SHARE of the height.
  breachDam(d) { if (!d.standing) return; this._uniformsFor(d, 3); this.u.half.value = C.BEAVER_NOTCH_M; this.u.share.value = C.BEAVER_BREACH_SHARE; this.renderer.compute(this.k.dam); this.channel?.damsChanged(); d.breached = true; }
  // A blowout: the whole dam goes.
  removeDam(d) { if (!d.standing) return; this._uniformsFor(d, 2); this.renderer.compute(this.k.dam); d.standing = false; this._writeSlots(); }
  // The ground was changed from outside (an undo, a brush or line stroke): the dams' records follow it.
  afterGroundEdit() { if (this.dams.some((d) => d.standing)) { this.renderer.compute(this.k.damReconcile); this.channel?.damsChanged(); } }
  // Everything gone (a new landscape or a reset).
  resetDams() { this.renderer.compute([this.k.damClear, this.k.damSlotsClear, this.k.agesClear]); this.stats = { pondCells: 0, meadowCells: 0 }; this.dams = []; this.colonies = []; this.sites = null; this.sitesYear = -Infinity; this.nextColony = 0; this.cycleEvents = []; this.yearAcc = 0; this.years = 0; }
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
  // Years of the ground clock, a whole year at a time: each standing dam may breach or blow out by
  // the yearly 2-year-flood rule; then the colonies' year (part 3). Draws are made in a fixed order
  // (dams in the order built, colonies in the order they came), so the same seed tells the same story.
  // Returns the year's events.
  async advance(years) {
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
      if (this.colonies.length || this.dams.some((d) => d.standing && d.abandoned !== null && d.abandoned !== undefined)) events.push(...await this._colonyYear());
      if (this.dams.length) await this._yearAges();
    }
    this.cycleEvents.push(...events);
    return events;
  }

  // ---- Colonies (part 3) ----
  // The shared draws, so the statistics checked are those the cycle uses.
  // Does a colony that has now stood `age` whole years leave, given a draw r in [0, 1)?
  static leaves(age, r) { return age >= C.BEAVER_MAX_STAY_YR || r < C.BEAVER_LEAVE_PER_YR; }
  // A normal draw (Box-Muller) from two uniform draws.
  static normal(r1, r2) { return Math.sqrt(-2 * Math.log(Math.max(r1, 1e-12))) * Math.cos(2 * Math.PI * r2); }
  // Dams in a colony's complex, primary included: lognormal (Hafen et al. 2020), rounded, 1 to 21.
  static complexSize(r1, r2) {
    const [m, sd] = C.BEAVER_COMPLEX, s2 = Math.log(1 + (sd / m) ** 2), mu = Math.log(m) - s2 / 2;
    return Math.min(C.BEAVER_COMPLEX_MAX, Math.max(1, Math.round(Math.exp(mu + Math.sqrt(s2) * Beaver.normal(r1, r2)))));
  }
  // A dam's height from its kind's mean and SD, kept in the usual range.
  static height(kind, r1, r2) {
    const [m, sd] = kind === 'secondary' ? C.BEAVER_SECONDARY_HEIGHT_M : C.BEAVER_PRIMARY_HEIGHT_M;
    return Math.min(C.BEAVER_HEIGHT_RANGE_M[1], Math.max(C.BEAVER_HEIGHT_RANGE_M[0], m + sd * Beaver.normal(r1, r2)));
  }

  // The free-site list: the siting map refreshed and compacted on the GPU, read back (a few hundred kB
  // at most, once every BEAVER_SITE_REFRESH_YR ground years).
  async loadSites() {
    this.refresh();
    this.renderer.compute([this.k.siteReset, this.k.siteCollect, this.k.siteCountRead]);
    const [cnt, A, B] = await Promise.all([this._read(this.countOut), this._read(this.siteListA), this._read(this.siteListB)]);
    const n = Math.min(cnt[0], C.BEAVER_MAX_SITES), N = this.terrain.size, sites = new Map();
    for (let k = 0; k < n; k++) {
      const i = Math.round(A[4 * k]);
      sites.set(i, { i, x: i % N, y: Math.floor(i / N), suit: A[4 * k + 1], dir: A[4 * k + 2], omega2: A[4 * k + 3], slope: B[4 * k], area: B[4 * k + 1], food: B[4 * k + 2] });
    }
    this.sites = sites; this.sitesYear = this.years; this.sitesTruncated = cnt[0] > C.BEAVER_MAX_SITES;
    return sites;
  }
  async _ensureSites() { if (!this.sites || this.years - this.sitesYear >= C.BEAVER_SITE_REFRESH_YR) await this.loadSites(); }
  _dist(a, b) { const dx = this.terrain.cellSize; return Math.hypot(a.x - b.x, a.y - b.y) * dx; }
  _free(site) { return !this.colonies.some((c) => c.active && this._dist(c, site) < C.BEAVER_TERRITORY_M); }

  // A colony settles at a site: it takes over an abandoned dam still standing within BEAVER_REUSE_M
  // (and repairs it), or builds its primary dam there. Returns the colony, or null.
  async _settle(site, how) {
    if (this.colonies.filter((c) => c.active).length >= C.BEAVER_MAX_COLONIES) return null;
    const c = { id: this.nextColony, x: site.x, y: site.y, i: site.i, age: 0, active: true, dams: [], arrived: this.years, left: null, how,
      target: Beaver.complexSize(this.random(), this.random()) };
    const old = this.dams.find((d) => d.standing && d.colony !== undefined && d.colony !== null && !this.colonies.find((o) => o.id === d.colony)?.active && this._dist(d, site) <= C.BEAVER_REUSE_M);
    c.reused = !!old;
    if (old) {
      old.colony = c.id; old.abandoned = null; old.leak = 1; this._writeSlots(); this.repairDam(old);
      c.dams.push(old.id); c.x = old.x; c.y = old.y; c.i = old.y * this.terrain.size + old.x;
    } else {
      const { dam } = await this.buildDam({ x: site.x, y: site.y, kind: 'primary', height: Beaver.height('primary', this.random(), this.random()) });
      if (!dam) return null;
      dam.colony = c.id; dam.abandoned = null; c.dams.push(dam.id);
    }
    this.nextColony++;
    this.colonies.push(c);
    this._writeColonySites();
    return c;
  }
  _writeColonySites() {
    const a = this.colonySites.value, dx = this.terrain.cellSize; a.array.fill(0);
    this.colonies.filter((c) => c.active).slice(0, C.BEAVER_MAX_COLONIES).forEach((c, k) => a.array.set([(c.x + 0.5) * dx, (c.y + 0.5) * dx, 1, 0], 4 * k));
    a.needsUpdate = true;
  }
  // "Release beavers" at cell (x, y): the best free site within BEAVER_RELEASE_SNAP_M. Returns
  // { colony } or { colony: null, why } (the clicked cell's own reason when no site is near).
  async release(x, y) {
    await this._ensureSites();
    const dx = this.terrain.cellSize, here = { x, y };
    let best = null;
    for (const s of this.sites.values()) if (this._dist(s, here) <= C.BEAVER_RELEASE_SNAP_M && (!best || s.suit > best.suit)) best = s;
    if (!best) { const p = await this.probeCell(y * this.terrain.size + x); return { colony: null, why: p.code === SITE.site ? 'no site' : SITE_NAMES[p.code] }; }
    if (!this._free(best)) return { colony: null, why: 'another colony lives here' };
    const colony = await this._settle(best, 'released');
    return colony ? { colony } : { colony: null, why: 'too many colonies' };
  }

  // One year of the colonies: each active colony ages and may leave; one that stays repairs its
  // dams, adds a secondary dam, and may send out a disperser; dams no colony keeps up lose height;
  // and the colonies cut the woody cover near their sites.
  async _colonyYear() {
    const events = [];
    await this._ensureSites();
    const byId = new Map(this.dams.map((d) => [d.id, d]));
    for (const c of this.colonies.slice()) {
      if (!c.active) continue;
      c.age++;
      if (Beaver.leaves(c.age, this.random())) {
        c.active = false; c.left = this.years;
        for (const id of c.dams) { const d = byId.get(id); if (d?.standing && d.colony === c.id) { d.abandoned = this.years; d.leak = C.BEAVER_LEAK_ABANDONED; } }
        this._writeSlots(); this._writeColonySites();
        events.push({ year: this.years, colony: c.id, what: 'left', age: c.age });
        continue;
      }
      for (const id of c.dams) { const d = byId.get(id); if (d?.standing && d.breached) { this.repairDam(d); events.push({ year: this.years, colony: c.id, id, what: 'repaired' }); } }
      // A secondary dam at the head of its own pond, downstream of the colony's last dam.
      const standing = c.dams.map((id) => byId.get(id)).filter((d) => d?.standing);
      if (standing.length && standing.length < c.target) {
        for (let k = 0; k < C.BEAVER_SECONDARY_PER_YR; k++) {
          const h = Beaver.height('secondary', this.random(), this.random());
          const at = this._downstream(standing[standing.length - 1], h);
          if (!at) { c.target = standing.length; break; }
          const { dam } = await this.buildDam({ x: at.x, y: at.y, kind: 'secondary', height: h });
          if (!dam) { c.target = standing.length; break; }
          dam.colony = c.id; dam.abandoned = null; c.dams.push(dam.id); standing.push(dam); byId.set(dam.id, dam);
          events.push({ year: this.years, colony: c.id, id: dam.id, what: 'secondary' });
        }
      }
      // A disperser.
      if (c.age >= C.BEAVER_DISPERSE_AGE_YR && this.random() < C.BEAVER_DISPERSE_PER_YR) {
        const site = this._pickSite(c, this.random());
        if (site) {
          const n = await this._settle(site, 'dispersed');
          if (n) events.push({ year: this.years, colony: n.id, from: c.id, what: 'settled', reused: n.reused });
        }
      }
    }
    // Untended dams lose height; low enough, they are gone.
    for (const d of this.dams) {
      if (!d.standing || d.abandoned === null || d.abandoned === undefined) continue;
      const before = d.heightLeft ?? d.height;
      d.heightLeft = before - C.BEAVER_DECAY_PER_YR * d.height;
      if (d.heightLeft < C.BEAVER_DECAY_GONE_M) { this.removeDam(d); events.push({ year: this.years, id: d.id, what: 'gone' }); continue; }
      this._uniformsFor(d, 3); this.u.share.value = 1 - d.heightLeft / before; this.renderer.compute(this.k.dam); this.channel?.damsChanged();
      events.push({ year: this.years, id: d.id, what: 'decayed', heightLeft: +d.heightLeft.toFixed(2) });
    }
    // Food.
    if (this.colonies.some((c) => c.active) && this.ecology.side === 0) {
      this.u.cutYears.value = 1; this.renderer.compute([this.k.foodCut, this.ecology.k.effects, this.ecology.k.rooted]);
    }
    return events;
  }
  // The site where a dam h high, built below `from`, would back water up to it: down the stream by
  // the pond's length h / slope (at least two cells). null if the stream there can't take a dam.
  _downstream(from, h) {
    const N = this.terrain.size, dx = this.terrain.cellSize;
    let s = this.sites.get(from.y * N + from.x);
    if (!s) return null;
    const cells = Math.max(2, Math.round(h / Math.max(s.slope, 0.005) / dx));
    let x = from.x, y = from.y;
    for (let k = 0; k < cells; k++) {
      const p = PIPES[Math.round(s.dir)];
      if (!p) return null;
      x += p.ox; y += p.oy;
      s = this.sites.get(y * N + x);
      if (!s) return null;
    }
    if (this.dams.some((d) => d.standing && d.x === x && d.y === y)) return null;
    return s;
  }
  // A disperser's new site: free, suitable enough, chosen with weight suitability x exp(-distance / D).
  _pickSite(from, r) {
    const cand = [];
    let total = 0;
    for (const s of this.sites.values()) {
      if (s.suit < C.BEAVER_SETTLE_SUIT || !this._free(s)) continue;
      const wgt = s.suit * Math.exp(-this._dist(s, from) / C.BEAVER_DISPERSAL_M);
      cand.push([s, wgt]); total += wgt;
    }
    if (!cand.length) return null;
    let t = r * total;
    for (const [s, wgt] of cand) { t -= wgt; if (t <= 0) return s; }
    return cand[cand.length - 1][0];
  }

  // ---- Saving (scene files) ----
  // The beavers as JSON: clocks, the random stream, colonies, dams, and the dam cells (sparse).
  async saveState() {
    const [dc, base] = await Promise.all([this._read(this.damCell), this._read(this.damBase)]);
    const cells = { index: [], material: [], soil: [], owner: [], base: [], washed: [] };
    for (let k = 0; k < dc.length / 4; k++) {
      if (dc[4 * k + 2] < 0 && dc[4 * k + 3] === 0) continue;
      cells.index.push(k); cells.material.push(dc[4 * k]); cells.soil.push(dc[4 * k + 1]); cells.owner.push(dc[4 * k + 2]); cells.base.push(base[k]); cells.washed.push(dc[4 * k + 3]);
    }
    const pa = await this._read(this.pondAge), ages = { index: [], pond: [], meadow: [] };
    for (let k = 0; k < pa.length / 2; k++) if (pa[2 * k] > 0) { ages.index.push(k); ages.pond.push(pa[2 * k]); ages.meadow.push(pa[2 * k + 1]); }
    return { years: this.years, yearAcc: this.yearAcc, rng: this.rngState, nextColony: this.nextColony, floodsBreach: this.floodsBreach,
      colonies: this.colonies, dams: this.dams, cells, ages, stats: this.stats };
  }
  setState(st) {
    this.resetDams();
    const dc = this.damCell.value, base = this.damBase.value, n = this.terrain.cellCount, c = st.cells;
    dc.array.fill(0); for (let k = 0; k < n; k++) dc.array[4 * k + 2] = -1;   // no dam anywhere, as damClear
    base.array.fill(0);
    for (let k = 0; k < c.index.length; k++) {
      const i = c.index[k];
      if (!(i >= 0 && i < n)) throw new Error(`Beaver.setState: dam cell ${i} is off this grid`);
      dc.array.set([c.material[k], c.soil[k], c.owner[k], c.washed[k]], 4 * i); base.array[i] = c.base[k];
    }
    dc.needsUpdate = true; base.needsUpdate = true;
    const pa = this.pondAge.value; pa.array.fill(0);
    if (st.ages) for (let k = 0; k < st.ages.index.length; k++) pa.array.set([st.ages.pond[k], st.ages.meadow[k]], 2 * st.ages.index[k]);
    pa.needsUpdate = true; this.stats = st.stats ?? { pondCells: 0, meadowCells: 0 };
    this.years = st.years; this.yearAcc = st.yearAcc; this.rngState = st.rng >>> 0; this.nextColony = st.nextColony;
    this.colonies = st.colonies.map((o) => ({ ...o, dams: [...o.dams] })); this.dams = st.dams.map((o) => ({ ...o }));
    this.setFloodsBreach(!!st.floodsBreach);
    this._writeSlots(); this._writeColonySites();
    this.renderer.compute(this.k.damTouch);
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
  updateOverlay(mode = 'sites', dilate = 0) { this.u.overlayMode.value = mode === 'ponds' ? 1 : 0; this.u.dilate.value = dilate; this.renderer.compute(this.k.overlay); }
  // The ponds' and meadows' ages a year on, and their counts (a 16-byte readback, once a ground year).
  async _yearAges() {
    this.renderer.compute([this.k.ageReset, this.k.ages, this.k.ageCountRead]);
    const c = await this._read(this.countOut);
    this.stats = { pondCells: c[0], meadowCells: c[1] };
  }
  readPondAges() { return this._read(this.pondAge); }
  // What the view draws: a lodge at each active colony's first standing dam (on its crest, the pond's level).
  lodges() {
    const dx = this.terrain.cellSize, out = [];
    for (const c of this.colonies) {
      if (!c.active) continue;
      const d = c.dams.map((id) => this.dams.find((o) => o.id === id && o.standing)).find(Boolean);
      if (d) out.push({ x: (d.x + 0.5) * dx - d.fx * dx * 1.5, y: d.crest, z: (d.y + 0.5) * dx - d.fz * dx * 1.5, colony: c.id });
    }
    return out;
  }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  // For checks and probes: per cell, site (code + suit x 0.99, food, Q2 power, low-flow power) and reach (slope, area, walked).
  async readSiting() { const [site, reach] = await Promise.all([this._read(this.site), this._read(this.reach)]); return { site, reach }; }

  dispose() { for (const b of [this.reach, this.foodRow, this.site, this.damCell, this.damBase, this.damA, this.damB, this.damState, this.damFlow, this.probeOut, this.siteCount, this.siteListA, this.siteListB, this.colonySites, this.countOut, this.pondAge, this.ageCount]) b.value.dispose?.(); }
}
