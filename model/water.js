// Water on the terrain: depth per cell, outflow through eight virtual pipes
// per cell (four along the axes, four diagonal; see model/pipes.js), rain (everywhere or painted), springs, infiltration, evaporation
// and open edges. Everything lives in GPU storage buffers; the small
// readouts (outlet discharge, totals) are summed on the GPU first.
//
// Units: depth in m, pipe flows in m^3/s, rates in m/s inside the model.
// Pipe flows: two vec4 per cell in one buffer (one buffer keeps kernels within WebGPU's default
// of 8 storage buffers): element 2i = axis (W, E, N, S), 2i + 1 = diagonal (NW, NE, SW, SE);
// west is -x, north -z.

import {
  Fn, If, Loop, instancedArray, uniform, instanceIndex, int, float, vec2, vec4,
  max, min, select, cbrt, clamp, floor, storage, mix, exp, fract, pow,
} from 'three/tsl';
import * as C from './constants.js';
import { cellOfThread } from './cells.js';
import { PIPES, pipeInside } from './pipes.js';

const MM_PER_H = 1e-3 / 3600;     // m/s per mm/h
const MM_PER_DAY = 1e-3 / 86400;  // m/s per mm/day

export class Water {
  constructor(renderer, terrain, { dt = C.WATER_DT_S } = {}) {
    this.renderer = renderer;
    this.terrain = terrain;
    const n = terrain.cellCount;
    this.depth = instancedArray(n, 'float');
    this.flux = instancedArray(2 * n, 'vec4');   // m^3/s, axis then diagonal pipes of each cell
    this.flux2 = instancedArray(2 * n, 'vec4');  // the step's new flows, before they replace flux
    this.velocity = instancedArray(n, 'vec4');   // xy: speed (m/s, x east, y south); z: the critical-shear multiplier passed on to the erosion kernel (kept here: that kernel is at WebGPU's 8 storage buffers); w: the depth's compensation, lo (decision 79)
    // The ground's surface as plants set it (stage 2 part 2): x infiltration multiplier, y Manning's n
    // for sheet flow, z Manning's n for deeper flow (s/m^(1/3)), w critical-shear multiplier.
    // Neutral, (1, n, n, 1), when plants do not act on the water.
    this.surface = instancedArray(n, 'vec4');
    this.ledger = instancedArray(n, 'vec4');     // per cell, in m of water, since the last flush: x in (rain + springs), y infiltrated, z evaporated, w out through an edge
    // The ledger's running total since the last reset, as a compensated (Kahan) pair: hi + lo. Each
    // batch of steps flushes the small per-step ledger into it, so float32 rounding no longer grows
    // with the length of a run (decision 75, open item 12).
    this.ledgerHi = instancedArray(n, 'vec4'); this.ledgerLo = instancedArray(n, 'vec4');
    // What the cell gains and loses besides its flows, in one buffer (the depth kernel is at WebGPU's
    // 8 storage buffers): x the rain map, 0..1 where rain falls; y springs, m^3/s added; z the share of
    // open-water evaporation the water here feels, the open sky above it (1 without plants; plants
    // set it, decision 81); w the soaking-in multiplier of a channel cell (its bed and, over bankfull,
    // the floodplain beside it; model/channel.js, decision 114), -1 elsewhere, where the surface's
    // own (surface.x) applies.
    this.sources = instancedArray(n, 'vec4');
    // The channel inside the cell (model/channel.js writes it; decisions 112, 113): x the smoothed
    // flow (m^3/s), y 2 x the channel's direction (its pipe) + 1 in a channel cell (0 out), z the
    // channel's width (m), w its bankfull depth (m). All 0: no channels, the flows as before.
    this.channel = instancedArray(n, 'vec4');
    this.gauge = instancedArray(4 * C.GAUGE_PARTS, 'float');      // outflow (m^3/s) by edge, partial sums
    this.sumDepth = instancedArray(C.SUM_PARTS, 'float');
    this.sumLedger = instancedArray(C.SUM_PARTS, 'vec4');

    this.dt = dt;                   // s; fixed when the kernels are built
    this.mode = 'pingpong'; this.cur = 0;   // decision 76: which flow buffer holds the current flows
    this.time = 0;                  // s of water time since the last reset
    this.springs = [];              // [{x, z, q}] for the view and saving
    this.u = {
      rain: uniform(0),                                     // m/s, 0 when rain is off
      infiltration: uniform(C.INFILTRATION_DEFAULT_MM_PER_H * MM_PER_H),
      evaporation: uniform(C.EVAPORATION_DEFAULT_MM_PER_DAY * MM_PER_DAY),
      fill: uniform(1),
      springQ: uniform(C.SPRING_DEFAULT_M3_PER_S),
      relax: uniform(0),
      theta: uniform(C.WATER_THETA),
      froudeMax: uniform(C.WATER_FROUDE_MAX),
    };
    this.settings = { rainOn: false, rainMmPerH: C.RAIN_DEFAULT_MM_PER_H, rainWhere: 'everywhere' };
    this._build();
    this.setOpenEdges(terrain.openEdges);
    this.reset();
    this.renderer.compute(this.k.initSources);
    this.setSurfaceNeutral();
    this.setRainWhere('everywhere');
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, dt = this.dt;
    const B = t.height, D = this.depth, F = this.flux, V = this.velocity, Lg = this.ledger, CH = this.channel;
    const u = this.u, g = C.GRAVITY_M_PER_S2, area = dx * dx, SF = this.surface;
    const wg = [C.WORKGROUP_SIZE];
    // Open edges as four 0/1 uniforms: west, east, north, south.
    this.openU = { w: uniform(1), e: uniform(1), n: uniform(1), s: uniform(1) };
    const open = this.openU;

    const perCell = (body) => Fn(() => {
      const { i, x, y } = cellOfThread(N);   // in blocks of cells (model/cells.js)
      If(i.lessThan(total), () => body(i, x, y));
    })().compute(total, wg);
    const idx = (x, y) => clamp(y, int(0), int(N - 1)).mul(N).add(clamp(x, int(0), int(N - 1)));

    this.k = {};

    // 1. New pipe outflows from the difference in water-surface height, written to F2
    //    (neighbours' old flows are read from F, so the two must be separate). A pipe of width b
    //    and length l feels the surface slope over l on a cross-section of flow depth times b
    //    (Bates et al. 2010, per unit width q = Q / b).
    const F2 = this.flux2;
    const slot = (k, p) => k.mul(2).add(p.buf === 'A' ? 0 : 1);
    // Built for both orders of the two flow buffers (decision 76): the old flows in Fo, the new in Fn.
    // With SH (a vec2 a cell) the kernel also writes the shear its flows put on the bed, for the
    // erosion (friction shear, below); the flows are the same either way (check 131).
    const makeFlux = (Fo, Fn, SH = null, shearBound = null) => perCell((i, x, y) => {
      const F = Fo, F2 = Fn;
      const z = t._ground(i).toVar(), d = D.element(i).toVar(), eta = z.add(d).toVar();
      const sf = SF.element(i).toVar();
      const th = u.theta, side = float(1).sub(th).mul(0.5).toVar();
      // The channel inside the cell (Neal, Schumann and Bates 2012, LISFLOOD-FP's sub-grid channel,
      // as restated in Neal et al. 2015, J. Hydrol. 529, appendix A; decision 113). A channel cell's
      // water fills its channel of width w first: its depth above the channel's bed is
      // h = d dx / w up to bankfull (A10), then bankfull plus the rest over the whole cell (A13).
      // The bed lies hb below the cell's ground: the bankfull depth less what the elevation model
      // already cuts (model/channel.js, decision 113). The water's surface is the bed plus h;
      // elsewhere the ground plus d, as before.
      const chan = (k, dk, zk) => {
        const f = CH.element(k).toVar(), on = f.y.greaterThan(0.5).and(fract(f.y.mul(0.5)).greaterThan(0.25));
        const w = max(f.z, 1e-3), hb = f.w.toVar();
        const dFull = w.mul(hb).div(dx), h = select(dk.lessThanEqual(dFull), dk.mul(dx).div(w), hb.add(dk.sub(dFull)));
        const bed = zk.sub(hb);
        return { on, dir: floor(f.y.mul(0.5)), w, bed: select(on, bed, zk), eta: select(on, bed.add(h), zk.add(dk)) };
      };
      const ci = chan(i, d, z);
      eta.assign(ci.eta);
      const felt = [];   // with SH: what each pipe's water felt this step
      const out = PIPES.map((p, pk) => {
        const { ix, iy, inside } = pipeInside(p, x, y, N);
        const back = pipeInside(PIPES[p.opp], x, y, N).inside;
        const own = F.element(slot(i, p))[p.c].toVar();
        // de Almeida et al. 2012: the old flow through a pipe is a weighted mean of its own and
        // the same pipe in the two neighbours along it (theta = 1 is plain Bates 2010), off the channels.
        const lo = select(back, F.element(slot(idx(x.sub(p.ox), y.sub(p.oy)), p))[p.c], own);
        const hi = select(inside, F.element(slot(idx(x.add(p.ox), y.add(p.oy)), p))[p.c], own);
        const j = idx(x.add(p.ox), y.add(p.oy));
        const zn = select(inside, t._ground(j), z).toVar();
        const cj = chan(j, D.element(j), zn);
        // A channel link: this cell's channel runs along p into a channel cell (or out through an
        // open edge), or the neighbour's channel runs along p back into this one.
        const linkIn = cj.on.and(cj.dir.equal(p.opp));
        const link = ci.on.and(select(inside, cj.on.and(ci.dir.equal(pk).or(linkIn)), ci.dir.equal(pk))).toVar();
        // The old flow of a pipe that touches a channel cell is its own (decision 133): the cells along
        // the pipe's line are not the channel's neighbours. On a link at a bend they are off the river
        // and carry nothing, and the mean with them kept 60 % of the channel's flow a step, so a
        // meander carried a hundredth of Manning's. On a plain pipe beside a channel the mean took in a
        // fifth of the channel's flow a step and pushed it on against a higher water level, until the
        // cell was emptied every step (its speed then reads near dx / dt, 40 m/s at 10 m). The mean
        // along the river's own links instead made tributaries' mouths pulse.
        const fOld = select(ci.on.or(cj.on), own, own.mul(th).add(lo.add(hi).mul(side))).toVar();
        // Through an edge only if every edge the pipe crosses is open.
        const xs = ix ? ix.or((p.ox < 0 ? open.w : open.e).greaterThan(0.5)) : null;
        const ys = iy ? iy.or((p.oy < 0 ? open.n : open.s).greaterThan(0.5)) : null;
        const passable = xs && ys ? xs.and(ys) : (xs ?? ys);
        const etan = select(inside, cj.eta, z).toVar();   // outside an open edge: dry ground at the same height
        const hflow = max(max(eta, etan).sub(max(z, zn)), 0).toVar();
        const hf = max(hflow, C.WATER_MIN_FLOW_DEPTH_M).toVar();
        const b = p.width * dx;
        const pushed = max(fOld.add(hflow.mul(eta.sub(etan)).mul(dt * g * p.bl)), 0);
        // Manning's n: the sheet-flow value in shallow flow, fading to the deeper-flow value as the
        // water rises over the litter and stems (SURFACE_SHEET_DEPTH_M).
        const n = mix(sf.z, sf.y, exp(hf.div(-C.SURFACE_SHEET_DEPTH_M)));
        const friction = float(1).add(fOld.mul(n.mul(n)).mul(dt * g / b).div(hf.mul(hf).mul(cbrt(hf))));   // hf^(7/3)
        // Froude limit: no faster than froudeMax times the shallow-water wave speed (off when 0).
        const fCap = select(u.froudeMax.greaterThan(0), u.froudeMax.mul(hf.mul(g).sqrt()).mul(hf).mul(b), float(3.4e38));
        const ok = passable.and(hflow.greaterThan(C.WATER_MIN_FLOW_DEPTH_M));
        const plain = select(ok, min(pushed.div(friction), fCap), float(0));
        // A channel link's flow is the channel's (A2) through the smaller of the two channels' flow
        // areas (A3, A4), rectangular (R = A / (w + 2 h)), with the channel's roughness (CHANNEL_N);
        // the floodplain beside it carries the rest over b (1 - w / dx) at the floodplain's depth
        // (A7, A8). One flow is kept a pipe, so the old flow is split between the two by their
        // conveyance (decision 113).
        const bedn = select(inside, cj.bed, ci.bed), wn = select(inside.and(cj.on), cj.w, ci.w);
        const etac = select(inside, etan, ci.bed);   // outside an open edge: a dry channel bed at the same height
        const hc = max(max(eta, etac).sub(max(ci.bed, bedn)), 0).toVar();
        const wmin = min(ci.w, wn).toVar(), A = hc.mul(wmin).toVar(), R = A.div(wmin.add(hc.mul(2))).toVar();
        const L = (p.diag ? Math.SQRT2 : 1) * dx;
        const bf = float(b).mul(float(1).sub(min(wmin.div(dx), 1))).toVar();
        const nc = float(C.CHANNEL_N_S_PER_M_1_3);
        const kc = A.mul(pow(max(R, 1e-6), 2 / 3)).div(nc), kf = bf.mul(pow(hf, 5 / 3)).div(n).mul(select(ok, float(1), float(0)));
        const qcOld = fOld.mul(kc.div(max(kc.add(kf), 1e-12))).toVar(), qfOld = fOld.sub(qcOld);
        const pushedC = max(qcOld.add(A.mul(eta.sub(etac)).mul(dt * g / L)), 0);
        const frictionC = float(1).add(qcOld.mul(nc.mul(nc)).mul(dt * g).div(max(pow(max(R, 1e-6), 4 / 3).mul(A), 1e-12)));
        const capC = select(u.froudeMax.greaterThan(0), u.froudeMax.mul(hc.mul(g).sqrt()).mul(A), float(3.4e38));
        const okC = passable.and(hc.greaterThan(C.WATER_MIN_FLOW_DEPTH_M));
        const qc = select(okC, min(pushedC.div(frictionC), capC), float(0));
        const pushedF = max(qfOld.add(hflow.mul(eta.sub(etan)).mul(dt * g).mul(bf.div(L))), 0);
        const frictionF = float(1).add(qfOld.mul(n.mul(n)).mul(dt * g).div(max(bf, 1e-6)).div(hf.mul(hf).mul(cbrt(hf))));
        const qf = select(ok.and(bf.greaterThan(1e-6)), min(pushedF.div(frictionF), fCap.mul(bf.div(b))), float(0));
        if (SH) {
          const beside = bf.greaterThan(1e-6), wet = inside.and(D.element(j).greaterThan(C.EROSION_MIN_DEPTH_M));
          felt.push({
            n, qc: select(link, qc, float(0)).toVar(),                                                 // m^3/s in the channel
            q: select(link, select(beside, qf.div(max(bf, 1e-6)), float(0)), plain.div(b)).toVar(),   // m^2/s, per unit width, over the ground
            s: select(wet, eta.sub(etan).abs().div(L), float(0)).toVar(),                              // surface slope to a wet neighbour
            sc: select(link.and(wet), eta.sub(etac).abs().div(L), float(0)).toVar(),                   // the same along the channel
          });
        }
        return select(link, qc.add(qf), plain).toVar();
      });
      const sum = out.reduce((a, q) => a.add(q)).toVar();
      // Never send out more water than the cell holds (Mei et al. 2007).
      const k = select(sum.greaterThan(0), min(float(1), d.mul(area).div(sum.mul(dt))), float(1));
      F2.element(i.mul(2)).assign(vec4(out[0], out[1], out[2], out[3]).mul(k));
      F2.element(i.mul(2).add(1)).assign(vec4(out[4], out[5], out[6], out[7]).mul(k));
      if (!SH) return;
      // The shear on the bed from the friction the flow itself felt in this step (decision 141):
      //   tau = rho g n^2 v^2 / R^(1/3), v = q / h,
      // with each pipe's own flow and the n it was given above. In steady even flow the friction
      // balances the slope, so it is rho g R S (rho g h S for a sheet, R = h); in still water it is 0
      // whatever stands beside it. Over the ground: a pipe feels the slope's part along itself, so in
      // even flow the two axis pipes' shears are the shear's x and z parts, and the two diagonals' its
      // parts along the diagonals; the larger of the two sums (a valley one cell wide uses one pair
      // only). h is this cell's own depth, not the pipe's: over a pool's lip the pipe is shallow, but
      // the pool's floor feels the pool. In the channel: v = Q / A, A = w h, R = A / (w + 2 h) with
      // this cell's channel; the ground beside it by the depth over the banks.
      // Bounded by rho g R times the surface's steepest slope between wet cells (put together the same
      // way): as a cell empties, its flow over its depth is noise. k: what the cell could send.
      const rhoG = C.WATER_DENSITY_KG_PER_M3 * g;
      const wide = min(ci.w.div(dx), 1), hch = eta.sub(ci.bed);
      const h = select(ci.on, max(eta.sub(z), 0), d).toVar();
      const fr = max(h, C.EROSION_MIN_DEPTH_M).toVar(), drag = k.mul(k).mul(rhoG).div(fr.mul(fr).mul(cbrt(fr))).toVar();
      const part = (p) => { const f = felt[p]; return f.q.mul(f.n).mul(f.q.mul(f.n)); };
      const both = (a, b2) => a.mul(a).add(b2.mul(b2)).sqrt();
      const tau = max(both(part(1).sub(part(0)), part(3).sub(part(2))), both(part(7).sub(part(4)), part(6).sub(part(5)))).mul(drag);
      const steep = (a, b2) => max(felt[a].s, felt[b2].s);
      const most = max(both(steep(0, 1), steep(2, 3)), both(steep(4, 7), steep(5, 6))).mul(h).mul(rhoG);
      const Ac = max(hch.mul(ci.w), 1e-6).toVar(), Rc = Ac.div(ci.w.add(hch.mul(2))).toVar();
      const vc = felt.reduce((a, f) => max(a, f.qc), float(0)).mul(k).div(Ac), sc = felt.reduce((a, f) => max(a, f.sc), float(0));
      const tauC = vc.mul(vc).mul(rhoG * C.CHANNEL_N_S_PER_M_1_3 ** 2).div(cbrt(max(Rc, 1e-6))), mostC = Rc.mul(sc).mul(rhoG);
      const held = (t, m) => min(t, m.mul(shearBound));
      SH.element(i).assign(vec2(
        select(ci.on.and(hch.greaterThan(C.EROSION_MIN_DEPTH_M)).and(wide.greaterThan(0)), held(tauC, mostC), float(0)),
        select(h.greaterThan(C.EROSION_MIN_DEPTH_M), held(tau, most), float(0))));
    });
    // For a model that needs the bed's shear (model/erosion.js), for either order of the flow buffers.
    this.makeShearFlux = (SH, shearBound) => ({ B: makeFlux(F, F2, SH, shearBound), A: makeFlux(F2, F, SH, shearBound) });
    this.k.flux = makeFlux(F, F2);   // 'copy': always F -> F2 (the depth kernel copies F2 back into F)
    this.k.fluxAB = this.k.flux; this.k.fluxBA = makeFlux(F2, F);

    // 2. Depth from the flows in and out, then rain, springs, infiltration, evaporation.
    //    Reads the new flows from F2 and, at the end, copies this cell's into F.
    //    A channel's water, up to its banks, lies open to the air over its own width w alone, not
    //    over the cell (decision 138); over them, or off the channels, over the whole cell.
    // copyTo: 'copy' mode writes this cell's new flows back into F; 'pingpong' leaves them where they are.
    const makeDepth = (Fn, copyTo) => perCell((i, x, y) => {
      const F2 = Fn;
      const ownA = F2.element(i.mul(2)).toVar(), ownD = F2.element(i.mul(2).add(1)).toVar();
      if (copyTo) { copyTo.element(i.mul(2)).assign(ownA); copyTo.element(i.mul(2).add(1)).assign(ownD); }
      let fin = float(0), fout = float(0), edgeOut = float(0), qx = float(0), qz = float(0);
      for (const p of PIPES) {
        const own = (p.buf === 'A' ? ownA : ownD)[p.c].toVar();
        // Water arriving moving along p: from the neighbour behind, through its own pipe p.
        const back = pipeInside(PIPES[p.opp], x, y, N).inside;
        const arriving = select(back, F2.element(slot(idx(x.sub(p.ox), y.sub(p.oy)), p))[p.c], float(0)).toVar();
        // Water leaving through p toward the neighbour, which arrives there through its pipe opp.
        fin = fin.add(arriving);
        fout = fout.add(own);
        edgeOut = edgeOut.add(select(pipeInside(p, x, y, N).inside, float(0), own));
        // Flux vector sum(Q l e) / dx^2, averaging the flow out and the flow in along each direction.
        const both = own.add(arriving).mul(0.5);
        if (p.ox) qx = qx.add(both.mul(p.ox));
        if (p.oy) qz = qz.add(both.mul(p.oy));
      }
      // The depth is a compensated pair (decision 79, open item 30): hi in the depth buffer (what
      // every reader sees), lo in the velocity buffer's w (this kernel is at WebGPU's 8 storage
      // buffers in 'copy' mode). The step's change is added to hi + lo exactly (TwoSum, Knuth
      // 1969), so the depth no longer loses what float32 rounds away when a thin film carries
      // large flows; the limits (dry cells, infiltration, evaporation) use the rounded depth.
      const hi0 = D.element(i).toVar(), lo0 = V.element(i).w.toVar();
      const d0 = hi0.add(lo0).toVar();
      const flow = fin.sub(fout).mul(dt / area).toVar();
      const d1 = max(d0.add(flow), 0);
      const so = this.sources.element(i).toVar();
      const src = u.rain.mul(so.x).mul(dt).add(so.y.mul(dt / area)).toVar();
      const d2 = d1.add(src);
      const sf = SF.element(i).toVar();
      const inf = min(d2, u.infiltration.mul(select(so.w.lessThan(0), sf.x, so.w)).mul(dt)).toVar();   // a channel cell's own multiplier (decision 114)
      const d3 = d2.sub(inf);
      const cf = CH.element(i).toVar(), inBanks = cf.y.greaterThan(0.5).and(fract(cf.y.mul(0.5)).greaterThan(0.25)).and(d3.lessThanEqual(cf.z.mul(cf.w).div(dx)));
      const open = select(inBanks, min(cf.z.div(dx), 1), float(1));
      const ev = min(d3, u.evaporation.mul(so.z).mul(open).mul(dt)).toVar();
      const xd = lo0.add(flow.add(src).sub(inf).sub(ev)).toVar();
      const s = hi0.add(xd).toVar(), bp = s.sub(hi0).toVar();
      const e = hi0.sub(s.sub(bp)).add(xd.sub(bp));
      // Emptied (the flow, soaking in or evaporation took all of it): exactly dry.
      const dry = d3.sub(ev).lessThanEqual(0).or(s.lessThanEqual(0));
      D.element(i).assign(select(dry, float(0), s));
      Lg.element(i).addAssign(vec4(src, inf, ev, edgeOut.mul(dt / area)));
      // Speed at the cell centre: the flux vector over the mean depth (l e = (ox, oy) dx).
      const dm = d0.add(d1).mul(0.5);
      const vel = select(dm.greaterThan(C.WATER_VELOCITY_MIN_DEPTH_M), vec2(qx, qz).div(dm.mul(dx)), vec2(0, 0));
      V.element(i).assign(vec4(vel.x, vel.y, sf.w, select(dry, float(0), e)));
    });
    this.k.depth = makeDepth(F2, F);
    this.k.depthB = makeDepth(F2, null); this.k.depthA = makeDepth(F, null);
    this.k.copyBA = perCell((i) => { for (const o of [0, 1]) F.element(i.mul(2).add(o)).assign(F2.element(i.mul(2).add(o))); });

    this.k.surfaceNeutral = perCell((i) => { SF.element(i).assign(vec4(1, C.MANNING_N_S_PER_M_1_3, C.MANNING_N_S_PER_M_1_3, 1)); });
    this.k.reset = perCell((i) => {
      D.element(i).assign(0); for (const o of [0, 1]) { F.element(i.mul(2).add(o)).assign(vec4(0)); F2.element(i.mul(2).add(o)).assign(vec4(0)); } V.element(i).assign(vec4(0, 0, 1, 0)); Lg.element(i).assign(vec4(0));
    });
    this.k.resetTotals = perCell((i) => { this.ledgerHi.element(i).assign(vec4(0)); this.ledgerLo.element(i).assign(vec4(0)); });
    this.k.clearLo = perCell((i) => { V.element(i).w.assign(0); });
    this.k.touch = Fn(() => { this.sumDepth.element(0).assign(D.element(0)); })().compute(1);
    this.k.initSources = perCell((i) => { this.sources.element(i).assign(vec4(1, 0, 1, -1)); });
    this._springStage = instancedArray(total, 'float');   // springs uploaded from the CPU, then copied into sources.y
    this.k.springFromStage = perCell((i) => { this.sources.element(i).y.assign(this._springStage.element(i)); });
    this.k.clearLedger = perCell((i) => { Lg.element(i).assign(vec4(0)); this.ledgerHi.element(i).assign(vec4(0)); this.ledgerLo.element(i).assign(vec4(0)); });
    // Flush the step ledger into the running total, compensated: y = x - lo; t = hi + y;
    // lo = (t - hi) - y; hi = t (Kahan 1965).
    this.k.flushLedger = perCell((i) => {
      const x = Lg.element(i).toVar(), hi = this.ledgerHi.element(i).toVar(), lo = this.ledgerLo.element(i).toVar();
      const y = x.sub(lo).toVar(), t = hi.add(y).toVar();
      this.ledgerLo.element(i).assign(t.sub(hi).sub(y));
      this.ledgerHi.element(i).assign(t);
      Lg.element(i).assign(vec4(0));
    });
    this.k.fillRain = perCell((i) => { this.sources.element(i).x.assign(u.fill); });
    this.k.clearSprings = perCell((i) => { this.sources.element(i).y.assign(0); });

    // Paint rain with the terrain's brush (at the terrain's last pick).
    this.k.paintRain = perCell((i, x, y) => {
      const w = t._brushWeight(t._cellCentre(x, y));
      const r = this.sources.element(i).x;
      r.assign(mix01(r, w.mul(u.relax)));
    });
    function mix01(r, a) { return r.add(float(1).sub(r).mul(a)); }

    // A spring in the cell under the last pick.
    const hit = t.pick.element(0);
    this.k.addSpring = Fn(() => {
      If(hit.w.greaterThan(0.5), () => {
        const cx = clamp(int(floor(hit.x.div(dx))), int(0), int(N - 1));
        const cz = clamp(int(floor(hit.z.div(dx))), int(0), int(N - 1));
        this.sources.element(cz.mul(N).add(cx)).y.addAssign(u.springQ);
      });
    })().compute(1);

    // Outlet gauge: outflow summed along each edge in GAUGE_PARTS pieces.
    const P = C.GAUGE_PARTS, per = N / P;
    if (!Number.isInteger(per)) throw new Error(`Water: grid ${N} is not a multiple of ${P}`);
    const makeGauge = (F) => Fn(() => {
      const tid = int(instanceIndex), edge = tid.div(P), part = tid.mod(P);
      const s = float(0).toVar();
      Loop(per, ({ i: k }) => {
        const a = part.mul(per).add(k);
        // edge 0 west (x = 0), 1 east, 2 north (y = 0), 3 south
        const cell = select(edge.equal(0), a.mul(N), select(edge.equal(1), a.mul(N).add(N - 1), select(edge.equal(2), a, a.add((N - 1) * N))));
        const f = F.element(cell.mul(2)), fd = F.element(cell.mul(2).add(1));
        // Diagonal pipes leaving across this edge; a corner pipe that crosses two edges counts on west or east.
        const west = f.x.add(fd.x).add(fd.z), east = f.y.add(fd.y).add(fd.w);
        const north = f.z.add(select(a.greaterThan(0), fd.x, float(0))).add(select(a.lessThan(N - 1), fd.y, float(0)));
        const south = f.w.add(select(a.greaterThan(0), fd.z, float(0))).add(select(a.lessThan(N - 1), fd.w, float(0)));
        s.addAssign(select(edge.equal(0), west, select(edge.equal(1), east, select(edge.equal(2), north, south))));
      });
      this.gauge.element(tid).assign(s);
    })().compute(4 * P, [64]);
    this.k.gaugeA = makeGauge(F); this.k.gaugeB = makeGauge(F2);

    // Whole-grid sums for the readout (strided so neighbouring threads read neighbouring cells).
    const S = C.SUM_PARTS, perS = total / S;
    this.k.sums = Fn(() => {
      const tid = int(instanceIndex);
      const sd = float(0).toVar(), sl = vec4(0).toVar(), slc = vec4(0).toVar();
      Loop(perS, ({ i: k }) => {
        const c = k.mul(S).add(tid);
        sd.addAssign(D.element(c).add(V.element(c).w));
        // The ledger's total (hi + lo + this batch's), summed with compensation.
        const y = this.ledgerHi.element(c).add(this.ledgerLo.element(c).add(Lg.element(c))).sub(slc).toVar(), t = sl.add(y).toVar();
        slc.assign(t.sub(sl).sub(y)); sl.assign(t);
      });
      this.sumDepth.element(tid).assign(sd);
      this.sumLedger.element(tid).assign(sl);
    })().compute(S, [64]);
  }

