// Section cut: the ground, soil, water and cut/fill sampled along a line across the landscape,
// for the profile drawn by the interface. The line runs from where the section stroke started
// (terrain.lineStart) to the pointer (terrain.pick); both stay on the GPU. The samples are read
// back a few times a second while the line is drawn (a probe, as CLAUDE.md allows).

import { Fn, If, instancedArray, instanceIndex, int, float, vec2, vec4, clamp, floor, select } from 'three/tsl';
import * as C from './constants.js';

export class Section {
  constructor(renderer, terrain, water) {
    this.renderer = renderer; this.terrain = terrain; this.water = water;
    const S = C.SECTION_SAMPLES;
    // x: ground (m), y: soil (m), z: water depth (m), w: change since the landscape was made (m);
    // element S holds the line's ends (x0, z0, x1, z1).
    this.samples = instancedArray(S + 1, 'vec4');
    const t = terrain, N = t.size, dx = t.cellSize, H = t.height, Z = t.change, T = t.soil, D = water.depth;
    const a = t.lineStart.element(0), b = t.pick.element(0);
    this.k = Fn(() => {
      const k = int(instanceIndex);
      If(k.lessThan(S), () => {
        const f = float(k).div(S - 1);
        const p = a.xz.add(b.xz.sub(a.xz).mul(f));
        const ix = clamp(int(floor(p.x.div(dx))), int(0), int(N - 1)), iy = clamp(int(floor(p.y.div(dx))), int(0), int(N - 1));
        const c = iy.mul(N).add(ix);
        this.samples.element(k).assign(vec4(H.element(c).add(Z.element(c)), T.element(c), D.element(c), Z.element(c)));
      });
      If(k.equal(S), () => { this.samples.element(k).assign(select(a.w.greaterThan(0.5).and(b.w.greaterThan(0.5)), vec4(a.x, a.z, b.x, b.z), vec4(0))); });
    })().compute(S + 1, [64]);
  }
  sample() { this.renderer.compute(this.k); }
  async read() {
    const S = C.SECTION_SAMPLES, a = new Float32Array(await this.renderer.getArrayBufferAsync(this.samples.value));
    const [x0, z0, x1, z1] = a.subarray(4 * S, 4 * S + 4);
    return { S, ground: a, ends: { x0, z0, x1, z1 }, length: Math.hypot(x1 - x0, z1 - z0), ok: !(x0 === 0 && z0 === 0 && x1 === 0 && z1 === 0) };
  }
  dispose() { this.samples.value.dispose?.(); }
}
