// Reading the watershed on the map (stage 4 part 2): the time to the edge and the stream order,
// worked out on the CPU (model/leaf.js, in model/readingWorker.js) and uploaded once, and the
// streams by their live flow, from the water on the GPU each frame they are drawn. No readback here.
//
// Each frame one of these is shown, a kernel writes it into the plant overlay's buffer, which the
// view already reads (the plant overlays are not drawn meanwhile): x the time to the edge (s; -1 not
// yet worked out, READING_NO_WAY_OUT where the water has no way out), y the stream order (0 off the
// network; on the map a cell off it takes the highest order within u.dilate cells, so one-cell streams
// draw a few pixels wide), z the streams' flow (m^3/s; on the map widened by flow, below).
//
// The streams are the network above the stream threshold (the order's cells, from the routing on the
// CPU) and the channel cells (model/channel.js, on the GPU, so they show before the order is worked
// out), with whatever flows in them now, at least STREAM_FLOW_MIN_M3_PER_S, so they show at base
// flow too; and off them, any cell carrying more than STREAM_OFF_NETWORK_M3_PER_S, as runoff
// gathers in a storm.
import { Fn, If, instancedArray, instanceIndex, uniform, int, float, vec2, vec4, max, clamp, log, select, fract } from 'three/tsl';
import * as C from './constants.js';

export const READING_NO_WAY_OUT = 1e30;         // s, written where the water never reaches the edge
export const STREAM_FLOW_MIN_M3_PER_S = C.CHANNEL_Q_M3_PER_S * C.CHANNEL_OFF_SHARE;   // m^3/s through a cell (depth x speed x cell width): the bottom of the streams' colours and widths, the smallest flow of a channel cell (3.4e-4)
export const STREAM_FLOW_MAX_M3_PER_S = 20;      // m^3/s at which a stream draws at its widest and darkest; chosen
export const STREAM_OFF_NETWORK_M3_PER_S = 0.05; // m^3/s; off the network, a cell carrying more is drawn as a stream; chosen (in a 30 mm/h storm on Doyles, 1 % of the hillside cells)
export const STREAM_MAX_CELLS = 3;               // cells a stream may be widened by on each side (the kernel's window); chosen