  // ---- settings ------------------------------------------------------------

  setOpenEdges(open) {
    this.openU.w.value = open.west ? 1 : 0; this.openU.e.value = open.east ? 1 : 0;
    this.openU.n.value = open.north ? 1 : 0; this.openU.s.value = open.south ? 1 : 0;
  }
  setRain({ on, mmPerH }) {
    if (on !== undefined) this.settings.rainOn = !!on;
    if (mmPerH !== undefined) this.settings.rainMmPerH = Math.max(0, mmPerH);
    this.u.rain.value = this.settings.rainOn ? this.settings.rainMmPerH * MM_PER_H : 0;
  }
  // 'everywhere' fills the rain map with 1; 'painted' clears it so rain falls only where painted.
  setRainWhere(where) {
    if (where !== 'everywhere' && where !== 'painted') throw new Error(`Water: unknown rain area "${where}"`);
    this.settings.rainWhere = where;
    this.u.fill.value = where === 'everywhere' ? 1 : 0;
    this.renderer.compute(this.k.fillRain);
  }
  setInfiltration(mmPerH) { this.u.infiltration.value = Math.max(0, mmPerH) * MM_PER_H; }
  setEvaporation(mmPerDay) { this.u.evaporation.value = Math.max(0, mmPerDay) * MM_PER_DAY; }
  setSpringDischarge(q) { this.u.springQ.value = Math.max(0, q); }

