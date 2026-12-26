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
//   - The channel's direction, its way down (decision 134): the river's topology, the pipe the
//     long-term routing sends the most down (the filled surface's steepest), else the ground's
//     steepest way down. Not the flow: the pipe most water leaves by left 41-47 % of the main
//     stems' consecutive channel cells unlinked, and a river held back by a missing link has to
//     overtop its banks. It changes when the routing does (a ground edit, erosion).
//   - The channel's bed (decision 113, its second part): Lotspeich's bankfull depth, less what the
//     elevation model already cuts. The 10 m DEM resolves part of a stream's channel, so the bed
//     lies max(0, D_bf - CHANNEL_DEM_CUT_M) below the cell's ground, the cut measured along NHD's
//     lines. Not cell by cell: the banks are noisy, and a bed that follows them is pitted (on
//     Doyles River's main stem 104 rises in 325 cells, 34.6 m in all, where the ground has none).
//     The field's w holds that depth.
// The field is updated after each step of the water under the ground (SUB_STEP_S of water on the
// page), not every water step. It lives with the water (Water.channel), whose flux kernel carries
// the channel's flow (part 2, decision 113).
//
// Field, one vec4 a cell: x the smoothed flow (m^3/s), y 2 x the direction (0-7, the pipe's index
// in model/pipes.js) + 1 in a channel cell (+ 0 out), z the channel's width w (m), w the depth of
// its bed below the cell's ground (m).

import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec4, max, min, select, exp, pow, floor, fract, clamp, smoothstep } from 'three/tsl';
import * as C from './constants.js';
import { offMapArea } from './leaf.js';
import { PIPES, pipeInside } from './pipes.js';

const FT_M = 0.3048, FT3_M3 = 0.3048 ** 3, MI2_M2 = 1609.344 ** 2;

