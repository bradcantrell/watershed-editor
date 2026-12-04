// A channel inside the cell (open item 13; docs/PLAN-SUBGRID-CHANNEL.md; decisions 107, 110, 112, 113).
//
// Part 1, the field: which cells carry a stream, how wide its channel is and which way it runs.
//   - By the water's own flow, not a drainage map: a cell's flow is the larger of what its eight
//     pipes send out and what arrives through its neighbours' (m^3/s). It is smoothed over
//     CHANNEL_HOLD_S, and a cell becomes a channel cell when the smoothed flow reaches
//     CHANNEL_Q_M3_PER_S and stops being one when it falls below CHANNEL_OFF_SHARE of that
//     (hysteresis, so a cell does not flicker in and out of channel).
//   - The bankfull width, depth and discharge from the drainage area, Lotspeich 2009 (USGS SIR
//     2009-5206, Table 4, p. 10), the Piedmont of Virginia's curves. They stand in for the Blue
//     Ridge, which has no Virginia curve (decision 110). The drainage area is the long-term mode's
//     routing (qA over the annual runoff), which only sets the scale.
//   - The width below bankfull at a station, w = W_bf (Q / Q_bf)^b, b = 0.26 (Leopold and Maddock
//     1953, USGS PP 252, p. 9), with Q the flow now, held between the channel's smallest flow
//     (CHANNEL_OFF_SHARE x CHANNEL_Q) and Q_bf, and at most the cell's width.
//   - The channel's direction (part 2): the pipe that sent out the most water; kept while the cell
//     sends out none. A new landscape starts from the steepest way down.
// The field is updated after each step of the water under the ground (SUB_STEP_S of water on the
// page), not every water step. It lives with the water (Water.channel), whose flux kernel carries
// the channel's flow (part 2, decision 113).
//
// Field, one vec4 a cell: x the smoothed flow (m^3/s), y 2 x the direction (0-7, the pipe's index
// in model/pipes.js) + 1 in a channel cell (+ 0 out), z the channel's width w (m), w its bankfull
// depth (m).

import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec4, max, min, select, exp, pow, floor, fract, clamp, smoothstep } from 'three/tsl';
import * as C from './constants.js';
import { PIPES, pipeInside } from './pipes.js';

const FT_M = 0.3048, FT3_M3 = 0.3048 ** 3, MI2_M2 = 1609.344 ** 2;