  // ---- actions ---------------------------------------------------------------

  // Other models that move with the water (erosion) add kernels to each step:
  // afterFlux runs between the new flows and the new depths, afterDepth at the end; flux, if given,
  // { A, B } by the buffer the new flows go to, takes the flux kernel's place (makeShearFlux);
  // afterBatch(waterSeconds) is called once after each call to step().
  setCoupled(coupled) {
    this.coupled = coupled;   // { afterFlux: [...], afterDepth: [...] } or null
    this._batchN = -1;
  }

  // How each step moves the flows (decision 76): 'pingpong' (the default) alternates the two flow
  // buffers, so the new flows stay where the flux kernel wrote them; 'copy' (the kernels before)
  // writes them back into the first buffer every step. The arithmetic is the same, so the results
  // are too, bit for bit (check 64); ping-pong saves the copy's 32 bytes a cell a step.
  setKernels(mode) {
    if (mode !== 'pingpong' && mode !== 'copy') throw new Error(`Water: unknown kernels "${mode}"`);
    if (mode === this.mode) return;
    // Put the current flows into the first buffer, where 'copy' keeps them.
    if (this.cur) { this.renderer.compute(this.k.copyBA); this.cur = 0; }
    this.mode = mode; this._batchN = -1;
  }
  // The buffer holding the current flows (m^3/s, axis then diagonal pipes of each cell).
  get currentFlux() { return this.cur ? this.flux2 : this.flux; }

