// A channel inside the cell (open item 13; docs/PLAN-SUBGRID-CHANNEL.md; decisions 107, 110, 112).
//
// Part 1, the field: which cells carry a stream, and how wide its channel is.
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
// The field is updated after each step of the water under the ground (SUB_STEP_S of water on the
// page), not every water step. The water's kernels read it from part 2 on.
//
// Field, one vec4 a cell: x the smoothed flow (m^3/s), y 1 in a channel cell and 0 out, z the
// channel's width w (m), w its bankfull depth (m).

import { Fn, If, instancedArray, uniform, instanceIndex, int, float, vec4, max, min, select, exp, pow } from 'three/tsl';
import * as C from './constants.js';
import { PIPES, pipeInside } from './pipes.js';

const FT_M = 0.3048, FT3_M3 = 0.3048 ** 3, MI2_M2 = 1609.344 ** 2;

export class Channel {
  constructor(renderer, terrain, water, longTerm) {
    this.renderer = renderer; this.terrain = terrain; this.water = water; this.longTerm = longTerm;
    this.field = instancedArray(terrain.cellCount, 'vec4');
    this.u = { dt: uniform(C.SUB_STEP_S) };
    this.time = 0;
    this._build();
    this.renderer.compute(this.k.clear);
  }

  _build() {
    const t = this.terrain, N = t.size, dx = t.cellSize, total = t.cellCount, W = this.water, lt = this.longTerm, FD = this.field, u = this.u;
    const wg = [C.WORKGROUP_SIZE];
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
    this.k = {};
    // The flow through each cell now, from the buffer holding the current flows.
    const makeUpdate = (F) => perCell((i, x, y) => {
      let out = float(0), inn = float(0);
      for (const p of PIPES) {
        out = out.add(F.element(slot(i, p))[p.c]);
        const back = pipeInside(PIPES[p.opp], x, y, N).inside;
        inn = inn.add(select(back, F.element(slot(idx(x.sub(p.ox), y.sub(p.oy)), p))[p.c], float(0)));
      }
      const q = max(out, inn).toVar(), f = FD.element(i).toVar(), bf = bankfull(i);
      const qs = f.x.add(q.sub(f.x).mul(float(1).sub(exp(u.dt.div(-C.CHANNEL_HOLD_S))))).toVar();
      const on = select(f.y.greaterThan(0.5), qs.greaterThanEqual(Qoff), qs.greaterThanEqual(Qc));
      FD.element(i).assign(vec4(qs, select(on, float(1), float(0)), width(q, bf), bf.dbf));
    });
    this.k.updateA = makeUpdate(W.flux); this.k.updateB = makeUpdate(W.flux2);
    // A new landscape's field: the smoothed flow seeded with its base flow at the steady start, R a.
    const R = C.SUB_START_RECHARGE_MM_PER_YR * 1e-3 / C.SECONDS_PER_YEAR;
    this.k.seed = perCell((i) => {
      const a = max(lt.qA.element(i).div(max(lt.u.runoff, 1e-9)), dx * dx), q = a.mul(R).toVar(), bf = bankfull(i);
      FD.element(i).assign(vec4(q, select(q.greaterThanEqual(Qc), float(1), float(0)), width(q, bf), bf.dbf));
    });
    this.k.clear = perCell((i) => { FD.element(i).assign(vec4(0)); });
    // The map overlay (the plant overlay's buffer, as the reading overlays): x the channel's share of
    // the cell's width (0 where there is no channel), y the smoothed flow.
    const OD = () => this.overlayTarget;
    this.k.overlay = null;
    this._overlayKernel = () => {
      if (!this.k.overlay) {
        const O = OD();
        this.k.overlay = perCell((i) => { const f = FD.element(i), o = O.element(i); O.element(i).assign(vec4(f.y.mul(f.z).div(dx), f.x, o.z, o.w)); });
      }
      return this.k.overlay;
    };
  }

  // A new landscape: the field from the steady start's base flow (the long-term routing must be current).
  seed() { this.renderer.compute(this.k.seed); this.time = 0; }
  // After a step of the water under the ground, `seconds` of water long.
  afterLayerStep(seconds) {
    if (!(seconds > 0)) return;
    this.u.dt.value = seconds;
    this.renderer.compute(this.water.cur ? this.k.updateB : this.k.updateA);
    this.time += seconds;
  }
  // The overlay into the plant overlay's buffer (set overlayTarget first).
  updateOverlay() { if (this.overlayTarget) this.renderer.compute(this._overlayKernel()); }
  // Per cell: { flow (smoothed, m^3/s), on (0/1), width (m), bankfullDepth (m) } as four arrays.
  async readField() {
    const a = new Float32Array(await this.renderer.getArrayBufferAsync(this.field.value)), n = a.length / 4;
    const flow = new Float32Array(n), on = new Uint8Array(n), width = new Float32Array(n), bankfullDepth = new Float32Array(n);
    for (let k = 0; k < n; k++) { flow[k] = a[4 * k]; on[k] = a[4 * k + 1] > 0.5 ? 1 : 0; width[k] = a[4 * k + 2]; bankfullDepth[k] = a[4 * k + 3]; }
    return { flow, on, width, bankfullDepth };
  }
  dispose() { this.field.value.dispose?.(); }
}