export class Channel {
  constructor(renderer, terrain, water, longTerm, subsurface) {
    this.renderer = renderer; this.terrain = terrain; this.water = water; this.longTerm = longTerm; this.subsurface = subsurface;
    this.field = water.channel;
    this.u = { dt: uniform(C.SUB_STEP_S) };
    this.time = 0;
    this.frozen = false;   // checks: the field as set by hand, not updated
    this._build();
    this.renderer.compute(this.k.clear);
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, W = this.water, lt = this.longTerm, FD = this.field, u = this.u;
    const wg = [C.WORKGROUP_SIZE], ground = t._ground, open = W.openU;
    const DF = this.subsurface.deficit;
    const perCell = (body) => Fn(() => { const i = int(instanceIndex); If(i.lessThan(total), () => body(i, i.mod(N), i.div(N))); })().compute(total, wg);
    const idx = (x, y) => y.mul(N).add(x);
    const slot = (k, p) => k.mul(2).add(p.buf === 'A' ? 0 : 1);
    const Qc = C.CHANNEL_Q_M3_PER_S, Qoff = C.CHANNEL_Q_M3_PER_S * C.CHANNEL_OFF_SHARE, b = C.CHANNEL_WIDTH_EXPONENT;
    // Lotspeich 2009's bankfull width, depth (m) and discharge (m^3/s) from the cell's drainage area.
    const bankfull = (i) => {
      const da = max(lt.qA.element(i).div(max(lt.u.runoff, 1e-9)), dx * dx).div(MI2_M2).toVar();   // mi^2
      return {
        wbf: pow(da, C.CHANNEL_BF_WIDTH[1]).mul(C.CHANNEL_BF_WIDTH[0] * FT_M),
        dbf: pow(da, C.CHANNEL_BF_DEPTH[1]).mul(C.CHANNEL_BF_DEPTH[0] * FT_M),
        qbf: pow(da, C.CHANNEL_BF_Q[1]).mul(C.CHANNEL_BF_Q[0] * FT3_M3),
      };
    };
    const width = (q, bf) => min(bf.wbf.mul(pow(min(max(q, Qoff), max(bf.qbf, Qoff)).div(max(bf.qbf, Qoff)), b)), dx);
    const pack = (dir, on) => dir.mul(2).add(select(on, float(1), float(0)));
    this.k = {};
    // The flow through each cell now, from the buffer holding the current flows; the direction the
    // most leaves by.
    const makeUpdate = (F) => perCell((i, x, y) => {
      let out = float(0), inn = float(0);
      const f = FD.element(i).toVar(), dir = floor(f.y.mul(0.5)).toVar(), most = float(0).toVar();
      PIPES.forEach((p, k) => {
        const own = F.element(slot(i, p))[p.c].toVar();
        out = out.add(own);
        If(own.greaterThan(most), () => { most.assign(own); dir.assign(float(k)); });
        const back = pipeInside(PIPES[p.opp], x, y, N).inside;
        inn = inn.add(select(back, F.element(slot(idx(x.sub(p.ox), y.sub(p.oy)), p))[p.c], float(0)));
      });
      const q = max(out, inn).toVar(), bf = bankfull(i);
      const wasOn = fract(f.y.mul(0.5)).greaterThan(0.25);
      const qs = f.x.add(q.sub(f.x).mul(float(1).sub(exp(u.dt.div(-C.CHANNEL_HOLD_S))))).toVar();
      const on = select(wasOn, qs.greaterThanEqual(Qoff), qs.greaterThanEqual(Qc));
      FD.element(i).assign(vec4(qs, pack(dir, on), width(q, bf), bf.dbf));
    });
    this.k.updateA = makeUpdate(W.flux); this.k.updateB = makeUpdate(W.flux2);
    // A new landscape's field: the smoothed flow seeded with its base flow at the steady start, R a;
    // the direction the steepest way down (beyond an open edge the slope goes on).
    const R = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / C.SECONDS_PER_YEAR;
    this.k.seed = perCell((i, x, y) => {
      const a = max(lt.qA.element(i).div(max(lt.u.runoff, 1e-9)), dx * dx), q = a.mul(R).toVar(), bf = bankfull(i);
      const z = ground(i).toVar(), dir = float(0).toVar(), best = float(0).toVar();
      const cl = (v) => clamp(v, int(0), int(N - 1));
      PIPES.forEach((p, k) => {
        const { ix, iy, inside } = pipeInside(p, x, y, N);
        const xs = ix ? ix.or((p.ox < 0 ? open.w : open.e).greaterThan(0.5)) : null;
        const ys = iy ? iy.or((p.oy < 0 ? open.n : open.s).greaterThan(0.5)) : null;
        const passable = xs && ys ? xs.and(ys) : (xs ?? ys);
        const zn = select(inside, ground(idx(cl(x.add(p.ox)), cl(y.add(p.oy)))), z.mul(2).sub(ground(idx(cl(x.sub(p.ox)), cl(y.sub(p.oy))))));
        const s = z.sub(zn).div((p.diag ? Math.SQRT2 : 1) * dx);
        If(passable.and(s.greaterThan(best)), () => { best.assign(s); dir.assign(float(k)); });
      });
      FD.element(i).assign(vec4(q, pack(dir, q.greaterThanEqual(Qc)), width(q, bf), bf.dbf));
    });
    // Part 3, soaking in (decision 114): a channel cell's water soaks in through the channel's bed,
    // over its wetted share w / dx of the cell, at the streambed's conductivity (CHANNEL_BED_K),
    // closing as the ground beneath fills to the surface (as the forest floor's, decision 81: a
    // gaining reach, where the water under the ground stands at the bed, takes almost nothing).
    // Over bankfull the floodplain beside it soaks in too, at the ground's own rate. As a
    // multiplier of the water's soaking-in rate, in sources.w (its depth kernel has no room for
    // the field); -1 off the channels. The bed's wetted perimeter is taken as its width (the banks
    // are left out). Run after each update of the field, so a flood's overbank soaking starts at the next.
    this.k.soak = perCell((i) => {
      const f = FD.element(i).toVar(), on = fract(f.y.mul(0.5)).greaterThan(0.25);
      const share = min(f.z.div(dx), 1).toVar(), sat = smoothstep(0, C.ECO_SATURATION_SMOOTH_M, DF.element(i).x);
      const over = W.depth.element(i).greaterThan(share.mul(f.w.mul(float(1).sub(share))));   // over the channel's volume at bankfull (as model/water.js)
      const mult = share.mul(sat).mul(C.CHANNEL_BED_K_M_PER_S / (C.INFILTRATION_DEFAULT_MM_PER_H * 1e-3 / 3600)).add(select(over, float(1).sub(share).mul(W.surface.element(i).x), float(0)));
      W.sources.element(i).w.assign(select(on, mult, float(-1)));
    });
    this.k.clear = perCell((i) => { FD.element(i).assign(vec4(0)); W.sources.element(i).w.assign(-1); });
    // The map overlay (the plant overlay's buffer, as the reading overlays): x the channel's share of
    // the cell's width (0 where there is no channel), y the smoothed flow.
    this._overlayKernel = () => {
      if (!this.k.overlay) {
        const O = this.overlayTarget;
        this.k.overlay = perCell((i) => { const f = FD.element(i), o = O.element(i), on = fract(f.y.mul(0.5)).greaterThan(0.25); O.element(i).assign(vec4(select(on, f.z.div(dx), float(0)), f.x, o.z, o.w)); });
      }
      return this.k.overlay;
    };
  }