  // Advance the water by n steps of dt.
  step(n = 1) {
    if (!(n >= 1)) return;
    if (this._batchN !== n || this._batchCur !== this.cur) {
      this._batch = [];
      const af = this.coupled?.afterFlux, b = this.coupled?.afterDepth ?? [];
      const after = (buf) => (Array.isArray(af) ? af : af?.[buf]) ?? [];   // coupled kernels that read the new flows, by the buffer they are in
      const toB = this.coupled?.flux?.B ?? this.k.fluxAB, toA = this.coupled?.flux?.A ?? this.k.fluxBA;
      let cur = this.cur;
      for (let s = 0; s < n; s++) {
        if (this.mode === 'copy') this._batch.push(toB, ...after('B'), this.k.depth, ...b);
        else if (cur === 0) { this._batch.push(toB, ...after('B'), this.k.depthB, ...b); cur = 1; }
        else { this._batch.push(toA, ...after('A'), this.k.depthA, ...b); cur = 0; }
        if ((s + 1) % C.LEDGER_FLUSH_STEPS === 0 || s === n - 1) this._batch.push(this.k.flushLedger);   // decision 75
      }
      this._batchN = n; this._batchCur = this.cur; this._batchEnd = cur;
    }
    this.renderer.compute(this._batch);
    this.cur = this._batchEnd;
    this.time += n * this.dt;
    this.coupled?.afterBatch?.(n * this.dt);
  }
  reset() { this.renderer.compute([this.k.reset, this.k.resetTotals]); this.time = 0; this.cur = 0; this.depthSetAt = null; }
  // Water seconds since the depth was set (a spun-up start, a saved file): until the water has run a
  // while, its velocities are those of water just put down, at rest (Infinity if never set).
  get sinceDepthSet() { return this.depthSetAt === null || this.depthSetAt === undefined ? Infinity : this.time - this.depthSetAt; }
  // Rain-paint step of dt seconds with the terrain's brush at its last pick (strength sets the rate).
  paintRain(dt) {
    const t = this.terrain;
    t.u.radius.value = t.brush.radius;
    this.u.relax.value = 1 - Math.exp(-t.brush.strength * 10 * Math.min(dt, C.BRUSH_MAX_STEP_S));   // 10 /s at full strength; chosen
    this.renderer.compute(this.k.paintRain);
  }
  addSpringAtPick(x, z) {
    this.renderer.compute(this.k.addSpring);
    this.springs.push({ x, z, q: this.u.springQ.value });
  }
  clearSprings() { this.renderer.compute(this.k.clearSprings); this.springs = []; }
  // The springs as a field (m^3/s per cell) and their markers, for saving and opening scenes.
  async readSpringField() { const s = await this._read(this.sources), out = new Float32Array(s.length / 4); for (let k = 0; k < out.length; k++) out[k] = s[4 * k + 1]; return out; }
  setSpringField(array, markers = []) {
    if (array.length !== this.terrain.cellCount) throw new Error('Water.setSpringField: wrong length');
    const a = this._springStage.value; a.array.set(array); a.needsUpdate = true;
    this.renderer.compute(this.k.springFromStage);
    this.springs = markers.slice();
  }

