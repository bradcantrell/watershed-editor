// Plants (stage 2 part 1): soil moisture, where each of five communities can grow, and how their
// cover changes over the years. All on the GPU, one value per cell.
//
// Communities: cove (mesic) hardwoods, dry oak-pine / oak-hickory, meadow, riparian, wetland
// (docs/STAGE-2-PLAN.md; DECISIONS.md 34). Cover is a fraction of the cell for each; the rest is
// bare ground. Buffers: coverA = (cove, oak, meadow, riparian), coverB = wetland.
//
// 1. Soil moisture: one bucket per cell (Manabe 1969), filled by the water model's infiltration,
//    emptied by evapotranspiration (a potential rate times a crop coefficient for the cover, FAO-56,
//    Allen et al. 1998, times the bucket's fullness) and by drainage above field capacity. Runs in
//    water time, after each batch of water steps. Its own ledger closes the balance (check).
// 2. Wetness: from the deficit of the water under the ground (model/subsurface.js), as the wetness
//    index it implies (decision 82); blended with the bucket's fullness. The topographic wetness
//    index ln(a / tan b) (Beven and Kirkby 1979; a = area draining per unit contour width, from the
//    long-term mode's flow routing) seeds the layer's steady start.
// 3. Heat load index (McCune and Keon 2002, J. Veg. Sci. 13, eq. 3) from slope and aspect at
//    latitude 38 N: cool north-east-facing coves against hot south-west-facing slopes.
// 4. Suitability of each community, 0 to 1: products of response curves of wetness, heat, soil depth
//    and slope (the curves are chosen, see the constants).
// 5. Cover change, in years of the ground clock: dC_c/dt = r_c (C_c + seed_c)(S_c - C_total), a
//    Lotka-Volterra form with shared space, so the fastest grower arrives first and the most suited
//    community takes over (succession); seed comes from neighbours and a little from afar;
//    disturbance (the ground moving, or deep flooding) removes cover.
// 6. Lasting wetness (open item 73, ECO_LASTING): the plants' years run far faster than the water's, so
//    a storm's wet hours must not pass for wet decades. Each cell keeps a slow mean of 2's wetness over
//    water time, which 4 reads, and the time it stood under deep water, in the water's own years.
//    Under a beaver pond the plants read the moment and drown on their own clock, as before.

import { storage } from 'three/tsl';
import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec2, vec4, max, min, select, clamp, exp, log, sqrt, abs, cos, sin, atan, smoothstep, mix, pow } from 'three/tsl';
import { Vector4 } from 'three';
import * as C from './constants.js';

export const COMMUNITIES = ['cove', 'oak', 'meadow', 'riparian', 'wetland'];

export class Ecology {
  constructor(renderer, terrain, water, longTerm, subsurface) {
    this.renderer = renderer; this.terrain = terrain; this.water = water; this.longTerm = longTerm; this.subsurface = subsurface;
    const n = terrain.cellCount;
    this.cover = [instancedArray(n, 'vec4'), instancedArray(n, 'vec4')];       // ping-pong
    this.coverW = [instancedArray(n, 'float'), instancedArray(n, 'float')];    // wetland, ping-pong
    this.suit = instancedArray(n, 'vec4');           // suitability (cove, oak, meadow, riparian)
    this.env = instancedArray(n, 'vec4');            // x: years since disturbance, y: ground at the last update (m), z: wetland suitability, w: topographic wetness index
    this.bucket = instancedArray(n, 'vec2');         // x: soil water (m), y: the water model's infiltration ledger at the last update (m)
    this.ledger = instancedArray(n, 'vec4');         // m of water: x in (infiltration), y evapotranspiration, z drainage
    this.landuse = instancedArray(n, 'float');       // 0: natural; 1 + f: managed, kept as meadow at share f (the rest bare); -1: open water on the land cover map, natural to the plants
    // One undo step for the plant brush: cover, wetland, and (x) land use, (y) years since disturbance.
    this.undoCover = instancedArray(n, 'vec4'); this.undoW = instancedArray(n, 'float'); this.undoLand = instancedArray(n, 'vec2');
    this.hasUndo = false;
    this.u = { years: uniform(0), seconds: uniform(0), pet: uniform(C.ECO_PET_MM_PER_DAY * 1e-3 / 86400), runoff: uniform(1), act: uniform(1), td: uniform(C.SUB_TD_S_PER_M), leafOn: uniform(1), rainM: uniform(0), brushMode: uniform(0), brushQ: uniform(0), brushAmount: uniform(0), follow: uniform(0), deepWaterYr: uniform(0), deepPlantYr: uniform(0), stillWater: uniform(1), setA: uniform(new Vector4()), setW: uniform(0) };
    this.side = 0;     // which cover buffer is current
    // What plants do to the water follows the deficit under the ground: refreshed after each of its
    // steps (every SUB_STEP_S of water) and after growth, not after every batch (it costs 0.28 ms a
    // frame at 2048; decision 81).
    subsurface.afterStep = () => this.renderer.compute(this.k.effects);
    // The ground's water set anew (a start, a spun-up state): the lasting wetness starts from it. Only a
    // saved scene's own mean outlives the end of the relaxed start it opens on.
    subsurface.afterStart = (why) => { if (why === 'relaxed' && this._meanFromFile) this._meanFromFile = false; else this.settleWetness(); };
    this.years = 0;
    this._build();
    this.setWaterUse();
    this.setLasting();
    this.reset();
  }

  // Whether the leaves and the litter hold rain, and the soil's law (decision 150). The kernels are
  // built for the choice, so what is off costs nothing and leaves today's arithmetic as it is.
  // leafOn 1 takes the summer values (the page's, whose water knows no season), 0 the winter ones.
  setWaterUse({ interception = C.ECO_INTERCEPTION, soilLaw = C.ECO_SOIL_LAW, leafOn = 1 } = {}) {
    if (soilLaw !== 'bucket' && soilLaw !== 'fao') throw new Error(`Ecology: unknown soil law "${soilLaw}"`);
    if (leafOn !== 0 && leafOn !== 1) throw new Error(`Ecology: leafOn is 0 or 1, not ${leafOn}`);
    this.u.leafOn.value = leafOn;
    if (this.waterUse && this.waterUse.interception === !!interception && this.waterUse.soilLaw === soilLaw) return;
    this.waterUse = { interception: !!interception, soilLaw };
    this.k.bucket = this._makeBucket(this.waterUse);
    if (interception && !this.caught) { const n = this.terrain.cellCount; this.caught = instancedArray(n, 'vec4'); this.dried = instancedArray(n, 'vec2'); this._makeCatch(); }
    if (interception) this.renderer.compute(this.k.clearCaught);
  }
  // Whether the plants read the lasting wetness, and the days of water time it follows over (open item 73).
  // The kernels are built for the choice, as above. Switched on, the mean starts as the wetness now.
  setLasting({ on = C.ECO_LASTING, days = C.ECO_LASTING_DAYS } = {}) {
    if (!(days > 0)) throw new Error(`Ecology: the lasting wetness needs days above 0, not ${days}`);
    const was = this.lasting; this.lasting = { on: !!on, days };
    if (was?.on === this.lasting.on) return;
    if (this.lasting.on && !this.mean) { this.mean = instancedArray(this.terrain.cellCount, 'vec2'); this._makeMean(); }   // x: the slow mean of the wetness (0..1), y: years under deep water not yet counted by grow()
    this._makeGrowth(this.lasting.on);
    this.settleWetness();
  }
  setPonds(pondAge) { this.ponds = pondAge; if (this.mean) this._makeMean(); }   // per cell: x years under a beaver pond, y years since it drained (model/beaver.js)
  settleWetness() { this._meanFromFile = false; this._meanS = this._meanYr = 0; if (this.lasting?.on) this.renderer.compute(this.k.settle); }
  setLeafOn(on) { this.u.leafOn.value = on ? 1 : 0; }