export class Channel {
  constructor(renderer, terrain, water, longTerm, subsurface) {
    this.renderer = renderer; this.terrain = terrain; this.water = water; this.longTerm = longTerm; this.subsurface = subsurface;
    this.field = water.channel;
    // Where the scene gives the bed (decision 137: NHD's lines on the 10 m ground, tools/nhd_beds.py):
    // x its depth below the ground (m; a depth, so it moves with the ground), -1 for the bankfull rule;
    // y the way down along the line (0-7, the pipe's index), -1 for the routing's; z the line's
    // drainage area (m^2), -1 for the routing's: the routing on the averaged ground runs beside many
    // of the line's cells (on the overview at 1024, 42 % of those over 100 km^2 had under a tenth of
    // the river's area), and by its area the river would be a brook's width there. w unused.
    this.bedOver = instancedArray(terrain.cellCount, 'vec4');
    this.bedOver.value.array.fill(-1);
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
    // The cell's drainage area (m^2): the line's where the scene gives one, else the routing's.
    const BO = this.bedOver, areaAt = (i) => { const o = BO.element(i).z.toVar(); return select(o.greaterThan(0), o, max(lt.qA.element(i).div(max(lt.u.runoff, 1e-9)), dx * dx)); };
    this._areaAt = areaAt;
    // Lotspeich 2009's bankfull width, depth (m) and discharge (m^3/s) from the cell's drainage area.
    const bankfull = (i) => {
      const da = areaAt(i).div(MI2_M2).toVar();   // mi^2
      return {
        wbf: pow(da, C.CHANNEL_BF_WIDTH[1]).mul(C.CHANNEL_BF_WIDTH[0] * FT_M),
        dbf: pow(da, C.CHANNEL_BF_DEPTH[1]).mul(C.CHANNEL_BF_DEPTH[0] * FT_M),
        qbf: pow(da, C.CHANNEL_BF_Q[1]).mul(C.CHANNEL_BF_Q[0] * FT3_M3),
      };
    };
    const width = (q, bf) => min(bf.wbf.mul(pow(min(max(q, Qoff), max(bf.qbf, Qoff)).div(max(bf.qbf, Qoff)), b)), dx);
    const pack = (dir, on) => dir.mul(2).add(select(on, float(1), float(0)));
    const cl = (v) => clamp(v, int(0), int(N - 1));
    // The bed's depth below the cell's ground: the bankfull depth less what the DEM already cuts.
    const bedDepth = (dbf) => max(dbf.sub(C.CHANNEL_DEM_CUT_M), 0);
    const bedAt = (i, bf) => { const o = BO.element(i).x.toVar(); return select(o.greaterThanEqual(0), o, bedDepth(bf.dbf)); };
    this.k = {};
    // The channel's way down (decision 134): the river's own topology, not the flow. The pipe the
    // long-term routing sends the most down (on the filled surface: its D8 receiver, the steepest),
    // so a link exists because the network says so and the flow along it may run either way
    // (backwater, a pond behind a dam). Where the routing sends nothing on (an open edge's cells, a
    // flat it leaves), the ground's steepest way down, the slope going on beyond an open edge.
    // On a line the scene gives, the line's own order comes first (decision 137): the routing runs on
    // the averaged ground and cuts a river's bends or runs beside it. It holds as long as the water can
    // take it from within the banks: once the next cell's bed stands above this cell's ground (raised by
    // hand, or filled), the routing's way again.
    const LW = lt.weights;
    const downOf = (i, x, y) => {
      const dir = float(0).toVar(), best = float(0).toVar(), way = BO.element(i).y.toVar(), given = way.greaterThanEqual(0).toVar();
      If(given, () => {
        const z = ground(i).toVar();
        dir.assign(way);
        PIPES.forEach((p, k) => {
          If(way.equal(float(k)), () => {
            const { inside } = pipeInside(p, x, y, N), j = idx(cl(x.add(p.ox)), cl(y.add(p.oy)));
            given.assign(inside.not().or(ground(j).sub(max(BO.element(j).x, 0)).lessThanEqual(z)));
          });
        });
      });
      If(given.not(), () => {
      dir.assign(0);
      PIPES.forEach((p, k) => {
        const wk = LW.element(slot(i, p))[p.c];
        If(wk.greaterThan(best), () => { best.assign(wk); dir.assign(float(k)); });
      });
      If(best.lessThanEqual(0), () => {
        const z = ground(i).toVar(), bs = float(0).toVar();
        PIPES.forEach((p, k) => {
          const { ix, iy, inside } = pipeInside(p, x, y, N);
          const xs = ix ? ix.or((p.ox < 0 ? open.w : open.e).greaterThan(0.5)) : null;
          const ys = iy ? iy.or((p.oy < 0 ? open.n : open.s).greaterThan(0.5)) : null;
          const passable = xs && ys ? xs.and(ys) : (xs ?? ys);
          const zn = select(inside, ground(idx(cl(x.add(p.ox)), cl(y.add(p.oy)))), z.mul(2).sub(ground(idx(cl(x.sub(p.ox)), cl(y.sub(p.oy))))));
          const sl = z.sub(zn).div((p.diag ? Math.SQRT2 : 1) * dx);
          If(passable.and(sl.greaterThan(bs)), () => { bs.assign(sl); dir.assign(float(k)); });
        });
      });
      });
      return dir;
    };
    // The flow through each cell now, from the buffer holding the current flows; the way down.
    const makeUpdate = (F) => perCell((i, x, y) => {
      let out = float(0), inn = float(0);
      const f = FD.element(i).toVar(), dir = downOf(i, x, y);
      PIPES.forEach((p) => {
        out = out.add(F.element(slot(i, p))[p.c]);
        const back = pipeInside(PIPES[p.opp], x, y, N).inside;
        inn = inn.add(select(back, F.element(slot(idx(x.sub(p.ox), y.sub(p.oy)), p))[p.c], float(0)));
      });
      const q = max(out, inn).toVar(), bf = bankfull(i);
      const wasOn = fract(f.y.mul(0.5)).greaterThan(0.25);
      const qs = f.x.add(q.sub(f.x).mul(float(1).sub(exp(u.dt.div(-C.CHANNEL_HOLD_S))))).toVar();
      const on = select(wasOn, qs.greaterThanEqual(Qoff), qs.greaterThanEqual(Qc));
      // The width follows the flow over CHANNEL_WIDTH_FOLLOW_S: set at once from the flow of the
      // moment, it squeezed or spread the water in the cell each update, which made a wave, which
      // changed the flow, and big gentle rivers sloshed without end (decision 138). A new channel cell takes it at once.
      const want = width(q, bf), follow = float(1).sub(exp(u.dt.div(-C.CHANNEL_WIDTH_FOLLOW_S)));
      const w = select(wasOn.and(f.z.greaterThan(0)), f.z.add(want.sub(f.z).mul(follow)), want);
      FD.element(i).assign(vec4(qs, pack(dir, on), w, bedAt(i, bf)));
    });
    this.k.updateA = makeUpdate(W.flux); this.k.updateB = makeUpdate(W.flux2);
    // A new landscape's field: the smoothed flow seeded with its base flow at the steady start, R a;
    // the way down as the update's (decision 134).
    const R = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / C.SECONDS_PER_YEAR;
    this.k.seed = perCell((i, x, y) => {
      const q = areaAt(i).mul(R).toVar(), bf = bankfull(i);
      const dir = downOf(i, x, y);
      FD.element(i).assign(vec4(q, pack(dir, q.greaterThanEqual(Qc)), width(q, bf), bedAt(i, bf)));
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
      const share = min(f.z.div(dx), 1).toVar(), sat = smoothstep(0, C.ECO_SATURATION_SMOOTH_M, this.subsurface.saturationAt(i, DF.element(i).x));
      const over = W.depth.element(i).greaterThan(share.mul(f.w));   // over the channel's volume at bankfull (as model/water.js)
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
  // lowered (bed depth 0; otherwise the channel would cut a notch through every dam's crest).
  // The beavers call damsChanged() after each dam is built, repaired, breached or removed
  // (model/beaver.js); a removed dam's cells get their channel back at the next update.
  setDams(damCell) {
    const FD = this.field, total = this.terrain.cellCount;
    this.k.underDams = Fn(() => { const i = int(instanceIndex); If(i.lessThan(total).and(damCell.element(i).x.greaterThan(0)), () => { FD.element(i).w.assign(0); }); })().compute(total, [C.WORKGROUP_SIZE]);
  }
  damsChanged() { if (this.k.underDams && !this.frozen) this.renderer.compute(this.k.underDams); }
  // Which cells a stream runs through by drainage area (from CHANNEL_HEAD_AREA_M2, where the plants keep
  // off its bed too), 1 or 0, into the erosion's buffer: there the bed has its own critical shear (decision
  // 142). Written with the field, since the area follows the routing.
  setStreams(target) {
    this.k.streams = Fn(() => { const i = int(instanceIndex); If(i.lessThan(this.terrain.cellCount), () => { target.element(i).x.assign(select(this._areaAt(i).greaterThanEqual(C.CHANNEL_HEAD_AREA_M2), float(1), float(0))); }); })().compute(this.terrain.cellCount, [C.WORKGROUP_SIZE]);
  }
  // The scene's beds (decision 137): the bed's depth below the ground a cell (m; -1 for the bankfull
  // rule), the way down and the drainage area along its line (m^2; -1 off the lines), or null for the rule everywhere. Before seed(), which reads it.
  setBedOver(over) {
    const a = this.bedOver.value.array, n = this.terrain.cellCount;
    if (over && (over.depth.length !== n || over.way.length !== n || over.area.length !== n)) throw new Error(`Channel.setBedOver: ${over.depth.length} depths and ${over.way.length} ways for ${n} cells`);
    for (let k = 0; k < n; k++) { a[4 * k] = over ? over.depth[k] : -1; a[4 * k + 1] = over ? over.way[k] : -1; a[4 * k + 2] = over ? over.area[k] : -1; a[4 * k + 3] = 0; }
    this.bedOver.value.needsUpdate = true;
    // The lines for the stream card (model/leaf.js streamsWithLines, offMapArea), on the CPU; null without any.
    this.lines = over ? { area: Float32Array.from(over.area), way: Int8Array.from(over.way), order: over.order ? Uint8Array.from(over.order) : new Uint8Array(n) } : null;   // order: the lines' own Strahler order, for the card (0 on a side channel, or not known)
    if (this.lines) this.lines.offMap = offMapArea(this.lines, this.terrain.size);
  }
  // A new landscape: the field from the steady start's base flow (the long-term routing must be current).
  seed() { if (!this.frozen) this.renderer.compute(this.k.underDams ? [this.k.seed, this.k.underDams, this.k.soak] : [this.k.seed, this.k.soak]); if (this.k.streams) this.renderer.compute(this.k.streams); this.time = 0; }
  // After a step of the water under the ground, `seconds` of water long.
  afterLayerStep(seconds) {
    if (!(seconds > 0)) return;
    if (this.frozen) { this.renderer.compute(this.k.soak); return; }   // a field set by hand still soaks in as it says
    this.u.dt.value = seconds;
    const k = this.water.cur ? this.k.updateB : this.k.updateA;
    this.renderer.compute(this.k.underDams ? [k, this.k.underDams, this.k.soak] : [k, this.k.soak]);
    if (this.k.streams) this.renderer.compute(this.k.streams);
    this.time += seconds;
  }
  // No channels: the water flows as before the channel (checks of the bare physics).
  clear() { this.renderer.compute(this.k.clear); }
  // The overlay into the plant overlay's buffer (set overlayTarget first).
  updateOverlay() { if (this.overlayTarget) this.renderer.compute(this._overlayKernel()); }
  // Per cell: { flow (smoothed, m^3/s), on (0/1), dir (0-7), width (m), bedDepth (the bed below the cell's ground, m) }.
  async readField() { return Channel.fieldFrom(new Float32Array(await this.renderer.getArrayBufferAsync(this.field.value))); }
  // The field as readField gives it, from its buffer read back (four floats a cell).
  static fieldFrom(a) {
    const n = a.length / 4;
    const flow = new Float32Array(n), on = new Uint8Array(n), dir = new Uint8Array(n), width = new Float32Array(n), bedDepth = new Float32Array(n);
    for (let k = 0; k < n; k++) { const y = Math.round(a[4 * k + 1]); flow[k] = a[4 * k]; on[k] = y % 2; dir[k] = y >> 1; width[k] = a[4 * k + 2]; bedDepth[k] = a[4 * k + 3]; }
    return { flow, on, dir, width, bedDepth };
  }
  // A spin-up's start (dev/analysis/spin-scenes.mjs; decision 113): each channel cell's channel
  // filled to its uniform-flow depth for the field's flow (R a at a new landscape's seed), by the
  // channel's own Manning formula, Q = (1/n_c) A R^(2/3) S^(1/2) with A = w h, R = A / (w + 2 h)
  // (as the flux kernel), S the bed's slope along the channel's direction (at least
  // CHANNEL_FILL_MIN_SLOPE), at most to bankfull; a cell already deeper keeps its water. So the
  // spin does not spend its days filling the trenches. Returns the m^3 it adds.
  async fillToBaseFlow() {
    const T = this.terrain, N = T.size, dx = T.cellSize, n = N * N;
    const [f, g, d] = await Promise.all([this.readField(), T.readGround(), this.water.readDepthExact()]);
    const nc = C.CHANNEL_N_S_PER_M_1_3, out = Float32Array.from(d);
    let added = 0, cells = 0;
    for (let k = 0; k < n; k++) {
      if (!f.on[k] || !(f.bedDepth[k] > 0) || !(f.width[k] > 0)) continue;
      const p = PIPES[f.dir[k]], i = k % N + p.ox, j = Math.floor(k / N) + p.oy, L = (p.ox && p.oy ? Math.SQRT2 : 1) * dx;
      const m = i >= 0 && j >= 0 && i < N && j < N ? j * N + i : -1, bed = (c) => g[c] - (f.on[c] ? f.bedDepth[c] : 0);
      const S = Math.max(m >= 0 ? (bed(k) - bed(m)) / L : 0, C.CHANNEL_FILL_MIN_SLOPE);   // along the bed (decision 137: where the scene gives the bed, it falls more evenly than the ground)
      const w = f.width[k], hb = f.bedDepth[k], Q = f.flow[k];
      const q = (h) => { const A = w * h; return A * (A / (w + 2 * h)) ** (2 / 3) * Math.sqrt(S) / nc; };
      let h = hb;
      if (q(hb) > Q) { let lo = 0, hi = hb; for (let it = 0; it < 50; it++) { const m = 0.5 * (lo + hi); if (q(m) < Q) lo = m; else hi = m; } h = 0.5 * (lo + hi); }
      const want = w * h / dx;   // the cell's mean depth holding the channel at h (model/water.js, A10)
      if (want > out[k]) { added += (want - out[k]) * dx * dx; out[k] = want; cells++; }
    }
    this.water.setDepth(out);
    return { addedM3: added, cells };
  }
  // The beds as a scene file keeps them (float32 x 5 a line cell: index, depth, way, area, order), null
  // without beds; and back, as setBedOver takes them. An index to 2048 x 2048 is exact in a float32.
  savedBeds() {
    const a = this.bedOver.value.array, n = this.terrain.cellCount, out = [];
    for (let k = 0; k < n; k++) if (a[4 * k] >= 0) out.push(k, a[4 * k], a[4 * k + 1], a[4 * k + 2], this.lines.order[k]);
    return out.length ? new Float32Array(out) : null;
  }
  // values: floats a line cell; 4 in files saved before the order was kept.
  static bedsFrom(a, n, values = 5) {
    const over = { depth: new Float32Array(n).fill(-1), way: new Int8Array(n).fill(-1), area: new Float32Array(n).fill(-1), order: new Uint8Array(n) };
    if (values !== 4 && values !== 5) throw new Error(`beds: ${values} values a cell`);
    if (a.length % values) throw new Error(`beds: ${a.length} values, not ${values} a cell`);
    for (let q = 0; q < a.length; q += values) {
      const k = a[q];
      if (!(k >= 0 && k < n) || !(a[q + 1] >= 0) || !(a[q + 2] >= -1 && a[q + 2] <= 7) || !(a[q + 3] > 0)) throw new Error(`beds: cell ${k} of ${n}, depth ${a[q + 1]}, way ${a[q + 2]}, area ${a[q + 3]}`);
      over.depth[k] = a[q + 1]; over.way[k] = a[q + 2]; over.area[k] = a[q + 3];
      if (values === 5) over.order[k] = a[q + 4];
    }
    return over;
  }
  // A spun-up state's field (open item 45): its smoothed flow, its channel cells, their direction and
  // width as the spin left them; the bed from the seed, which it depends on alone (the drainage area,
  // decision 113). After seed() and after the water's depth and the deficit are set (soak reads them).
  // One readback of the seeded field: at opening only.
  async restoreField({ flow, on, dir, width }) {
    const { bedDepth } = await this.readField();
    this.setField({ flow, on, dir, width, bedDepth });
  }
  // Set the whole field (checks, and restoreField): arrays as readField gives them.
  setField({ flow, on, dir, width, bedDepth }) {
    const a = this.field.value.array, n = this.terrain.cellCount;
    for (let k = 0; k < n; k++) { a[4 * k] = flow?.[k] ?? 0; a[4 * k + 1] = 2 * (dir?.[k] ?? 0) + (on?.[k] ? 1 : 0); a[4 * k + 2] = width?.[k] ?? 0; a[4 * k + 3] = bedDepth?.[k] ?? 0; }
    this.field.value.needsUpdate = true;
    this.renderer.compute([this.k.touch ??= Fn(() => { this.field.element(0).x.assign(this.field.element(0).x); })().compute(1), this.k.soak]);
  }
  dispose() { this.bedOver.value.dispose?.(); /* the field belongs to the water */ }
}