  // ---- readback (checks, readouts, saving) -------------------------------------

  async _read(node, Type = Float32Array) { return new Type(await this.renderer.getArrayBufferAsync(node.value)); }
  readDepth() { return this._read(this.depth); }
  // The pipes' current flows, m^3/s, 8 a cell in PIPES' order (axis W E N S, then diagonal NW NE SW SE).
  readFlux() { return this._read(this.currentFlux); }
  // The depth with its compensation (hi + lo, decision 79), in double precision, for balances.
  async readDepthExact() {
    const [d, v] = await Promise.all([this._read(this.depth), this._read(this.velocity)]);
    const out = new Float64Array(d.length);
    for (let k = 0; k < d.length; k++) out[k] = d[k] + v[4 * k + 3];
    return out;
  }
  // Bare stage 1 ground: no plant effects on infiltration, roughness or critical shear.
  setSurfaceNeutral() { this.renderer.compute(this.k.surfaceNeutral); }
  // Speeds as (x, y) pairs per cell.
  async readVelocity() { const v = await this._read(this.velocity), out = new Float32Array(v.length / 2); for (let k = 0; k < out.length / 2; k++) { out[2 * k] = v[4 * k]; out[2 * k + 1] = v[4 * k + 1]; } return out; }
  // The velocity buffer as it is on the GPU, four floats a cell (x, z speed, then two others): for the reading worker, which takes out x and z itself (open item 36).
  readVelocityRaw() { return this._read(this.velocity); }
  readSurface() { return this._read(this.surface); }
  // The ledger since the last reset, per cell (x in, y infiltrated, z evaporated, w out; m), in double precision.
  async readLedger() {
    const [a, hi, lo] = await Promise.all([this._read(this.ledger), this._read(this.ledgerHi), this._read(this.ledgerLo)]);
    const out = new Float64Array(a.length);
    for (let k = 0; k < a.length; k++) out[k] = hi[k] + lo[k] + a[k];
    return out;
  }
  async readRainMap() { const s = await this._read(this.sources), out = new Float32Array(s.length / 4); for (let k = 0; k < out.length; k++) out[k] = s[4 * k]; return out; }
  // The open-sky share of evaporation per cell (plants set it).
  async readEvaporationShare() { const s = await this._read(this.sources), out = new Float32Array(s.length / 4); for (let k = 0; k < out.length; k++) out[k] = s[4 * k + 2]; return out; }
  setDepth(array) {
    this.depthSetAt = this.time;
    if (array.length !== this.terrain.cellCount) throw new Error('Water.setDepth: wrong length');
    const a = this.depth.value; a.array.set(array); a.needsUpdate = true;
    this.renderer.compute([this.k.touch, this.k.clearLo]);   // upload now (see Terrain.setHeights); a set depth has no compensation
  }