export class Reading {
  constructor(renderer, terrain, water, ecology) {
    this.renderer = renderer; this.terrain = terrain; this.water = water; this.ecology = ecology;
    const n = terrain.cellCount;
    this.data = instancedArray(n, 'vec4');   // x time to the edge (s), y stream order, z the cell's own flow (m^3/s, each frame streams are drawn)
    this.u = { mode: uniform(0), dilate: uniform(0), widenMin: uniform(0), widenMax: uniform(0) };
    this.hasTimes = false; this.hasOrder = false;
    this._build();
    this.clear();
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, idx = t._idx, u = this.u, D = this.data;
    const perCell = (body) => Fn(() => { const i = int(instanceIndex); If(i.lessThan(total), () => body(i, i.mod(N), i.div(N))); })().compute(total, [C.WORKGROUP_SIZE]);
    const depth = this.water.depth, vel = this.water.velocity, OD = this.ecology.overlayData, CH = this.water.channel;
    this.k = {};
    // The flow through each cell, depth x speed x the cell's width (m^3/s), where it draws as a
    // stream: on the network (at least the bottom of the scale), or off it over STREAM_OFF_NETWORK.
    this.k.flow = perCell((i) => {
      const d = D.element(i), q = max(depth.element(i), 0).mul(vel.element(i).xy.length()).mul(dx), c = CH.element(i).y;
      const onNet = d.y.greaterThan(0.5).or(c.greaterThan(0.5).and(fract(c.mul(0.5)).greaterThan(0.25)));
      const z = select(onNet, max(q, STREAM_FLOW_MIN_M3_PER_S), select(q.greaterThan(STREAM_OFF_NETWORK_M3_PER_S), q, float(0)));
      D.element(i).assign(vec4(d.x, d.y, z, d.w));
    });
    // A stream of flow q widens to widenMin + (widenMax - widenMin) x its share of the log range,
    // in cells either side: each cell takes the largest flow that reaches it.
    const lo = Math.log(STREAM_FLOW_MIN_M3_PER_S), span = Math.log(STREAM_FLOW_MAX_M3_PER_S) - lo;
    const reach = (q) => u.widenMin.add(u.widenMax.sub(u.widenMin).mul(clamp(log(max(q, 1e-12)).sub(lo).div(span), 0, 1)));
    const inGrid = (xx, yy) => xx.greaterThanEqual(0).and(xx.lessThan(N)).and(yy.greaterThanEqual(0)).and(yy.lessThan(N));
    this.k.overlay = perCell((i, x, y) => {
      const o = OD.element(i), d = D.element(i);
      const order = d.y.toVar(), q = d.z.toVar();
      If(u.mode.equal(2).and(order.lessThan(0.5)).and(u.dilate.greaterThan(0)), () => {
        for (let oy = -STREAM_MAX_CELLS; oy <= STREAM_MAX_CELLS; oy++) for (let ox = -STREAM_MAX_CELLS; ox <= STREAM_MAX_CELLS; ox++) {
          if (!ox && !oy) continue;
          const xx = x.add(ox), yy = y.add(oy);
          If(float(Math.max(Math.abs(ox), Math.abs(oy))).lessThanEqual(u.dilate).and(inGrid(xx, yy)), () => { order.assign(max(order, D.element(idx(xx, yy)).y)); });
        }
      });
      If(u.mode.equal(0).and(u.widenMax.greaterThan(0)), () => {
        for (let oy = -STREAM_MAX_CELLS; oy <= STREAM_MAX_CELLS; oy++) for (let ox = -STREAM_MAX_CELLS; ox <= STREAM_MAX_CELLS; ox++) {
          if (!ox && !oy) continue;
          const xx = x.add(ox), yy = y.add(oy), r = Math.hypot(ox, oy) - 0.5;
          If(inGrid(xx, yy), () => {
            const qn = D.element(idx(xx, yy)).z;
            If(qn.greaterThan(q).and(reach(qn).greaterThanEqual(r)), () => { q.assign(qn); });
          });
        }
      });
      OD.element(i).assign(vec4(d.x, order, q, o.w));
    });
  }