  _build() {
    const t = this.terrain, w = this.water, N = t.size, dx = t.cellSize, total = t.cellCount;
    const H = t.height, Z = t.change, T = t.soil, D = w.depth, WL = w.ledger, WH = w.ledgerHi, WO = w.ledgerLo;
    const E = this.env, S = this.suit, B = this.bucket, LG = this.ledger, u = this.u;
    const DF = this.subsurface.deficitReadOnly();
    const idx = t._idx, ground = t._ground, wg = [C.WORKGROUP_SIZE];
    const perCell = (body) => Fn(() => { const i = int(instanceIndex); If(i.lessThan(total), () => body(i, i.mod(N), i.div(N))); })().compute(total, wg);
    const kc = (ca, cw) => {   // crop coefficient of the cell's cover (bare ground for the rest)
      const sum = ca.x.add(ca.y).add(ca.z).add(ca.w).add(cw);
      return ca.x.add(ca.y).mul(C.ECO_KC_FOREST).add(ca.z.mul(C.ECO_KC_MEADOW)).add(ca.w.mul(C.ECO_KC_RIPARIAN)).add(cw.mul(C.ECO_KC_WETLAND))
        .add(max(float(1).sub(sum), 0).mul(C.ECO_KC_BARE));
    };
    // The share of the cell's width a stream's bankfull channel takes (0..1), from the long-term
    // routing's drainage area (Lotspeich 2009's Piedmont curve, CHANNEL_BF_WIDTH; none above the
    // channel heads, CHANNEL_HEAD_AREA_M2), and the cover a
    // cell may hold: none of the channel's bed (ECO_BED_COVER_MAX, Harrelson et al. 1994; decision 111).
    const lt = this.longTerm;
    const bedShare = (i) => {
      const a = lt.qA.element(i).div(max(u.runoff, 1e-9)).toVar(), da = max(a, dx * dx).div(C.M2_PER_MI2);
      const bed = select(a.greaterThanEqual(C.CHANNEL_HEAD_AREA_M2), min(pow(da, C.CHANNEL_BF_WIDTH[1]).mul(C.CHANNEL_BF_WIDTH[0] * 0.3048 / dx), 1), float(0));   // streams begin at CHANNEL_HEAD_AREA_M2
      return bed;
    };
    const coverCap = (i) => float(1).sub(bedShare(i).mul(1 - C.ECO_BED_COVER_MAX));
    this.bedShare = bedShare;   // for the trees' placing (view/plants.js)
    const capped = (na, nw, cap) => { const tot = na.x.add(na.y).add(na.z).add(na.w).add(nw), f = select(tot.greaterThan(cap), cap.div(max(tot, 1e-9)), float(1)); return [na.mul(f), nw.mul(f)]; };
    this.k = {};

    // 1. Soil-moisture bucket over `seconds` of water time.
    this._makeBucket = ({ interception, soilLaw }) => [0, 1].map((s) => perCell((i) => {
      // Infiltration since the water ledger's last reset: its compensated total and the current batch (decision 75).
      const b = B.element(i).toVar(), inf = WH.element(i).y.add(WO.element(i).y.add(WL.element(i).y));
      // The water ledger counts from its last reset; if it was reset since, all of it is new.
      // With interception k.catch has seen to that already, and has counted what it caught as read; where it caught
      // all there was, a rounding must not pass for a reset.
      const inflow = interception ? max(inf.sub(b.y), 0).toVar() : select(inf.lessThan(b.y), inf, inf.sub(b.y));
      const cap = float(C.ECO_BUCKET_M);
      const w1 = b.x.add(inflow).toVar();
      // What the soil can give: in proportion to the bucket's water ('bucket'), or as FAO-56 ('fao': all of
      // the demand until ECO_FREE_SHARE of the water at field capacity is used, then in proportion; bare
      // ground keeps the first law). What the wet leaves and the litter took is off the demand (k.dry).
      const ca = this.cover[s].element(i), cw = this.coverW[s].element(i);
      const demand = u.pet.mul(u.seconds).mul(kc(ca, cw));
      let give = demand.mul(clamp(w1.div(cap), 0, 1));
      if (soilLaw === 'fao') {
        const ks = C.ECO_FREE_SHARE.map((p) => clamp(w1.div(C.ECO_BUCKET_M * C.ECO_FIELD_CAPACITY * (1 - p)), 0, 1));
        const bare = max(float(1).sub(ca.x.add(ca.y).add(ca.z).add(ca.w).add(cw)), 0);
        give = u.pet.mul(u.seconds).mul(ca.x.mul(ks[0]).add(ca.y.mul(ks[1])).mul(C.ECO_KC_FOREST).add(ca.z.mul(ks[2]).mul(C.ECO_KC_MEADOW))
          .add(ca.w.mul(ks[3]).mul(C.ECO_KC_RIPARIAN)).add(cw.mul(ks[4]).mul(C.ECO_KC_WETLAND)).add(bare.mul(C.ECO_KC_BARE).mul(clamp(w1.div(cap), 0, 1))));
      }
      if (interception) give = give.mul(max(float(1).sub(LG.element(i).w.div(max(demand, 1e-12))), 0));
      const et = min(w1, give);
      const w2 = w1.sub(et).toVar();
      const fc = float(C.ECO_BUCKET_M * C.ECO_FIELD_CAPACITY);
      // Drainage below the roots, TOPMODEL's unsaturated zone (Beven and Kirkby 1979; Beven 2012,
      // ch. 6): water above field capacity S_uz drains at S_uz / (S_i t_d), S_i the cell's storage
      // deficit under the ground (model/subsurface.js), solved exactly over the step; so it drains
      // at once where the ground is near saturation (hollows, valley floors, where seepage that
      // soaked back in goes straight down again) and slowly over a deep water table (decision 81).
      const si = max(this.subsurface.pend.element(i).z, C.SUB_TD_MIN_DEFICIT_M);
      const drain = max(w2.sub(fc), 0).mul(float(1).sub(exp(u.seconds.negate().div(si.mul(u.td))))).add(max(w2.sub(cap), 0));
      B.element(i).assign(vec2(w2.sub(drain), inf));
      LG.element(i).addAssign(vec4(inflow, et, drain, 0));
      // What drains below the roots recharges the water under the ground (decision 81).
      this.subsurface.pend.element(i).x.addAssign(drain);
    }));
    // 1b. Rain held by the leaves and the litter (decision 150), built only when switched on. `caught`,
    // m of water: x on the leaves, y in the litter, w all caught so
    // far; `dried`: x and y what dried off the leaves and the litter so far. Two kernels before the
    // bucket's (8 storage buffers a kernel): `catch` takes the rain that fell and soaked in since, up to the
    // room left (the rain itself, not the water's ledger, which counts what seeps out of the ground as rain), and counts it as read in the bucket's own ledger (b.y), so the bucket never gets it; `dry`
    // lets it evaporate from the plants' demand, leaves first, and hands what it used on in LG.w.
    this._makeCatch = () => {
      const S2 = this.caught, G2 = this.dried;
      const leaf = [0, 1, 2, 3, 4].map((q) => mix(float(C.ECO_CANOPY_MM.winter[q] * 1e-3), float(C.ECO_CANOPY_MM.summer[q] * 1e-3), u.leafOn));
      const leafRoom = (ca, cw) => ca.x.mul(leaf[0]).add(ca.y.mul(leaf[1])).add(ca.z.mul(leaf[2])).add(ca.w.mul(leaf[3])).add(cw.mul(leaf[4]));
      const litterRoom = (ca) => ca.x.add(ca.y).add(ca.w).mul(mix(float(C.ECO_LITTER_MM.winter * 1e-3), float(C.ECO_LITTER_MM.summer * 1e-3), u.leafOn));
      this.k.catch = [0, 1].map((s) => perCell((i) => {
        const h = S2.element(i).toVar(), b = B.element(i).toVar(), hi = WH.element(i), lo = WO.element(i), now = WL.element(i);
        const inf = hi.y.add(lo.y.add(now.y)).toVar(), fell = u.rainM.mul(w.sources.element(i).x);
        const soaked = select(inf.lessThan(b.y), inf, inf.sub(b.y));
        const back = select(inf.lessThan(b.y), float(0), b.y);   // the bucket's own count starts again with the water's ledger
        const free = max(min(fell, soaked), 0).toVar(), ca = this.cover[s].element(i);
        const onLeaf = min(free, max(leafRoom(ca, this.coverW[s].element(i)).sub(h.x), 0)).toVar();
        const through = free.sub(onLeaf);
        const inLitter = min(through, max(litterRoom(ca).sub(h.y), 0).mul(float(1).sub(exp(through.div(C.ECO_LITTER_FILL_MM * 1e-3).negate())))).toVar();
        S2.element(i).assign(vec4(h.x.add(onLeaf), h.y.add(inLitter), 0, h.w.add(onLeaf).add(inLitter)));
        B.element(i).y.assign(back.add(onLeaf).add(inLitter));
      }));
      this.k.dry = [0, 1].map((s) => perCell((i) => {
        const h = S2.element(i).toVar(), ca = this.cover[s].element(i), cw = this.coverW[s].element(i);
        const demand = u.pet.mul(u.seconds).mul(kc(ca, cw)).toVar();
        const wet = pow(clamp(h.x.div(max(leafRoom(ca, cw), 1e-9)), 0, 1), C.ECO_WET_SHARE_POWER);
        const offLeaf = min(h.x, demand.mul(wet)).toVar();
        const perS = mix(float(1 / (86400 * C.ECO_LITTER_DRY_DAYS.winter)), float(1 / (86400 * C.ECO_LITTER_DRY_DAYS.summer)), u.leafOn);
        const offLitter = min(h.y.mul(float(1).sub(exp(u.seconds.mul(perS).negate()))), demand.sub(offLeaf)).toVar();
        S2.element(i).assign(vec4(h.x.sub(offLeaf), h.y.sub(offLitter), h.z, h.w));
        G2.element(i).addAssign(vec2(offLeaf, offLitter));
        LG.element(i).w.assign(offLeaf.add(offLitter));
      }));
      this.k.clearCaught = perCell((i) => { S2.element(i).assign(vec4(0)); G2.element(i).assign(vec2(0)); LG.element(i).w.assign(0); });
    };

    // 2. Topographic wetness index from the long-term mode's routing (its discharge and slope).
    this.k.twi = perCell((i) => {
      const a = lt.qA.element(i).div(max(u.runoff, 1e-9)).div(dx);     // m^2 per m of contour
      const tanb = max(lt.slope.element(i), C.ECO_TWI_MIN_SLOPE);
      const e = E.element(i);
      E.element(i).assign(vec4(e.x, e.y, e.z, log(max(a, 1e-3)).sub(log(tanb))));
    });

    // 3-4. Suitability, and years since disturbance.
    const lat = C.ECO_LATITUDE_DEG * Math.PI / 180;
    // Slope (m/m) and the heat load scaled 0 (cool) .. 1 (hot) at a cell.
    const slopeHeat = (x, y) => {
      const gx = ground(idx(x.add(1), y)).sub(ground(idx(x.sub(1), y))).div(2 * dx);
      const gz = ground(idx(x, y.add(1))).sub(ground(idx(x, y.sub(1)))).div(2 * dx);
      const slope = sqrt(gx.mul(gx).add(gz.mul(gz)));
      const S1 = atan(slope);                                              // slope angle (rad)
      // Aspect, clockwise from north, of the downslope direction -grad: east part -gx, north part +gz
      // (north is -z); in 0..2 pi, as McCune and Keon fold it.
      const aspect = atan(gx.negate(), gz).add(2 * Math.PI).mod(2 * Math.PI);
      const folded = abs(float(Math.PI).sub(abs(aspect.sub(5 * Math.PI / 4))));   // McCune and Keon's folded aspect about north-east
      const hli = exp(float(-1.467).add(cos(S1).mul(1.582 * Math.cos(lat))).sub(cos(folded).mul(sin(S1)).mul(1.5 * Math.sin(lat)))
        .sub(sin(S1).mul(0.262 * Math.sin(lat))).add(sin(folded).mul(sin(S1)).mul(0.607)));
      return { slope, heat: clamp(hli.sub(C.ECO_HLI_RANGE[0]).div(C.ECO_HLI_RANGE[1] - C.ECO_HLI_RANGE[0]), 0, 1) };
    };
    // Wetness now: from the water under the ground (decision 82), the wetness index the cell's deficit
    // implies, ln(a / tan b) = ln(T(d) / R) with R the steady start's recharge; at the steady start
    // it is the topographic index (capped where the ground is saturated), and it follows the
    // deficit as the water runs (seepage, recharge from the buckets, the layer's own routing).
    const wetNow = (i) => {
      const twiN = smoothstep(C.ECO_TWI_RANGE[0], C.ECO_TWI_RANGE[1], this.subsurface.indexAt(i, DF.element(i).x));
      return clamp(twiN.mul(1 - C.ECO_BUCKET_WEIGHT).add(B.element(i).x.div(C.ECO_BUCKET_M).mul(C.ECO_BUCKET_WEIGHT)), 0, 1);
    };
    // The lasting wetness: the mean moves the share u.follow of the way to the wetness now. Time under
    // water deeper than ECO_FLOOD_M adds up in the water's years, or the plants' under a beaver pond.
    this._makeMean = () => {
      const M = this.mean, P = this.ponds;
      this.k.mean = perCell((i) => {
        const m = M.element(i).toVar(), now = wetNow(i).toVar(), deep = D.element(i).greaterThan(C.ECO_FLOOD_M);
        const a = P ? P.element(i).toVar() : null, pond = P ? a.x.greaterThan(0).and(a.y.lessThanEqual(0)) : null;
        const slow = m.x.add(now.sub(m.x).mul(u.follow));
        M.element(i).assign(vec2(P ? select(pond, now, slow) : slow, m.y.add(select(deep, P ? select(pond, u.deepPlantYr, u.deepWaterYr) : u.deepWaterYr, float(0)))));
      });
      this.k.settle = perCell((i) => { M.element(i).assign(vec2(wetNow(i), 0)); });
      this.k.touchMean = Fn(() => { M.element(0).assign(M.element(0)); })().compute(1);
    };
    const FLOOD_CODE = 1000;   // env() hands grow() a flood of f years as -(2 + FLOOD_CODE f) in the record's sign: single precision keeps a minute of it to 1 in 10,000
    this._makeGrowth = (lasting) => {
    this.k.env = perCell((i, x, y) => {
      const g = ground(i);
      const { slope, heat } = slopeHeat(x, y);
      const e = E.element(i).toVar();
      const mean = lasting ? this.mean.element(i).toVar() : null, wet = lasting ? mean.x : wetNow(i);
      const soil = T.element(i);
      const steep = float(1).sub(smoothstep(C.ECO_STEEP_SLOPE[0], C.ECO_STEEP_SLOPE[1], slope));
      const rise = (r, v) => smoothstep(r[0], r[1], v), fall = (r, v) => float(1).sub(smoothstep(r[0], r[1], v));
      const mesic = wet.mul(C.ECO_MESIC_WET_WEIGHT).add(float(1).sub(heat).mul(1 - C.ECO_MESIC_WET_WEIGHT));   // Whittaker's moisture gradient
      const notSoaked = fall(C.ECO_SOAKED_WET, wet), rooted = rise(C.ECO_SOIL_PLANTS_M, soil);
      const cove = rise(C.ECO_COVE_MESIC, mesic).mul(notSoaked).mul(rise(C.ECO_SOIL_COVE_M, soil)).mul(steep);
      const oak = fall(C.ECO_OAK_MESIC, mesic).mul(notSoaked).mul(rooted).mul(steep);
      const meadow = notSoaked.mul(rooted).mul(steep).mul(C.ECO_MEADOW_MAX_SUIT);
      const riparian = rise(C.ECO_RIPARIAN_WET, wet).mul(rooted).mul(steep).mul(C.ECO_RIPARIAN_MAX_SUIT);
      const wetland = rise(C.ECO_WETLAND_WET, wet).mul(fall(C.ECO_WETLAND_SLOPE, slope));
      S.element(i).assign(vec4(cove, oak, meadow, riparian));
      // Years since disturbance, and a flag for grow() in its sign (grow() reads no more buffers;
      // WebGPU's portable limit is 8 per kernel): -1 when the ground has been cut or buried more
      // than ECO_DISTURB_M since the last disturbance (e.y, then set to this ground), 0 under deep
      // water, else counting up. grow() turns -1 back to 0.
      const moved = abs(g.sub(e.y)).greaterThan(C.ECO_DISTURB_M);
      const flooded = D.element(i).greaterThan(C.ECO_FLOOD_M);
      if (lasting) {
        // Years under deep water: what the mean's kernel has added up, or this whole step where the water
        // stands still (grow() called by itself: the long-term mode). Moved ground first; its flood waits.
        const f = select(u.stillWater.greaterThan(0.5), select(flooded, u.years, float(0)), select(u.years.greaterThan(0), mean.y, float(0))).toVar();
        const since = select(moved, float(-1), select(f.greaterThan(0), f.mul(-FLOOD_CODE).sub(2), select(e.x.lessThan(0), e.x, e.x.add(u.years))));
        this.mean.element(i).y.assign(select(u.years.greaterThan(0).and(moved.not()), float(0), mean.y));
        E.element(i).assign(vec4(since, select(moved, g, e.y), wetland, e.w));
        return;
      }
      const since = select(moved, float(-1), select(flooded, float(0), e.x.add(u.years)));
      E.element(i).assign(vec4(since, select(moved, g, e.y), wetland, e.w));
    });

    // 5. Cover change over `years` (from side s to the other).
    const r = C.ECO_RATE_PER_YR;
    this.k.grow = [0, 1].map((s) => perCell((i, x, y) => {
      const ca = this.cover[s].element(i).toVar(), cw = this.coverW[s].element(i).toVar();
      const st = S.element(i), e = E.element(i);
      let nA = vec4(0), nW = float(0);
      for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const k = idx(x.add(ox), y.add(oy));
        nA = nA.add(this.cover[s].element(k)); nW = nW.add(this.coverW[s].element(k));
      }
      const seedA = nA.mul(0.25 * C.ECO_SEED_NEIGHBOUR).add(C.ECO_SEED_BACKGROUND), seedW = nW.mul(0.25 * C.ECO_SEED_NEIGHBOUR).add(C.ECO_SEED_BACKGROUND);
      const tot = ca.x.add(ca.y).add(ca.z).add(ca.w).add(cw);
      const dt = u.years;
      // Exponential Euler on ln(C + seed) with the total cover implicit: each community becomes
      //   C' = (C + seed) exp(r dt (S - T)) - seed,  where T = sum of the C' (solved by bisection).
      // Exact while cover is sparse (the exponential start), stable at any step, and it settles
      // where the total meets the best suitability (the long-term mode takes ECO_LT_STEP_YR).
      const sd = [seedA.x, seedA.y, seedA.z, seedA.w, seedW].map((v) => v.toVar());
      const cs = [ca.x, ca.y, ca.z, ca.w, cw].map((v, q) => v.add(sd[q]).toVar());
      const sv = [st.x, st.y, st.z, st.w, e.z].map((v) => v.toVar());
      const rdt = r.map((v) => dt.mul(v).toVar());
      // Competition (decision 77): the others at overlap al, its own cover fully, so with T the total
      // with x = C + seed growing at r x (S - al T - b C), b = 1 - al: dx/dt = r x (a - b x) with
      // a = S - al T + b seed, logistic, solved exactly over the step with T held,
      // x1 = x0 e^(r dt a) / (1 + b x0 (e^(r dt a) - 1) / a); at al = 1 the old x0 e^(r dt (S - T)).
      // Trees share ground only with each other: they feel meadow and wetland (N, from the step's start)
      // fully, so their pressure is al T + b C + b N = al T_trees + b C + N.
      const logistic = (q, T, nt) => {
        const al = C.ECO_NICHE_OVERLAP[q], bb = 1 - al;
        const a = sv[q].sub(T.mul(al)).add(sd[q].mul(bb)).sub(al < 1 ? nt.mul(bb) : float(0)), rho = rdt[q].mul(a), E = exp(rho);
        const g = select(a.abs().greaterThan(1e-4), E.sub(1).div(select(a.abs().greaterThan(1e-4), a, float(1))), rdt[q].mul(rho.mul(0.5).add(1)));
        return max(cs[q].mul(E).div(cs[q].mul(g).mul(bb).add(1)).sub(sd[q]), 0);
      };
      // N from the step's start (a midpoint estimate overstated meadow and slowed succession on Doyles by decades).
      const nonTree = ca.z.add(cw).toVar();
      const after = (q, T) => logistic(q, T, nonTree);
      const sumAfter = (T) => after(0, T).add(after(1, T)).add(after(2, T)).add(after(3, T)).add(after(4, T));
      // sumAfter(T) - T falls as T rises; it is >= 0 at T = 0 and <= 0 at max(best suitability, total now).
      const lo = float(0).toVar(), hi = max(max(max(max(sv[0], sv[1]), max(sv[2], sv[3])), sv[4]), tot).div(Math.min(...C.ECO_NICHE_OVERLAP)).toVar();
      for (let k = 0; k < C.ECO_TOTAL_BISECTIONS; k++) {
        const mid = lo.add(hi).mul(0.5).toVar();
        const up = sumAfter(mid).greaterThan(mid);
        lo.assign(select(up, mid, lo)); hi.assign(select(up, hi, mid));
      }
      const T = lo.add(hi).mul(0.5);
      let na = vec4(after(0, T), after(1, T), after(2, T), after(3, T)).min(1);
      let nw = after(4, T).min(1);
      // Coexisting communities can add up to a little more than the best suitability: never more than the whole cell.
      const over = max(na.x.add(na.y).add(na.z).add(na.w).add(nw), 1);
      na = na.div(over); nw = nw.div(over);
      // Disturbance (flagged by the env kernel). The ground cut or buried more than ECO_DISTURB_M:
      // each community loses its ECO_LOSS share once. Under deep water: cover is lost at
      // ECO_FLOOD_LOSS_PER_YR for as long as it lasts.
      const since = E.element(i).x.toVar();   // read now: TSL emits expressions where they are used, after the reset below
      const moved = lasting ? since.equal(-1) : since.lessThan(0), flooded = lasting ? since.lessThan(-1.5) : since.equal(0);
      const under = lasting ? since.negate().sub(2).div(FLOOD_CODE) : dt;   // years under deep water in this step
      const L = C.ECO_LOSS, F = C.ECO_FLOOD_LOSS_PER_YR;
      na = select(moved, na.mul(vec4(1 - L[0], 1 - L[1], 1 - L[2], 1 - L[3])), na);
      nw = select(moved, nw.mul(1 - L[4]), nw);
      na = select(flooded, na.mul(exp(vec4(F[0], F[1], F[2], F[3]).mul(under.negate()))), na);
      nw = select(flooded, nw.mul(exp(under.mul(-F[4]))), nw);

      // Managed land is kept as meadow at its share (grazed, mown or tilled): no succession.
      const lu = this.landuse.element(i).toVar(), managed = lu.greaterThan(0.5);
      na = select(managed, vec4(0, 0, lu.sub(1), 0), na);
      nw = select(managed, float(0), nw);
      // Nothing perennial grows on a stream's bed (decision 111).
      [na, nw] = capped(na, nw, coverCap(i));
      this.cover[1 - s].element(i).assign(na);
      this.coverW[1 - s].element(i).assign(nw);
      E.element(i).x.assign(max(since, 0));
    }));
    };

