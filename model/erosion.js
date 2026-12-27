// Erosion, deposition and slumping, coupled to the water step. All on the GPU.
//
// Each water step, in order (water.setCoupled):
//   water flows (new pipe flows F2)
//   1. transport: sediment moves with the water through the same eight pipes
//   water depths
//   (the water's flux kernel has also written the shear its flow puts on the bed: decision 141)
//   1b. only for the laws on the surface's slope (classic): chanDepth, the depth the flow erodes with
//      in the channel inside the cell
//   2. exchange:  below capacity the flow picks up soil (rock far more slowly), above it drops sediment
//   3. apply:     the bed change of step 2 goes into terrain.change
//   4. slumpOut:  where the ground is steeper than the angle of repose, soil slides to the lower neighbour
//   5. slumpIn:   the slid soil arrives
// and after each batch of water steps (water.step):
//   6. creep:     soil creeps downhill, dz/dt = D laplacian(z), over the ground time that the
//                 batch's rain stands for (see ANNUAL_RAINFALL in constants.js)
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

import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec2, vec4, max, min, select, clamp, sqrt, log, exp, fract, mix } from 'three/tsl';
import * as C from './constants.js';
import { cellOfThread } from './cells.js';
import { PIPES, pipeInside } from './pipes.js';

export class Erosion {
  constructor(renderer, terrain, water) {
    this.renderer = renderer;
    this.terrain = terrain;
    this.water = water;
    const n = terrain.cellCount;
    this.sed = instancedArray(n, 'float');      // m, suspended sediment
    this.sed2 = instancedArray(n, 'float');     // m, after transport, before exchange
    this.step = instancedArray(n, 'vec2');      // x: m, this step's bed change from exchange; before it, x the shear on the bed of the channel inside the cell and y on the ground (Pa; model/water.js, makeFlux), or for the laws on the surface's slope the depth the flow erodes with and the overbank depth (chanDepth)
    this.slump = instancedArray(n, 'vec4');     // m, soil sliding to W, E, N, S this step
    this.ledger = instancedArray(n, 'float');   // m, sediment carried out through an edge, since the last reset
    this.creepFlow = instancedArray(2 * n, 'vec4');   // m, soil creeping to each of the 8 neighbours this creep step (axis, diagonal)
    this.creepAcc = instancedArray(n, 'float');       // m, creep collected but not yet moved into the ground
    this.stream = instancedArray(n, 'vec2');          // x: 1 where a stream runs by its drainage area (the channel writes it, model/channel.js setStreams), else 0: there the channel's bed has its own critical shear (decision 142). y: how far the ground is held by plants, 0 bare to 1 full forest, 2 + the paved share on developed land, 4 in open water (model/ecology.js, the rooted kernel; groundOf)
    this.splashCover = instancedArray(n, 'vec2');     // the ground's exposure to splash (decision 70), written by the plants: x the share of open rain on bare ground, (1 - CC)(1 - GC); y drip energy on bare ground, CC KE_drip (1 - GC), J/m^2 per mm of rain. (0, 0) when plants do not act: no splash, as stage 1
    this.u = { morph: uniform(C.MORPH_FACTOR_DEFAULT), kappa: uniform(0), flushAt: uniform(C.CREEP_FLUSH_M), capCoeff: uniform(C.CAPACITY_COEFF_S_PER_M),
      law: uniform(C.CAPACITY_LAW), tauC: uniform(C.CRITICAL_SHEAR_PA), tauBed: uniform(C.STREAM_BED_CRITICAL_SHEAR_PA), kT: uniform(C.SHEAR_TRANSPORT_COEFF),
      detach: uniform(1), lnKrRooted: uniform(Math.log(C.RILL_ERODIBILITY_ROOTED_S_PER_M)), lnKrBare: uniform(Math.log(C.RILL_ERODIBILITY_BARE_S_PER_M)),   // setDetachment
      shearBound: uniform(1),   // the friction shear is held to this many times the steepest wet slope's; 1 always, other values only to test what the bound does (decision 141)
      speedup: uniform(C.NATURE_SPEEDUP_DEFAULT), splashSeconds: uniform(0) };
    this.creepD = C.CREEP_DIFFUSIVITY_M2_PER_YR;    // m^2/yr
    this.annualRainfallMm = C.ANNUAL_RAINFALL_DEFAULT_MM;
    this.years = 0;                                 // ground time since the last reset
    this.rainM = 0;                                 // m of rain since the last reset
    this.enabled = false;
    this.fusedApply = true;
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
      const { i, x, y } = cellOfThread(N);   // in blocks of cells (model/cells.js)
      If(i.lessThan(total), () => body(i, x, y));
    })().compute(total, wg);
    const conc = (k) => { const d = D.element(k); return select(d.greaterThan(1e-6), S.element(k).div(d), float(0)); };

    this.k = {};

    // 1b. The channel inside the cell (model/channel.js; docs/PLAN-SUBGRID-CHANNEL.md, part 4; Brad's
    // answer 6: "the shear from the channel's depth, the bed change spread over the cell"). In a
    // channel cell the water stands in the channel first, w wide with its bed hb deep (model/water.js,
    // A10, A13): its depth there is h_c = d dx / w below bankfull, hb + (d - w hb / dx) above, and
    // beside it the floodplain carries the overbank depth d - w hb / dx (0 below bankfull). The
    // exchange has no room for the channel field (it reads 8 storage buffers, WebGPU's limit), so
    // this kernel writes (h_c, overbank) into dZ, which the exchange reads before it writes the bed
    // change there. Off the channels (or with no bed below the ground) both are the cell's depth.
    const CH = w.channel;
    this.k.chanDepth = perCell((i) => {
      const f = CH.element(i).toVar(), d = D.element(i).toVar();
      const on = fract(f.y.mul(0.5)).greaterThan(0.25).and(f.z.greaterThan(0)).and(f.w.greaterThan(0));
      const wc = max(f.z, 1e-3), full = wc.mul(f.w).div(dx).toVar();
      const hc = select(d.lessThanEqual(full), d.mul(dx).div(wc), f.w.add(d.sub(full)));
      dZ.element(i).assign(select(on, vec2(hc, max(d.sub(full), 0)), vec2(d, d)));
    });

    // 1. Transport with the water (reads the old depths; the depth kernel runs after this).
    // Built for either flow buffer holding the new flows (decision 76).
    const makeTransport = (F2) => perCell((i, x, y) => {
      const c = conc(i), ownA = F2.element(i.mul(2)), ownD = F2.element(i.mul(2).add(1));
      let fin = float(0), fout = float(0), edgeOut = float(0);
      for (const p of PIPES) {
        const own = (p.buf === 'A' ? ownA : ownD)[p.c];
        const back = pipeInside(PIPES[p.opp], x, y, N).inside;
        const k = idx(x.sub(p.ox), y.sub(p.oy));
        fin = fin.add(select(back, F2.element(k.mul(2).add(p.buf === 'A' ? 0 : 1))[p.c].mul(conc(k)), float(0)));
        fout = fout.add(own);
        edgeOut = edgeOut.add(select(pipeInside(p, x, y, N).inside, float(0), own));
      }
      S2.element(i).assign(max(S.element(i).add(fin.sub(fout.mul(c)).mul(dt / area)), 0));
      LG.element(i).addAssign(edgeOut.mul(c).mul(dt / area));
    });
    this.k.transport = makeTransport(F2); this.k.transportA = makeTransport(w.flux);

    // 2. Exchange with the bed (reads the new depths and speeds). Built twice: 'exchange' for the laws
    // that work from the surface's slope (classic, and the shear law before decision 141, kept for
    // before-and-after runs), 'exchangeFelt' for the shear law, from the shear the flux kernel wrote.
    const slopeCapacity = (i, x, y) => {
      const d = D.element(i), vv = V.element(i).toVar(), speed = vv.xy.length();
      // Slope of the water surface, not of the bed: in a pool the surface is flat, so a pool
      // fills in instead of digging itself deeper (with the bed slope, pits ran away).
      // A dry neighbour has no water surface: it counts as level with this cell's (otherwise a
      // lake's shore would read the dry bank's height as a steep water surface).
      const own = ground(i).add(d).toVar();
      const eta = (k) => select(D.element(k).greaterThan(C.EROSION_MIN_DEPTH_M), ground(k).add(D.element(k)), own);
      const gx = eta(idx(x.add(1), y)).sub(eta(idx(x.sub(1), y))).div(2 * dx);
      const gz = eta(idx(x, y.add(1))).sub(eta(idx(x, y.sub(1)))).div(2 * dx);
      const g = sqrt(gx.mul(gx).add(gz.mul(gz)));
      const sinA = max(g.div(sqrt(g.mul(g).add(1))), C.CAPACITY_MIN_SIN_SLOPE);
      // Capacity, two laws (switch u.law; the third, the shear law, is feltCapacity below):
      // 0: concentration = coeff x speed x sin(slope), times min(depth, 1 m) (Mei et al. 2007; Stava et al. 2008)
      // 2: excess shear stress on the surface's slope. tau = rho g h S on the water-surface slope; sediment flux per unit
      //    width the flow can carry q_s = K_t (tau - tau_c)^1.5 (the Meyer-Peter and Mueller 1948
      //    form), held in the water as q_s / speed (m of sediment per cell area).
      // In the channel inside the cell (1b): the shear on the channel's bed from its own depth h_c,
      // on the floodplain beside it from the overbank depth; the capacity is each one's per unit width
      // over its share of the cell's width (share = w / dx = (d - overbank) / (h_c - overbank)), so
      // the bed change, per cell area as before, is spread over the cell (the channel's incision is
      // not tracked on its own). The speed is the cell's, which in a channel cell below bankfull is the
      // channel's (its flow over w h_c = d dx). The surface's slope is the cells' (ground + d): along a
      // channel of one bed depth it is the channel surface's. Off the channels hc = ob = d and share
      // 1, so the result is as before, bit for bit.
      const hv = dZ.element(i).toVar(), hc = hv.x, ob = hv.y, inCh = hc.greaterThan(ob);
      const share = select(inCh, d.sub(ob).div(max(hc.sub(ob), 1e-9)), float(1)).toVar();
      const cCap = min(speed.mul(sinA).mul(this.u.capCoeff), C.CAPACITY_MAX_CONCENTRATION);
      const capMei = cCap.mul(min(hc, C.CAPACITY_DEPTH_LIMIT_M).mul(share).add(min(ob, C.CAPACITY_DEPTH_LIMIT_M).mul(float(1).sub(share))));
      const rhoG = C.WATER_DENSITY_KG_PER_M3 * C.GRAVITY_M_PER_S2;
      const qsAt = (h) => { const excess = max(h.mul(g).mul(rhoG).sub(this.u.tauC.mul(vv.z)), 0); return excess.mul(excess.sqrt()).mul(this.u.kT); };   // tau_c raised or lowered by plants' roots (water.surface.w, passed on in the velocity buffer)
      const qs = qsAt(hc).mul(share).add(qsAt(ob).mul(float(1).sub(share)));
      const capShear = min(qs.div(max(speed, C.SHEAR_CAPACITY_MIN_SPEED_M_PER_S)), d.mul(C.CAPACITY_MAX_CONCENTRATION));
      // "Faster than nature" multiplies the capacity (capped like the rest at CAPACITY_MAX_CONCENTRATION x depth).
      const capLaw = select(this.u.law.greaterThan(0.5), capShear, capMei).mul(this.u.speedup);
      const cap = select(hc.greaterThan(C.EROSION_MIN_DEPTH_M), min(capLaw, d.mul(C.CAPACITY_MAX_CONCENTRATION)), float(0));
      return { cap };
    };
    // The shear law (law 1, the default; decision 141): the same excess shear and capacity, with the
    // shear from the friction the flow itself felt (model/water.js, makeFlux with SH; in dZ until this
    // kernel writes the bed change there): x on the bed of the channel inside the cell, over its share
    // w / dx of the cell's width, y on the ground (beside the channel, or all of it off the channels).
    // The surface's slope read a rain-wet bank as water standing higher, so a deep still pool under a
    // valley wall was cut by the wall's slope times its own depth (open item 52).
    // On a stream (drainage area from CHANNEL_HEAD_AREA_M2) the channel's bed has the critical shear of its
    // stones, the same at every cell size (decision 142); the ground beside it, and the threads of storm
    // water above the streams' heads, the plants'.
    const ST = this.stream;
    // What kind of ground a cell is, from stream.y: water (a pond's or lake's bed), how much of it is not paved, how
    // far it is held, and its critical shear, given the plants' own. Developed land resists as grass where it is not paved.
    const GRASS = 2;   // the meadow's place in the plants' tables
    const groundOf = (y, plantsTau) => {
      const water = y.greaterThan(3.5), built = y.greaterThan(1.5).and(water.not());
      return { water, built, open: select(built, float(3).sub(y), float(1)), held: select(built, C.SPLASH_GC[GRASS] / Math.max(...C.SPLASH_GC), min(y, 1)),
        tauC: select(water, this.u.tauBed, select(built, this.u.tauC.mul(C.ECO_TAUC_PA[GRASS] / C.CRITICAL_SHEAR_PA), plantsTau)) };
    };
    const feltCapacity = (i) => {
      const d = D.element(i), vv = V.element(i).toVar(), speed = vv.xy.length(), f = CH.element(i).toVar(), tau = dZ.element(i).toVar();
      const on = f.y.greaterThan(0.5).and(fract(f.y.mul(0.5)).greaterThan(0.25)), share = select(on, min(f.z.div(dx), 1), float(0)).toVar();
      const qsOf = (t, tc) => { const excess = max(t.sub(tc), 0); return excess.mul(excess.sqrt()).mul(this.u.kT); };
      const st = ST.element(i).toVar(), stream = st.x.greaterThan(0.5).toVar(), kind = groundOf(st.y, this.u.tauC.mul(vv.z)), plants = kind.tauC.toVar();
      const qsIn = qsOf(tau.x, select(stream, this.u.tauBed, plants)).mul(share).toVar();
      const qs = qsIn.add(qsOf(tau.y, plants).mul(float(1).sub(share))).toVar();
      // What the flow can loosen this step outside a stream's bed (m), and the stream bed's share of the capacity.
      const over = select(stream, float(0), max(tau.x.sub(plants), 0).mul(share)).add(max(tau.y.sub(plants), 0).mul(float(1).sub(share)));
      const loosen = exp(mix(this.u.lnKrBare, this.u.lnKrRooted, kind.held)).mul(over).mul(dt / C.SOIL_BULK_DENSITY_KG_PER_M3).mul(this.u.speedup);
      const bedShare = select(kind.water, float(1), select(stream, qsIn.div(max(qs, 1e-30)), float(0)));   // open water has a bed all over
      const capLaw = min(qs.div(max(speed, C.SHEAR_CAPACITY_MIN_SPEED_M_PER_S)), d.mul(C.CAPACITY_MAX_CONCENTRATION)).mul(this.u.speedup);
      // In a channel cell the water stands w wide, so its depth there is d dx / w or more.
      const hc = select(on, d.div(max(share, 1e-6)), d);
      return { cap: select(hc.greaterThan(C.EROSION_MIN_DEPTH_M), min(capLaw, d.mul(C.CAPACITY_MAX_CONCENTRATION)), float(0)), loosen, bedShare, open: kind.open };
    };
    // Pick-up asked for (m), as its part from a stream's bed and from the rest. With setDetachment on, the rest
    // is no more than the flow can loosen, and nothing from under a paved share; the stream's bed is loose stones and has no such limit.
    this.pickParts = (i, want, { loosen, bedShare, open }) => { const bed = want.mul(bedShare).toVar(), rest = want.sub(bed); return { bed, rest: select(this.u.detach.greaterThan(0.5), min(rest, loosen).mul(open), rest) }; };
    this.feltCapacity = feltCapacity;
    const makeExchange = (capacity) => perCell((i, x, y) => {
      const law = capacity(i, x, y), cap = law.cap;
      const s = S2.element(i), soil = T.element(i);
      const want = cap.sub(s).mul(C.EROSION_RATE_PER_S * dt);                       // > 0: pick up
      const parts = law.loosen ? this.pickParts(i, max(want, 0), law) : null;
      const pick = (parts ? select(this.u.detach.greaterThan(0.5), parts.bed.add(parts.rest), max(want, 0)) : max(want, 0)).toVar();
      const eSoil = min(pick, soil.div(M));
      const eRock = pick.sub(eSoil).mul(C.ROCK_ERODIBILITY);
      const dep = min(s, max(s.sub(cap), 0).mul(C.DEPOSITION_RATE_PER_S * dt));      // > 0: drop
      // Cells on an open edge are the outlet and hold their height (a fixed base level, as
      // fixed-value boundary nodes in Landlab); sediment still passes out through them.
      const o = w.openU;
      const outlet = x.equal(0).and(o.w.greaterThan(0.5)).or(x.equal(N - 1).and(o.e.greaterThan(0.5)))
        .or(y.equal(0).and(o.n.greaterThan(0.5))).or(y.equal(N - 1).and(o.s.greaterThan(0.5)));
      const e = select(outlet, float(0), select(want.greaterThan(0), eSoil.add(eRock), dep.negate()));
      S.element(i).assign(s.add(e));
      dZ.element(i).assign(vec2(e.mul(M).negate(), 0));
      T.element(i).assign(select(outlet, soil, max(soil.sub(eSoil.mul(M)).add(select(want.greaterThan(0), float(0), dep.mul(M))), 0)));
    });
    this.k.exchange = makeExchange(slopeCapacity);
    this.k.exchangeFelt = makeExchange(feltCapacity);
    this.shearFlux = w.makeShearFlux(dZ, this.u.shearBound);

    // 3. Apply the exchange to the bed.
    this.k.apply = perCell((i) => { Z.element(i).addAssign(dZ.element(i).x); });

    // 4-5. Slumping. Loose soil slides to any neighbour more than tan(repose) x dx lower; any
    // ground, rock included, fails where it is steeper than the rock failure angle, and what
    // falls lands as loose soil (talus). Bed volume is moved, never made or lost.
    const dropSoil = Math.tan(C.REPOSE_ANGLE_DEG * Math.PI / 180) * dx;
    const dropRock = Math.tan(C.ROCK_FAILURE_ANGLE_DEG * Math.PI / 180) * dx;
    // Built two ways (open item 29): 'apply' folds step 3 in, so the bed's change from the exchange
    // (dZ) is added as the slumping reads and writes the ground, in the same order as before, so
    // the result is the same bit for bit (check 64) with one kernel fewer each step; without it
    // (slumping alone, with no water) dZ is not read.
    const makeSlump = (apply) => {
      const gr = apply ? (k) => t.height.element(k).add(Z.element(k).add(dZ.element(k).x)) : ground;
      const slumpOut = perCell((i, x, y) => {
        const g = gr(i), soil = T.element(i);
        const over = (nx, ny, inside, drop) => select(inside, max(g.sub(gr(idx(nx, ny))).sub(drop), 0).mul(0.5 * C.SLUMP_RATE), float(0));
        const sW = over(x.sub(1), y, x.greaterThan(0), dropSoil), sE = over(x.add(1), y, x.lessThan(N - 1), dropSoil);
        const sN = over(x, y.sub(1), y.greaterThan(0), dropSoil), sS = over(x, y.add(1), y.lessThan(N - 1), dropSoil);
        const sum = sW.add(sE).add(sN).add(sS);
        const k = select(sum.greaterThan(soil), soil.div(max(sum, 1e-30)), float(1));   // soil slides only as far as there is soil
        const rW = over(x.sub(1), y, x.greaterThan(0), dropRock), rE = over(x.add(1), y, x.lessThan(N - 1), dropRock);
        const rN = over(x, y.sub(1), y.greaterThan(0), dropRock), rS = over(x, y.add(1), y.lessThan(N - 1), dropRock);
        SL.element(i).assign(max(vec4(sW, sE, sN, sS).mul(k), vec4(rW, rE, rN, rS)));
      });
      const slumpIn = perCell((i, x, y) => {
        const own = SL.element(i);
        const inW = select(x.greaterThan(0), SL.element(idx(x.sub(1), y)).y, float(0));
        const inE = select(x.lessThan(N - 1), SL.element(idx(x.add(1), y)).x, float(0));
        const inN = select(y.greaterThan(0), SL.element(idx(x, y.sub(1))).w, float(0));
        const inS = select(y.lessThan(N - 1), SL.element(idx(x, y.add(1))).z, float(0));
        const fin = inW.add(inE).add(inN).add(inS), fout = own.x.add(own.y).add(own.z).add(own.w);
        const z = apply ? Z.element(i).add(dZ.element(i).x) : Z.element(i);
        Z.element(i).assign(z.add(fin.sub(fout)));
        T.element(i).assign(max(T.element(i).sub(fout), 0).add(fin));   // what leaves takes soil first; what arrives is loose
      });
      return [slumpOut, slumpIn];
    };
    [this.k.slumpOut, this.k.slumpIn] = makeSlump(false);
    [this.k.slumpOutApply, this.k.slumpInApply] = makeSlump(true);

    // 6. Creep. Each cell sends soil to every lower neighbour, D w (z_i - z_j) / dx^2 dt with
    // w = 4/6 (axis) or 1/6 (diagonal), which adds up to D times the 9-point Laplacian; no more
    // than the soil it has. kappa = D dt / dx^2. Amounts collect in creepAcc (see CREEP_FLUSH_M).
    const CF = this.creepFlow, CA = this.creepAcc, kappa = this.u.kappa;
    const gc = (k) => ground(k).add(CA.element(k));
    this.k.creepOut = perCell((i, x, y) => {
      const z = gc(i).toVar();
      const out = PIPES.map((p) => {
        const { inside } = pipeInside(p, x, y, N);
        const wt = p.diag ? 1 / 6 : 4 / 6;
        return select(inside, max(z.sub(gc(idx(x.add(p.ox), y.add(p.oy)))), 0).mul(kappa).mul(wt), float(0)).toVar();
      });
      const sum = out.reduce((a, q) => a.add(q)).toVar();
      const have = max(T.element(i).add(CA.element(i)), 0);
      const k = select(sum.greaterThan(have), have.div(max(sum, 1e-30)), float(1));
      CF.element(i.mul(2)).assign(vec4(out[0], out[1], out[2], out[3]).mul(k));
      CF.element(i.mul(2).add(1)).assign(vec4(out[4], out[5], out[6], out[7]).mul(k));
    });
    this.k.creepIn = perCell((i, x, y) => {
      const ownA = CF.element(i.mul(2)), ownD = CF.element(i.mul(2).add(1));
      let fin = float(0);
      for (const p of PIPES) {
        // Soil arriving from the neighbour on side p, through its pipe pointing back here.
        const q = PIPES[p.opp];
        const from = idx(x.add(p.ox), y.add(p.oy)).mul(2).add(q.buf === 'A' ? 0 : 1);
        fin = fin.add(select(pipeInside(p, x, y, N).inside, CF.element(from)[q.c], float(0)));
      }
      const fout = ownA.x.add(ownA.y).add(ownA.z).add(ownA.w).add(ownD.x).add(ownD.y).add(ownD.z).add(ownD.w);
      CA.element(i).addAssign(fin.sub(fout));
    });
    this.k.creepFlush = perCell((i) => {
      const a = CA.element(i).toVar();
      If(a.abs().greaterThanEqual(this.u.flushAt), () => {
        Z.element(i).addAssign(a);
        T.element(i).assign(max(T.element(i).add(a), 0));
        CA.element(i).assign(0);
      });
    });

    // 7. Rain splash (decision 70): soil knocked loose by the drops goes into the water where there
    // is water over the ground (where there is none it lands nearby, for no net change), once per
    // batch of water steps (u.splashSeconds of water). Transport and deposition then carry it or
    // drop it like any other suspended sediment.
    const SC = this.splashCover, SO = w.sources;
    this.k.splash = perCell((i, x, y) => {
      // On developed land what is not paved splashes as grass; under open water nothing does (decision 145).
      const d = D.element(i), soil = T.element(i), kind = groundOf(ST.element(i).y.toVar(), float(0)), bare = 1 - C.SPLASH_GC[GRASS];
      const grass = vec2((1 - C.SPLASH_CC[GRASS]) * bare, C.SPLASH_CC[GRASS] * Math.max(15.8 * Math.sqrt(C.SPLASH_PH_M[GRASS]) - 5.87, 0) * bare);
      const sc = select(kind.water, vec2(0), select(kind.built, grass.mul(kind.open), SC.element(i))).toVar();
      const rate = w.u.rain.mul(SO.element(i).x);                                  // m/s of rain
      const iMmH = min(rate.mul(3.6e6), C.SPLASH_KE_MAX_I_MM_PER_H);
      const keOpen = max(log(max(iMmH, 1e-6)).mul(C.SPLASH_KE_B / Math.LN10).add(C.SPLASH_KE_A), 0);   // J/m^2/mm
      const kePerMm = sc.x.mul(keOpen).add(sc.y);
      const mm = rate.mul(1000).mul(this.u.splashSeconds);                               // mm of rain in the batch
      const kg = kePerMm.mul(mm).mul(C.SPLASH_K_G_PER_J * 1e-3).mul(exp(d.mul(-1000 * C.SPLASH_WATER_DECAY_PER_MM)));
      const o = w.openU;
      const outlet = x.equal(0).and(o.w.greaterThan(0.5)).or(x.equal(N - 1).and(o.e.greaterThan(0.5)))
        .or(y.equal(0).and(o.n.greaterThan(0.5))).or(y.equal(N - 1).and(o.s.greaterThan(0.5)));
      const wet = d.greaterThan(C.EROSION_MIN_DEPTH_M).and(outlet.not());
      const e = select(wet, min(kg.div(C.SOIL_BULK_DENSITY_KG_PER_M3).mul(this.u.speedup), soil.div(M)), float(0)).toVar();   // m of sediment (the bed changes M times as fast)
      S.element(i).addAssign(e);
      Z.element(i).subAssign(e.mul(M));
      T.element(i).assign(max(soil.sub(e.mul(M)), 0));
    });

    this.k.reset = perCell((i) => {
      CA.element(i).assign(0);
      S.element(i).assign(0); S2.element(i).assign(0); dZ.element(i).assign(vec2(0)); SL.element(i).assign(vec4(0)); LG.element(i).assign(0);
    });
  }

  // Erosion on: the water step carries sediment and changes the bed. Off: the bed stays put.
  setEnabled(on) {
    this.enabled = !!on;
    const felt = this.law === 'shear', bed = felt ? [this.k.exchangeFelt] : [this.k.chanDepth, this.k.exchange];
    this.water.setCoupled(this.enabled ? {
      flux: felt ? this.shearFlux : null,
      afterFlux: { B: [this.k.transport], A: [this.k.transportA] },
      afterDepth: this.fusedApply ? [...bed, this.k.slumpOutApply, this.k.slumpInApply] : [...bed, this.k.apply, this.k.slumpOut, this.k.slumpIn],
      afterBatch: (waterSeconds) => this._afterBatch(waterSeconds),
    } : null);
  }
  // The bed's change applied in the slumping kernels (true, the default) or in a kernel of its own
  // (as before; check 64 compares the two, bit for bit).
  setFusedApply(on) { this.fusedApply = !!on; if (this.enabled) this.setEnabled(true); }
  setMorphFactor(m) { this.u.morph.value = Math.min(C.MORPH_FACTOR_MAX, Math.max(1, m)); }
  get morphFactor() { return this.u.morph.value; }
  setAnnualRainfall(mm) { this.annualRainfallMm = Math.min(C.ANNUAL_RAINFALL_MAX_MM, Math.max(C.ANNUAL_RAINFALL_MIN_MM, mm)); }
  setCreepDiffusivity(d) { this.creepD = Math.max(0, d); }
  // Sediment capacity coefficient (s/m), for calibration runs; the default is CAPACITY_COEFF_S_PER_M.
  setCapacityCoeff(c) { this.u.capCoeff.value = Math.max(0, c); }
  // "Faster than nature" factor for teaching (1 = calibrated rates).
  setSpeedup(n) { this.u.speedup.value = Math.min(C.NATURE_SPEEDUP_MAX, Math.max(1, n)); }
  get speedup() { return this.u.speedup.value; }
  // How many times faster than the calibrated (natural) rate the ground is changing: the speed-up,
  // and for the classic law also how far its coefficient is above the one that matches nature.
  timesNature() {
    const u = this.u;
    return u.speedup.value * (u.law.value > 0.5 ? 1 : u.capCoeff.value / C.CLASSIC_NATURE_COEFF_S_PER_M);
  }
  get law() { return ['classic', 'shear', 'slope shear'][this.u.law.value]; }
  // Capacity law and its constants: law 0 classic (Mei/Stava), 1 excess shear stress, from the flow's
  // own friction; 2 the shear law before decision 141, on the surface's slope, for comparisons in dev only.
  // tauC is the ground's critical shear, which the plants scale; the stream bed's goes with it in
  // proportion, unless tauBed (Pa) gives it.
  setCapacityLaw({ law, tauC, tauBed, kT } = {}) {
    if (law !== undefined && law !== this.u.law.value) {
      if (![0, 1, 2].includes(law)) throw new Error(`Erosion: unknown law ${law}`);
      this.u.law.value = law;
      if (this.enabled) this.setEnabled(true);   // each law has its own kernels
    }
    if (tauC !== undefined) { this.u.tauC.value = Math.max(0, tauC); this.u.tauBed.value = C.STREAM_BED_CRITICAL_SHEAR_PA * (this.u.tauC.value / C.CRITICAL_SHEAR_PA); }
    if (tauBed !== undefined) this.u.tauBed.value = Math.max(0, tauBed);
    if (kT !== undefined) this.u.kT.value = Math.max(0, kT);
  }
  // On by default, off only for comparisons in dev (decision 143): outside a stream's bed, pick-up is held to
  // how fast the flow loosens the ground, K_r (tau - tau_c), with K_r (s/m) between rooted and bare in logs by the plants' ground cover.
  setDetachment({ on, rooted, bare } = {}) {
    if (rooted !== undefined) this.u.lnKrRooted.value = Math.log(rooted);
    if (bare !== undefined) this.u.lnKrBare.value = Math.log(bare);
    if (on !== undefined) this.u.detach.value = on ? 1 : 0;
  }
  // Ground years that this many seconds of the current rain stand for.
  yearsFor(waterSeconds) {
    const rainDepthM = this.water.u.rain.value * waterSeconds;   // u.rain is m/s, 0 when rain is off
    return rainDepthM * this.u.morph.value / (this.annualRainfallMm * 1e-3);
  }
  // Years the plants, creep and beavers live through in this many seconds of the current rain, at any ground speed.
  lifeYearsFor(waterSeconds) { return this.water.u.rain.value * waterSeconds * C.LIFE_YEARS_PER_YEAR_OF_RAIN / (this.annualRainfallMm * 1e-3); }
  // Years of ground change per minute of watching, at the given water seconds per frame and frames per second.
  yearsPerMinute(waterSecondsPerFrame, framesPerSecond) { return this.yearsFor(waterSecondsPerFrame * framesPerSecond * 60); }
  _afterBatch(waterSeconds) {
    if (this.water.u.rain.value > 0) { this.u.splashSeconds.value = waterSeconds; this.renderer.compute(this.k.splash); }
    this.years += this.yearsFor(waterSeconds); this.rainM += this.water.u.rain.value * waterSeconds;
    const y = this.lifeYearsFor(waterSeconds);
    if (y > 0) this.creep(y);
  }
  // Creep for this many years (in stable steps), then move what has collected into the ground
  // (all of it with flushAll, otherwise only where it has reached CREEP_FLUSH_M).
  creep(years, { flushAll = false } = {}) {
    const dx = this.terrain.cellSize, total = this.creepD * years / (dx * dx);
    if (total > 0) {
      const n = Math.ceil(total / C.CREEP_MAX_STEP);
      this.u.kappa.value = total / n;
      const b = [];
      for (let s = 0; s < n; s++) b.push(this.k.creepOut, this.k.creepIn);
      this.renderer.compute(b);
    }
    this.u.flushAt.value = flushAll ? 0 : C.CREEP_FLUSH_M;
    this.renderer.compute(this.k.creepFlush);
  }
  reset() { this.renderer.compute(this.k.reset); this.years = 0; this.rainM = 0; }
  // Slumping alone, n times, with no water (checks, and after big sculpting).
  slumpOnly(n = 1) {
    const b = [];
    for (let s = 0; s < n; s++) b.push(this.k.slumpOut, this.k.slumpIn);
    this.renderer.compute(b);
  }

  async _read(node) { return new Float32Array(await this.renderer.getArrayBufferAsync(node.value)); }
  readSuspended() { return this._read(this.sed); }
  readLedger() { return this._read(this.ledger); }
  // The shear the flow now puts on the bed (Pa), two a cell: on the channel's bed, on the ground. Works the
  // next step's flows out once more, into the buffer that step writes anyway, so nothing else changes.
  readShear() {
    this.renderer.compute(this.water.mode === 'pingpong' && this.water.cur ? this.shearFlux.A : this.shearFlux.B);
    return this._read(this.step);
  }

  dispose() { for (const b of [this.sed, this.sed2, this.step, this.slump, this.ledger, this.creepFlow, this.creepAcc, this.stream]) b.value.dispose?.(); }
}