  // Beaver dams: a dam is built across the channel, so under its material the channel's bed is not
  // lowered (bankfull depth 0; otherwise the channel would cut a notch through every dam's crest).
  // The beavers call damsChanged() after each dam is built, repaired, breached or removed
  // (model/beaver.js); a removed dam's cells get their channel back at the next update.
  setDams(damCell) {
    const FD = this.field, total = this.terrain.cellCount;
    this.k.underDams = Fn(() => { const i = int(instanceIndex); If(i.lessThan(total).and(damCell.element(i).x.greaterThan(0)), () => { FD.element(i).w.assign(0); }); })().compute(total, [C.WORKGROUP_SIZE]);
  }
  damsChanged() { if (this.k.underDams && !this.frozen) this.renderer.compute(this.k.underDams); }
  // A new landscape: the field from the steady start's base flow (the long-term routing must be current).
  seed() { if (!this.frozen) this.renderer.compute(this.k.underDams ? [this.k.seed, this.k.underDams, this.k.soak] : [this.k.seed, this.k.soak]); this.time = 0; }
  // After a step of the water under the ground, `seconds` of water long.
  afterLayerStep(seconds) {
    if (!(seconds > 0)) return;
    if (this.frozen) { this.renderer.compute(this.k.soak); return; }   // a field set by hand still soaks in as it says
    this.u.dt.value = seconds;
    const k = this.water.cur ? this.k.updateB : this.k.updateA;
    this.renderer.compute(this.k.underDams ? [k, this.k.underDams, this.k.soak] : [k, this.k.soak]);
    this.time += seconds;
  }
  // No channels: the water flows as before the channel (checks of the bare physics).
  clear() { this.renderer.compute(this.k.clear); }
  // The overlay into the plant overlay's buffer (set overlayTarget first).
  updateOverlay() { if (this.overlayTarget) this.renderer.compute(this._overlayKernel()); }
  // Per cell: { flow (smoothed, m^3/s), on (0/1), dir (0-7), width (m), bankfullDepth (m) }.
  async readField() {
    const a = new Float32Array(await this.renderer.getArrayBufferAsync(this.field.value)), n = a.length / 4;
    const flow = new Float32Array(n), on = new Uint8Array(n), dir = new Uint8Array(n), width = new Float32Array(n), bankfullDepth = new Float32Array(n);
    for (let k = 0; k < n; k++) { const y = Math.round(a[4 * k + 1]); flow[k] = a[4 * k]; on[k] = y % 2; dir[k] = y >> 1; width[k] = a[4 * k + 2]; bankfullDepth[k] = a[4 * k + 3]; }
    return { flow, on, dir, width, bankfullDepth };
  }
  // Set the whole field (checks): arrays as readField gives them.
  setField({ flow, on, dir, width, bankfullDepth }) {
    const a = this.field.value.array, n = this.terrain.cellCount;
    for (let k = 0; k < n; k++) { a[4 * k] = flow?.[k] ?? 0; a[4 * k + 1] = 2 * (dir?.[k] ?? 0) + (on?.[k] ? 1 : 0); a[4 * k + 2] = width?.[k] ?? 0; a[4 * k + 3] = bankfullDepth?.[k] ?? 0; }
    this.field.value.needsUpdate = true;
    this.renderer.compute([this.k.touch ??= Fn(() => { this.field.element(0).x.assign(this.field.element(0).x); })().compute(1), this.k.soak]);
  }
  dispose() { /* the field belongs to the water */ }
}