    // Start from suitability: each cell's most suited community at its suitability (generated and
    // bare-free starts; part 4 starts real scenes from NLCD).
    this.k.fromSuit = [0, 1].map((s) => perCell((i) => {
      const st = S.element(i), sw = E.element(i).z;
      const m = max(max(max(st.x, st.y), max(st.z, st.w)), sw);
      const pick = (v) => select(v.greaterThanEqual(m).and(m.greaterThan(0)), v, float(0));
      this.cover[s].element(i).assign(vec4(pick(st.x), pick(st.y), pick(st.z), pick(st.w)));
      this.coverW[s].element(i).assign(pick(sw));
    }));
    // 6. What the cover does to the water and the ground: water.surface, the cover-weighted mean of
    // each community's value with bare ground for the rest (cover is always in buffer 0 between
    // steps). Neutral, (1, n, n, 1), with feedbacks off.
    // Saturation excess: where the water under the ground has filled it to the surface (its
    // storage deficit gone, model/subsurface.js; decision 81), the soil takes no more rain and it
    // runs off: the variable source areas found at Coweeta (Hewlett and Hibbert 1967), in hollows
    // and valley floors fed by water moving downslope under the surface. Runs after every bucket
    // update. (Before decision 81, TOPMODEL's deficit from the bucket and the wetness index.)
    const SF = this.water.surface, SD = this.subsurface.deficit;
    this.k.effects = perCell((i) => {
      const open = smoothstep(0, C.ECO_SATURATION_SMOOTH_M, this.subsurface.saturationAt(i, SD.element(i).x));
      const ca = this.cover[0].element(i).toVar(), cw = this.coverW[0].element(i).toVar();
      const bare = max(float(1).sub(ca.x.add(ca.y).add(ca.z).add(ca.w).add(cw)), 0).toVar();
      const mean = (v) => ca.x.mul(v[0]).add(ca.y.mul(v[1])).add(ca.z.mul(v[2])).add(ca.w.mul(v[3])).add(cw.mul(v[4])).add(bare.mul(v[5]));
      const ksat = mean(C.ECO_KSAT_MM_PER_H).div(C.INFILTRATION_DEFAULT_MM_PER_H).mul(open);
      const tauc = mean(C.ECO_TAUC_PA).div(C.CRITICAL_SHEAR_PA);
      const on = this.u.act.greaterThan(0.5);
      const n0 = C.MANNING_N_S_PER_M_1_3;
      SF.element(i).assign(select(on, vec4(ksat, mean(C.ECO_N_SHEET), mean(C.ECO_N_DEEP), tauc), vec4(1, n0, n0, 1)));
      this.longTerm.kMult.element(i).assign(select(on, mean(C.ECO_LT_KSED_MULT), float(1)));
      // Rain splash (decision 70): each community's exposure, the share of open rain and the drip
      // energy reaching bare ground, as cover-weighted means.
      const openShare = C.SPLASH_CC.map((cc, k) => (1 - cc) * (1 - C.SPLASH_GC[k]));
      const drip = C.SPLASH_CC.map((cc, k) => cc * Math.max(15.8 * Math.sqrt(C.SPLASH_PH_M[k]) - 5.87, 0) * (1 - C.SPLASH_GC[k]));
      this.longTerm.erosion.splashCover.element(i).assign(select(on, vec2(mean(openShare), mean(drip)), vec2(0, 0)));
      // Water on the ground under a canopy loses little to open-water evaporation: the canopy's ET is
      // the bucket's (decision 81). Its share is the open sky, 1 - canopy cover (SPLASH_CC, Morgan 2001's
      // canopy cover, as for splash), cover-weighted with bare ground open.
      this.water.sources.element(i).z.assign(select(on, mean(C.SPLASH_CC.map((cc) => 1 - cc)), float(1)));
    });
    // How far plants hold the ground against flowing water, for Erosion.setDetachment: each
    // community's ground cover, litter and stems (SPLASH_GC), over the full forest's; bare 0, grass 0.92.
    // Developed land gets 2 + its paved share, open water 4 (Erosion.groundOf reads them; decision 145).
    const HELD = this.longTerm.erosion.stream, full = Math.max(...C.SPLASH_GC);
    this.k.rooted = perCell((i) => {
      const ca = this.cover[0].element(i).toVar(), g = C.SPLASH_GC.map((v) => v / full);
      const held = ca.x.mul(g[0]).add(ca.y.mul(g[1])).add(ca.z.mul(g[2])).add(ca.w.mul(g[3])).add(this.coverW[0].element(i).mul(g[4]));
      const lu = this.landuse.element(i).toVar(), near = 0.02;   // a class's share, within single precision and no other class's
      let ground = min(held, 1);
      for (const [c, paved] of Object.entries(C.PAVED_SHARE)) ground = select(lu.sub(1 + C.ECO_MANAGED_MEADOW[c]).abs().lessThan(near), float(2 + paved), ground);
      ground = select(lu.lessThan(-0.5), float(4), ground);
      HELD.element(i).y.assign(select(this.u.act.greaterThan(0.5), ground, float(1)));
    });
    // 7. The plant brush, at the terrain's pick (a soft disc of the terrain brush's radius):
    // mode 0 plants community brushQ (natural land), 1 clears (bare, natural: it grows back), 2 keeps
    // as pasture (managed meadow), 3 lets go wild (natural, cover unchanged). Clearing and planting
    // count as disturbance (years since back to 0).
    const pick = t.pick.element(0), tu = t.u;
    this.k.brush = perCell((i, x, y) => {
      const d = vec2(float(x).add(0.5), float(y).add(0.5)).mul(dx).sub(pick.xz).length();
      const wgt = select(d.lessThan(tu.radius).and(pick.w.greaterThan(0.5)), cos(d.div(tu.radius).mul(Math.PI)).mul(0.5).add(0.5), float(0)).toVar();
      const m = u.brushMode, q = u.brushQ;
      const a = this.cover[0].element(i).toVar(), cwv = this.coverW[0].element(i).toVar();
      const onehot = vec4(select(q.equal(0), float(1), float(0)), select(q.equal(1), float(1), float(0)), select(q.equal(2), float(1), float(0)), select(q.equal(3), float(1), float(0)));
      const targetA = select(m.equal(0), onehot, select(m.equal(1), vec4(0), select(m.equal(2), vec4(0, 0, 1, 0), a)));
      const targetW = select(m.equal(0), select(q.equal(4), float(1), float(0)), select(m.equal(3), cwv, float(0)));
      const f = wgt.mul(u.brushAmount);
      this.cover[0].element(i).assign(mix(a, targetA, f));
      this.coverW[0].element(i).assign(mix(cwv, targetW, f));
      const setLand = wgt.greaterThan(C.ECO_BRUSH_LANDUSE_AT);
      this.landuse.element(i).assign(select(setLand, select(m.equal(2), float(2), float(0)), this.landuse.element(i)));
      E.element(i).x.assign(select(setLand.and(m.lessThan(2)), float(0), E.element(i).x));
    });
    // 8. For the plant overlays (drawn by the view): x best-suited community + its suitability x 0.99
    // (index in the whole part; -1 if none suits), y soil-moisture bucket fullness x 0.999 + 100 x
    // how near the surface the water under the ground stands (whole hundredths of the plants'
    // wetness from it, 0..100; 200 where the ground is full; decision 82), z heat load 0..1, w land
    // use (0 natural, 1 + f managed).
    this.overlayData = instancedArray(total, 'vec4');
    this.k.overlay = perCell((i, x, y) => {
      const st = S.element(i), sw = E.element(i).z;
      const m = max(max(max(st.x, st.y), max(st.z, st.w)), sw);
      const best = select(m.lessThan(0.05), float(-1), select(st.x.equal(m), float(0), select(st.y.equal(m), float(1), select(st.z.equal(m), float(2), select(st.w.equal(m), float(3), float(4))))));
      const d = DF.element(i).x;
      const under = select(this.subsurface.saturationAt(i, d).lessThanEqual(0), float(200), smoothstep(C.ECO_TWI_RANGE[0], C.ECO_TWI_RANGE[1], this.subsurface.indexAt(i, d)).mul(100).floor());
      this.overlayData.element(i).assign(vec4(best.add(m.mul(0.99)), under.add(clamp(B.element(i).x.div(C.ECO_BUCKET_M), 0, 1).mul(0.999)), slopeHeat(x, y).heat, this.landuse.element(i)));
    });
    this.k.undoSave = perCell((i) => {
      this.undoCover.element(i).assign(this.cover[0].element(i)); this.undoW.element(i).assign(this.coverW[0].element(i));
      this.undoLand.element(i).assign(vec2(this.landuse.element(i), E.element(i).x));
    });
    this.k.undoLoad = perCell((i) => {
      this.cover[0].element(i).assign(this.undoCover.element(i)); this.coverW[0].element(i).assign(this.undoW.element(i));
      const l = this.undoLand.element(i);
      this.landuse.element(i).assign(l.x); E.element(i).x.assign(l.y);
    });
    // At a start (from land cover, suitability or a spun-up state): nothing perennial on a stream's
    // bed, and no trees or meadow where water stands deeper than ECO_FLOOD_M (wetland plants live in
    // it). A spun-up start's water has stood through its dry weeks: a pool, not a passing flood
    // (decision 111).
    this.k.offChannels = perCell((i) => {
      const a = this.cover[0].element(i).toVar(), cw = this.coverW[0].element(i).toVar();
      const pool = D.element(i).greaterThan(C.ECO_FLOOD_M);
      const [na, nw] = capped(select(pool, vec4(0), a), cw, coverCap(i));
      this.cover[0].element(i).assign(na); this.coverW[0].element(i).assign(nw);
    });
    this.k.clearLanduse = perCell((i) => { this.landuse.element(i).assign(0); });
    this.k.touchLanduse = Fn(() => { this.suit.element(0).x.assign(this.landuse.element(0)); })().compute(1);
    this.k.touchState = Fn(() => { this.suit.element(0).assign(this.cover[0].element(0).add(vec4(this.coverW[0].element(0), this.landuse.element(0), B.element(0).x, E.element(0).x))); })().compute(1);
    this.k.touchCover = Fn(() => { this.suit.element(0).assign(this.cover[0].element(0).add(vec4(this.coverW[0].element(0)))); })().compute(1);
    this.k.setCover = perCell((i) => { this.cover[0].element(i).assign(u.setA); this.coverW[0].element(i).assign(u.setW); });
    this.k.bare = [0, 1].map((s) => perCell((i) => { this.cover[s].element(i).assign(vec4(0)); this.coverW[s].element(i).assign(0); }));
    this.k.reset = perCell((i, x, y) => {
      E.element(i).assign(vec4(C.ECO_START_SINCE_YR, ground(i), 0, 0));
      B.element(i).assign(vec2(C.ECO_BUCKET_M * C.ECO_FIELD_CAPACITY, WL.element(i).y));
      LG.element(i).assign(vec4(0));
    });
  }

  get coverNode() { return this.cover[this.side]; }
  // Plants act on the water and the ground (stage 1's checks of the bare physics switch this off).
  setFeedbacks(on) { this.u.act.value = on ? 1 : 0; this.renderer.compute([this.k.effects, this.k.rooted]); }
  get feedbacks() { return this.u.act.value > 0.5; }
  // Read-only views for the terrain's shader (always buffer 0; see grow).
  drawNodes() { const n = this.terrain.cellCount; return { cover: storage(this.cover[0].value, 'vec4', n).toReadOnly(), wetland: storage(this.coverW[0].value, 'float', n).toReadOnly() }; }
  get coverWNode() { return this.coverW[this.side]; }

  // The same cover everywhere, fractions in the order of COMMUNITIES (for checks and plot studies).
  setUniformCover(f) {
    if (this.side !== 0) throw new Error('Ecology.setUniformCover: cover is not in buffer 0');
    this.u.setA.value.set(f[0], f[1], f[2], f[3]); this.u.setW.value = f[4];
    this.renderer.compute([this.k.setCover, this.k.effects, this.k.rooted]);
  }

  // Start from a land cover map (NLCD class codes, one byte per cell): suitability first (it splits
  // NLCD's forest between cove and oak-pine), then the cover from ECO_NLCD_COVER, uploaded.
  async startFromLandcover(codes) {
    const n = this.terrain.cellCount;
    if (codes.length !== n) throw new Error(`Ecology.startFromLandcover: ${codes.length} classes for ${n} cells`);
    if (this.side !== 0) throw new Error('Ecology.startFromLandcover: cover is not in buffer 0');
    this.u.years.value = 0;
    this.renderer.compute(this.k.env);
    const S = await this._read(this.suit);
    const a = new Float32Array(4 * n), w = new Float32Array(n);
    const unknown = new Set();
    for (let i = 0; i < n; i++) {
      const m = C.ECO_NLCD_COVER[codes[i]];
      if (m === undefined) { unknown.add(codes[i]); continue; }
      if (m === 'forest') {
        // NLCD's forest is cove, oak-pine or streamside woods, by their suitability here.
        const sc = S[4 * i], so = S[4 * i + 1], sr = S[4 * i + 3], t = sc + so + sr;
        if (t > 1e-6) { a[4 * i] = sc / t; a[4 * i + 1] = so / t; a[4 * i + 3] = sr / t; } else a[4 * i + 1] = 1;
      } else { for (let k = 0; k < 4; k++) a[4 * i + k] = m[k]; w[i] = m[4]; }
    }
    if (unknown.size) throw new Error(`Ecology.startFromLandcover: unknown land cover classes ${[...unknown].join(', ')}`);
    // Upload (three.js sends a changed buffer when a kernel next uses it: use it now).
    const A = this.cover[0].value, W = this.coverW[0].value;
    A.array.set(a); A.needsUpdate = true; W.array.set(w); W.needsUpdate = true;
    // The suitability buffer is scratch for the touch; recompute it after.
    this.renderer.compute([this.k.touchCover, this.k.offChannels, this.k.env, this.k.effects, this.k.rooted]);
    this.years = 0;
  }

  reset() { this.renderer.compute([this.k.reset, this.k.clearLanduse]); if (this.waterUse.interception) this.renderer.compute(this.k.clearCaught); this.settleWetness(); this.years = 0; this.hasUndo = false; }

  // Land use from NLCD class codes (ECO_MANAGED_MEADOW): managed where listed, natural elsewhere.
  setLanduseFromLandcover(codes) {
    const n = this.terrain.cellCount;
    if (codes.length !== n) throw new Error(`Ecology.setLanduseFromLandcover: ${codes.length} classes for ${n} cells`);
    const L = this.landuse.value, a = new Float32Array(n);
    for (let i = 0; i < n; i++) { const f = C.ECO_MANAGED_MEADOW[codes[i]]; a[i] = f !== undefined ? 1 + f : codes[i] === C.OPEN_WATER_CLASS ? -1 : 0; }
    L.array.set(a); L.needsUpdate = true;
    this.renderer.compute([this.k.touchLanduse, this.k.env, this.k.rooted]);
  }
  // One step of the plant brush, dt seconds. mode: 'plant' (with community 0-4), 'clear', 'pasture', 'wild'.
  applyBrush(mode, community, dt) {
    const modes = { plant: 0, clear: 1, pasture: 2, wild: 3 };
    if (!(mode in modes)) throw new Error(`Ecology: unknown brush mode "${mode}"`);
    if (this.side !== 0) throw new Error('Ecology.applyBrush: cover is not in buffer 0');
    this.u.brushMode.value = modes[mode];
    this.u.brushQ.value = community ?? 0;
    this.u.brushAmount.value = 1 - Math.exp(-this.terrain.brush.strength * C.ECO_BRUSH_RATE * Math.max(0, Math.min(dt, C.BRUSH_MAX_STEP_S)));
    this.terrain.u.radius.value = this.terrain.brush.radius;
    this.renderer.compute([this.k.brush, this.k.effects, this.k.rooted]);
  }
  readLanduse() { return this._read(this.landuse); }
  // Undo for the plant brush: save at the start of a stroke, load to take it back (one step).
  saveUndo() { if (this.side !== 0) throw new Error('Ecology.saveUndo: cover is not in buffer 0'); this.renderer.compute(this.k.undoSave); this.hasUndo = true; }
  undoLast() { if (!this.hasUndo) return false; this.renderer.compute([this.k.undoLoad, this.k.effects, this.k.rooted]); this.hasUndo = false; return true; }
  // The whole plant state, for scene files: cover (4 per cell), wetland, land use, soil bucket (2 per
  // cell), and env (years since disturbance, ground at the last disturbance, wetland suitability,
  // wetness index; 4 per cell); with the lasting wetness on, it and the time under deep water (2 per cell).
  async readState() {
    if (this.side !== 0) throw new Error('Ecology.readState: cover is not in buffer 0');
    const [cover, wetland, landuse, bucket, env] = await Promise.all([this._read(this.cover[0]), this._read(this.coverW[0]), this._read(this.landuse), this._read(this.bucket), this._read(this.env)]);
    return { cover, wetland, landuse, bucket, env, ...(this.lasting.on ? { lasting: await this._read(this.mean) } : {}) };
  }
  // After the water is set at a start (a spun-up state): no plants on streams' beds or in pools (decision 111).
  keepOffChannels() { if (this.side !== 0) throw new Error('Ecology.keepOffChannels: cover is not in buffer 0'); this.renderer.compute([this.k.offChannels, this.k.effects, this.k.rooted]); }
  // The soil buckets' water alone (m a cell; the spun-up start of a shipped scene, open item 13 item 3).
  setBucket(water) {
    const n = this.terrain.cellCount;
    if (water.length !== n) throw new Error(`Ecology.setBucket: ${water.length} values, expected ${n}`);
    const a = this.bucket.value.array; for (let k = 0; k < n; k++) { a[2 * k] = water[k]; a[2 * k + 1] = 0; }
    this.bucket.value.needsUpdate = true;
    this.renderer.compute([this.k.touchState, this.k.effects, this.k.rooted]);
    this.settleWetness();
  }
  setState(s) {
    const n = this.terrain.cellCount;
    const put = (node, a, k, name) => { if (!a || a.length !== k * n) throw new Error(`Ecology.setState: ${name} has ${a?.length} values, expected ${k * n}`); node.value.array.set(a); node.value.needsUpdate = true; };
    put(this.cover[0], s.cover, 4, 'cover'); put(this.coverW[0], s.wetland, 1, 'wetland'); put(this.landuse, s.landuse, 1, 'land use');
    put(this.bucket, s.bucket, 2, 'bucket'); put(this.env, s.env, 4, 'env');
    this.side = 0;
    this.renderer.compute([this.k.touchState, this.k.effects, this.k.rooted]);
    this.settleWetness();
    if (this.lasting.on && s.lasting) { put(this.mean, s.lasting, 2, 'lasting wetness'); this.renderer.compute(this.k.touchMean); this._meanFromFile = !!this.subsurface.relaxing; }
  }
  // Refresh the plant overlays' data (once a frame while one is shown).
  updateOverlay() { this.renderer.compute(this.k.overlay); }
  overlayNode() { return storage(this.overlayData.value, 'vec4', this.terrain.cellCount).toReadOnly(); }
  // Flow routing for the wetness index (the long-term mode's sweeps), then the index itself.
  async refreshWetness() {
    this.u.runoff.value = this.longTerm.u.runoff.value = this.longTerm.erosion.annualRainfallMm * 1e-3;
    this.longTerm.route();
    this.renderer.compute(this.k.twi);
  }
  // Suitability now (no time passes), and cover set from it or cleared.
  // From suitability, the cover then settles for ECO_START_SINCE_YR years so neighbours mix at
  // the edges.
  start({ bare = false } = {}) {
    this.u.years.value = 0;
    this.renderer.compute([this.k.env, (bare ? this.k.bare : this.k.fromSuit)[this.side]]);
    if (!bare) { this.renderer.compute(this.k.offChannels); this.grow(C.ECO_START_SINCE_YR, C.ECO_LT_STEP_YR); this.years = 0; }
    else this.renderer.compute([this.k.effects, this.k.rooted]);
  }
  // After a batch of water steps: the bucket over the water seconds, then `years` of plant change.
  afterWater(seconds, years) {
    this.u.seconds.value = seconds;
    if (this.waterUse.interception) this.u.rainM.value = this.water.u.rain.value * seconds;   // m of rain over the batch where it rains at full strength
    if (this.waterUse.interception) this.renderer.compute([this.k.catch[this.side], this.k.dry[this.side], this.k.bucket[this.side]]);
    else this.renderer.compute(this.k.bucket[this.side]);
    if (this.lasting.on) {   // as often as the ground's water steps: the mean takes days to move
      this._meanS += seconds; this._meanYr += years;
      if (this._meanS >= C.SUB_STEP_S) {
        this.u.follow.value = 1 - Math.exp(-this._meanS / (this.lasting.days * 86400));
        this.u.deepWaterYr.value = this._meanS / C.SECONDS_PER_YEAR; this.u.deepPlantYr.value = this._meanYr;
        this.renderer.compute(this.k.mean); this._meanS = this._meanYr = 0;
      }
    }
    if (years > 0) { this.u.stillWater.value = 0; this.grow(years); this.u.stillWater.value = 1; }
  }
  // Plant change over this many years, in steps of at most maxStep years.
  grow(years, maxStep = C.ECO_MAX_STEP_YR) {
    // An even number of steps, so the current cover is always buffer 0 (the view draws from it).
    const n = 2 * Math.max(1, Math.ceil(years / maxStep / 2));
    this.u.years.value = years / n;
    const b = [];
    for (let k = 0; k < n; k++) { b.push(this.k.env, this.k.grow[this.side]); this.side = 1 - this.side; }
    b.push(this.k.effects, this.k.rooted);
    this.renderer.compute(b);
    this.years += years;
  }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  async readCover() { const [a, w] = await Promise.all([this._read(this.coverNode), this._read(this.coverWNode)]); return { a, w }; }
  readSuitability() { return Promise.all([this._read(this.suit), this._read(this.env)]); }
  readLasting() { return this.lasting.on ? this._read(this.mean) : null; }   // 2 a cell: the mean wetness, years under deep water not yet counted
  readBucket() { return this._read(this.bucket); }
  readLedger() { return this._read(this.ledger); }
  // m a cell: on the leaves, in the litter, nothing, all caught; and dried off each. Null when off.
  async readCaught() { return this.waterUse.interception ? { held: await this._read(this.caught), dried: await this._read(this.dried) } : null; }

  dispose() { for (const b of [...this.cover, ...this.coverW, this.suit, this.env, this.bucket, this.ledger, this.landuse, this.overlayData, this.undoCover, this.undoW, this.undoLand, this.caught, this.dried, this.mean].filter(Boolean)) b.value.dispose?.(); }
}