  // No times or orders yet (a new landscape): the overlays draw the ground until they come.
  clear() {
    const a = this.data.value.array;
    for (let k = 0; k < a.length; k += 4) { a[k] = -1; a[k + 1] = 0; a[k + 2] = 0; a[k + 3] = 0; }
    this.data.value.needsUpdate = true;
    this.hasTimes = false; this.hasOrder = false;
  }
  // The CPU's results, one per cell: time (s, Infinity where there is no way out; null: unchanged)
  // and order.
  setData(time, order) {
    const a = this.data.value.array, n = this.terrain.cellCount;
    if ((time && time.length !== n) || order.length !== n) throw new Error(`Reading.setData: ${time?.length} times and ${order.length} orders for ${n} cells`);
    for (let k = 0; k < n; k++) { if (time) { const t = time[k]; a[4 * k] = Number.isFinite(t) ? t : READING_NO_WAY_OUT; } a[4 * k + 1] = order[k]; }
    this.data.value.needsUpdate = true;
    if (time) this.hasTimes = true;
    this.hasOrder = true;
  }
  // Each frame one is drawn: mode 'streams' (with the widths in cells), 'edgetime' or 'order'
  // (with the dilation in cells).
  update(mode, { dilate = 0, widenMin = 0, widenMax = 0 } = {}) {
    this.u.mode.value = mode === 'streams' ? 0 : mode === 'edgetime' ? 1 : 2;
    this.u.dilate.value = dilate; this.u.widenMin.value = widenMin; this.u.widenMax.value = widenMax;
    this.renderer.compute(mode === 'streams' ? [this.k.flow, this.k.overlay] : this.k.overlay);
  }
  // One still set of what the time to the edge is worked out from, copied on the GPU in one frame
  // (decision 129): read back one buffer a frame, as before (open item 36), the water moved on while
  // they were read and the times mixed its moments, up to ~500 s of water apart at 1024 on Doyles.
  // Built the first time it is wanted, 88 bytes a cell (352 MiB at 2048 on the GPU, and three.js's
  // copy of each buffer in the page's memory), and freed with the landscape. The pipes' flows are in it
  // for the ponds' outflow (open item 44).
  // Returns true once the copy is made; false where its buffers cannot be had (out of memory, or
  // forceSnapshotFailure set by a check): a console warning, once, and the caller reads the water's
  // own buffers as before.
  async snapshot() {
    if (this.snapFailed || this.disposed) return false;
    const first = !this.snap, device = this.renderer.backend.device;
    try {
      if (this.forceSnapshotFailure) throw new Error('a failure forced by a check');
      if (first) { this._buildSnapshot(); device.pushErrorScope('out-of-memory'); device.pushErrorScope('validation'); }
      this.renderer.compute([...this.snap.k[this.ecology.side], this.snap.flux[this.water.currentFlux === this.water.flux ? 0 : 1]]);
      if (first) {
        const [v, m] = [await device.popErrorScope(), await device.popErrorScope()];
        if (v || m) throw new Error((m || v).message);
      }
      return true;
    } catch (e) {
      this._dropSnapshot(); this.snapFailed = true;
      console.warn(`watershed: no room for a still copy of the water (${e.message}); the time to the edge reads it as it moves`);
      return false;
    }
  }
  _dropSnapshot() { if (this.snap) for (const node of Object.values(this.snap.b)) node.value.dispose?.(); this.snap = null; }
  _buildSnapshot() {
    const t = this.terrain, n = t.cellCount, W = this.water, E = this.ecology;
    const b = { ground: instancedArray(n, 'float'), depth: instancedArray(n, 'float'), vel: instancedArray(n, 'vec2'), coverA: instancedArray(n, 'vec4'), coverW: instancedArray(n, 'float'), use: instancedArray(n, 'float'), chan: instancedArray(n, 'vec4'), fluxA: instancedArray(n, 'vec4'), fluxD: instancedArray(n, 'vec4') };
    // Three kernels, dispatched together (one submission, no water step between them): one would bind
    // 15 storage buffers, over WebGPU's default of 8 a stage.
    const perCell = (body) => Fn(() => { const i = int(instanceIndex); If(i.lessThan(n), () => body(i)); })().compute(n, [C.WORKGROUP_SIZE]);
    const water = perCell((i) => {
      b.ground.element(i).assign(t.height.element(i).add(t.change.element(i)));   // as Terrain.readGround: height + change
      b.depth.element(i).assign(W.depth.element(i));
      b.vel.element(i).assign(vec2(W.velocity.element(i).x, W.velocity.element(i).y));
    });
    const plants = (side) => perCell((i) => {
      b.coverA.element(i).assign(E.cover[side].element(i));
      b.coverW.element(i).assign(E.coverW[side].element(i));
      b.use.element(i).assign(E.landuse.element(i));
    });
    const chan = perCell((i) => { b.chan.element(i).assign(W.channel.element(i)); });
    const copy = (side) => [water, plants(side), chan];
    // The pipes' flows from whichever of the water's two flow buffers holds the current ones.
    const flux = (F) => perCell((i) => { b.fluxA.element(i).assign(F.element(i.mul(2))); b.fluxD.element(i).assign(F.element(i.mul(2).add(1))); });
    this.snap = { b, k: [copy(0), copy(1)], flux: [flux(W.flux), flux(W.flux2)] };
  }
  // One part of the last snapshot (Float32Array): ground, depth, vel (x and z a cell), coverA,
  // coverW, use, chan (as the channel's field), fluxA and fluxD (the axis and diagonal pipes' flows,
  // m^3/s, in PIPES' order).
  // null once disposed (a new landscape opened while a call read it).
  async readSnapshot(part) {
    if (this.disposed) return null;
    if (!this.snap) throw new Error('Reading.readSnapshot: no snapshot taken');
    const node = this.snap.b[part];
    if (!node) throw new Error(`Reading.readSnapshot: no part '${part}'`);
    const a = await this.renderer.getArrayBufferAsync(node.value);
    return this.disposed ? null : new Float32Array(a);
  }
  dispose() { this.disposed = true; this.data.value.dispose?.(); this._dropSnapshot(); }
}
