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

import { Fn, If, Loop, instancedArray, instanceIndex, int, float, vec4, max, min, select, log, pow, clamp } from 'three/tsl';
import * as C from './constants.js';
import { PIPES, pipeInside } from './pipes.js';

// Why a cell can or can't take a dam (site.x = code + suitability x 0.99).
export const SITE = { notStream: 0, site: 1, steep: 2, noFood: 3, floods: 4, lowFlow: 5 };
export const SITE_NAMES = ['not a stream', 'could build', 'too steep', 'no trees near', 'floods too strong', 'too much water to dam'];

export class Beaver {
  constructor(renderer, terrain, water, longTerm, ecology) {
    this.renderer = renderer; this.terrain = terrain; this.water = water; this.longTerm = longTerm; this.ecology = ecology;
    const n = terrain.cellCount;
    this.reach = instancedArray(n, 'vec4');     // x: reach slope (m/m), y: drainage area (m^2), z: reach length walked (m)
    this.foodRow = instancedArray(n, 'vec4');   // woody cover summed along the row: x within 30 m, y cells, z within 100 m, w cells
    this.site = instancedArray(n, 'vec4');      // x: code + suitability x 0.99, y: food score (0-1), z: 2-year flood stream power (W/m), w: low-flow stream power (W/m)
    this._build();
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
      const cx = x.toVar(), cy = y.toVar(), z = F.element(i).toVar(), walked = float(0).toVar(), done = int(0).toVar();
      const z0 = F.element(i);
      Loop(steps, () => {
        If(done.equal(0), () => {
          const bestS = float(0).toVar(), bx = cx.toVar(), by = cy.toVar(), bz = z.toVar(), bd = float(0).toVar();
          for (const p of PIPES) {
            const d = dx * Math.hypot(p.ox, p.oy);
            const { inside } = pipeInside(p, cx, cy, N);
            If(inside, () => {
              const zn = F.element(idx(cx.add(p.ox), cy.add(p.oy)));
              const s = z.sub(zn).div(d);
              If(s.greaterThan(bestS), () => { bestS.assign(s); bx.assign(cx.add(p.ox)); by.assign(cy.add(p.oy)); bz.assign(zn); bd.assign(d); });
            });
          }
          If(bestS.lessThanEqual(0), () => { done.assign(1); }).Else(() => {
            cx.assign(bx); cy.assign(by); z.assign(bz); walked.addAssign(bd);
          });
        });
      });
      const slope = select(walked.greaterThan(0), z0.sub(z).div(max(walked, 1e-6)), lt.slope.element(i));
      R.element(i).assign(vec4(slope, Q.element(i).div(max(lt.u.runoff, 1e-9)), walked, 0));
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

    // The overlay: the code and suitability into the plant overlay's z (heat is not drawn meanwhile).
    const OD = this.ecology.overlayData;
    this.k.overlay = perCell((i) => { const o = OD.element(i); OD.element(i).assign(vec4(o.x, o.y, S.element(i).x, o.w)); });
  }

  // Recompute the siting map from the current routing (the plants' wetness index refresh) and cover.
  refresh() { this.renderer.compute([this.k.reach, this.k.foodRow, this.k.food, this.k.site]); }
  // Each frame while the beaver overlay is shown, after the plant overlay's own update.
  updateOverlay() { this.renderer.compute(this.k.overlay); }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  // For checks and probes: per cell, site (code + suit x 0.99, food, Q2 power, low-flow power) and reach (slope, area, walked).
  async readSiting() { const [site, reach] = await Promise.all([this._read(this.site), this._read(this.reach)]); return { site, reach }; }

  dispose() { for (const b of [this.reach, this.foodRow, this.site]) b.value.dispose?.(); }
}