  // Small readout for the screen: discharge by edge (m^3/s), stored water and ledger totals (m^3).
  async readout() {
    const time = this.time;   // the water time of the sums below (steps after this call are not in them)
    this.renderer.compute([this.cur ? this.k.gaugeB : this.k.gaugeA, this.k.sums]);
    const [g, sd, sl] = await Promise.all([this._read(this.gauge), this._read(this.sumDepth), this._read(this.sumLedger)]);
    const P = C.GAUGE_PARTS, area = this.terrain.cellSize ** 2;
    const edges = [0, 1, 2, 3].map((e) => { let s = 0; for (let p = 0; p < P; p++) s += g[e * P + p]; return s; });
    let stored = 0; for (const v of sd) stored += v;
    const led = [0, 0, 0, 0];
    for (let k = 0; k < sl.length; k += 4) for (let c = 0; c < 4; c++) led[c] += sl[k + c];
    return {
      time,
      discharge: { west: edges[0], east: edges[1], north: edges[2], south: edges[3], total: edges[0] + edges[1] + edges[2] + edges[3] },
      stored: stored * area, rainIn: led[0] * area, infiltrated: led[1] * area, evaporated: led[2] * area, out: led[3] * area,
    };
  }

  heightNodes() {
    const n = this.terrain.cellCount;
    return {
      depth: storage(this.depth.value, 'float', n).toReadOnly(),
      velocity: storage(this.velocity.value, 'vec4', n).toReadOnly(),
      sources: storage(this.sources.value, 'vec4', n).toReadOnly(),   // x: the rain map
      channel: storage(this.channel.value, 'vec4', n).toReadOnly(),   // the channel inside the cell (model/channel.js), drawn at its width
    };
  }

  dispose() {
    for (const b of [this.channel, this.depth, this.flux, this.flux2, this.velocity, this.surface, this.ledger, this.ledgerHi, this.ledgerLo, this.sources, this._springStage, this.gauge, this.sumDepth, this.sumLedger]) b.value.dispose?.();
  }
}
