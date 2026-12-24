// A meandering channel carries what Manning says, and its links are the river's own (decisions 133,
// 134; model/water.js's flux kernel, model/channel.js's way down). On made ground, one channel cell
// wide, a path mixing axis and diagonal steps (PATTERN) falling SLOPE along its length, every other
// cell WALL_M over the nearest path cell, out through the open east edge; the plants' effects off,
// no soaking in or evaporation.
// 1. The field set by hand (width, bed, each path cell's way down to the next) and frozen, a spring
//    of Q at the head, at 10 m and 76 m cells, from dry and from full (each cell at Manning's uniform
//    depth): after RUN_S the outflow is Q and the depth halfway down is Manning's, each to TOL.
//    Before decision 133 the mean of each pipe's old flow with the same pipe in the cells along its
//    line, off the river at every bend, kept the channel at 0.01-0.07 of Q.
// 2. The field as the page makes it: the path's cells from where they drain the channels' head area
//    down are channel cells (at least MIN_CHANNEL_SHARE of the path, the last cell one), and every
//    one's way down is the next path cell (the routing's), at both cell sizes.
// 3. The east edge walled and a spring at the path's foot: the water runs back up the channel, and
//    every way down stays as it was with the wall up (the topology, not the flow, decision 134).
export const name = 'a meandering channel carries what Manning says, along its own links, the right way down when backed up';

const N = 256, WALL_M = 5, Y0 = 64;   // cells (the smallest grid), m, the path's first row; chosen
const PATTERN = [[1, 0], [1, 0], [1, 1], [1, 0], [1, -1], [1, 1], [1, 1], [1, 0]];   // the meander's steps; chosen
const SET = {
  10: { w: 3, hb: 0.7, S: 0.005, Q: 0.5, runS: 3 * 3600 },     // as check 93; chosen
  76: { w: 16, hb: 3, S: 4.7e-4, Q: 10, runS: 24 * 3600 },     // the Rivanna at Palmyra (decision 133); chosen
};
const TOL = 0.01;          // relative, on the outflow and on Manning's flow at the depth found; chosen
const BACKED_S = 3600;     // s of water with the east edge walled; chosen
const MIN_CHANNEL_SHARE = 0.5;   // of the path's cells channel cells as the page makes the field; chosen (the head drains less than the channels' head area)

export async function run(page) {
  const out = {};
  for (const dx of [10, 76]) {
    const r = await page.evaluate(async ({ N, DX, WALL_M, Y0, PATTERN, P0, BACKED_S }) => {
      const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, { PIPES } = await import('/model/pipes.js');
      const pipe = (ox, oy) => PIPES.findIndex((p) => p.ox === ox && p.oy === oy);
      const cells = [[0, Y0]]; for (let s = 0, i = 0, j = Y0; i < N - 1; s++) { i += PATTERN[s % PATTERN.length][0]; j += PATTERN[s % PATTERN.length][1]; cells.push([i, j]); }
      const zPath = new Float64Array(cells.length); let L = 0;
      for (let s = cells.length - 1; s >= 0; s--) { zPath[s] = 100 + L * P0.S; if (s > 0) L += Math.hypot(cells[s][0] - cells[s - 1][0], cells[s][1] - cells[s - 1][1]) * DX; }
      const heights = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let best = Infinity, z = 0; cells.forEach(([a, b], s) => { const d = Math.max(Math.abs(a - i), Math.abs(b - j)); if (d < best) { best = d; z = zPath[s]; } }); heights[j * N + i] = z + (best === 0 ? 0 : WALL_M); }
      const ks = cells.map(([i, j]) => j * N + i), nextDir = cells.map(([i, j], s) => (s + 1 < cells.length ? pipe(cells[s + 1][0] - i, cells[s + 1][1] - j) : pipe(1, 0)));
      const qm = (h) => { const A = P0.w * h; return A * (A / (P0.w + 2 * h)) ** (2 / 3) * Math.sqrt(P0.S) / C.CHANNEL_N_S_PER_M_1_3; };
      let lo = 0, hi = 50; for (let it = 0; it < 80; it++) { const m = (lo + hi) / 2; if (qm(m) < P0.Q) lo = m; else hi = m; }
      const hM = (lo + hi) / 2, res = { hM, runs: {} };
      const open = async () => {
        await w.newLandscape({ kind: 'heights', data: { size: N, cellSize: DX, heights }, plants: 'bare' });
        w.setWalls({ west: true, north: true, south: true, east: false });
        w.erosion.setEnabled(false); w.ecology.setFeedbacks(false);
        w.water.setInfiltration(0); w.water.setEvaporation(0); w.water.setRain({ on: false });
      };
      const steps = async (sec) => { const n = Math.round(sec / w.water.dt); for (let s = 0; s < n; s += 2000) { w.water.step(Math.min(2000, n - s)); await q.onSubmittedWorkDone(); } };
      try {
        // 1. Set by hand.
        for (const start of ['dry', 'full']) {
          await open();
          const ch = w.channel; ch.frozen = true;
          const n = N * N, on = new Uint8Array(n), dir = new Uint8Array(n), width = new Float32Array(n), bedDepth = new Float32Array(n);
          ks.forEach((k, s) => { on[k] = 1; width[k] = P0.w; bedDepth[k] = P0.hb; dir[k] = nextDir[s]; });
          ch.setField({ on, dir, width, bedDepth });
          if (start === 'full') { const d = new Float32Array(n); for (const k of ks) d[k] = Math.min(hM, P0.hb) * P0.w / DX + Math.max(hM - P0.hb, 0); w.water.setDepth(d); }
          const sp = new Float32Array(n); sp[ks[1]] = P0.Q; w.water.setSpringField(sp);
          await steps(P0.runS);
          const d = await w.water.readDepthExact(), ro = await w.water.readout(), full = P0.w * P0.hb / DX, km = ks[Math.floor(ks.length / 2)];
          const h = d[km] <= full ? d[km] * DX / P0.w : P0.hb + d[km] - full;
          res.runs[start] = { out: ro.discharge.total, h, qAtH: qm(Math.min(h, P0.hb)) };
          ch.frozen = false;
        }
        // 2. As the page makes it.
        await open();
        const f0 = await w.channel.readField();
        res.live = { channel: ks.filter((k) => f0.on[k]).length, last: !!f0.on[ks[ks.length - 1]], down: ks.slice(0, -1).filter((k, s) => f0.on[k] && f0.dir[k] === nextDir[s]).length, onButLast: ks.slice(0, -1).filter((k) => f0.on[k]).length, of: ks.length };
        // 3. Backed up: the east edge walled and the spring at the path's foot, so the water runs back up the channel.
        w.setWalls({ west: true, north: true, south: true, east: true });
        for (let s = 0; s < 2; s++) w.subsurface.afterWater(C.SUB_STEP_S);
        await q.onSubmittedWorkDone();
        const fW = await w.channel.readField();   // the way down with the wall (the routing follows the edges)
        const sp = new Float32Array(N * N); sp[ks[ks.length - 2]] = P0.Q; w.water.setSpringField(sp);
        await steps(BACKED_S);
        for (let s = 0; s < 4; s++) { w.subsurface.afterWater(C.SUB_STEP_S); }
        await q.onSubmittedWorkDone();
        const f1 = await w.channel.readField(), fl = await w.water.readFlux(), d1 = await w.water.readDepthExact();
        const at = (k, p) => 8 * k + (PIPES[p].buf === 'A' ? 0 : 4) + 'xyzw'.indexOf(PIPES[p].c);
        let backward = 0; for (let s = 1; s + 1 < ks.length; s++) { const k = ks[s], m = ks[s + 1]; if (fl[at(m, PIPES[nextDir[s]].opp)] > fl[at(k, nextDir[s])]) backward++; }
        res.backed = { kept: ks.slice(0, -1).filter((k, s) => f1.dir[k] === fW.dir[k]).length, of: ks.length - 1, backward, endDepth: d1[ks[ks.length - 2]] };
        return res;
      } finally { w.channel.frozen = false; await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED }); }
    }, { N, DX: dx, WALL_M, Y0, PATTERN, P0: SET[dx], BACKED_S });
    const P0 = SET[dx];
    for (const [start, x] of Object.entries(r.runs)) {
      if (Math.abs(x.out - P0.Q) / P0.Q > TOL) throw new Error(`${dx} m, from ${start}: ${x.out.toFixed(4)} m3/s left the meander, the spring gives ${P0.Q}`);
      if (Math.abs(x.qAtH - P0.Q) / P0.Q > TOL) throw new Error(`${dx} m, from ${start}: the depth halfway down ${x.h.toFixed(4)} m carries ${x.qAtH.toFixed(4)} m3/s by Manning, the spring gives ${P0.Q} (Manning's depth ${r.hM.toFixed(4)} m)`);
    }
    if (!(r.live.channel >= MIN_CHANNEL_SHARE * r.live.of) || !r.live.last) throw new Error(`${dx} m: ${r.live.channel} of the meander's ${r.live.of} cells are channel cells as the page makes the field${r.live.last ? '' : ', the last not one'}`);
    if (r.live.down !== r.live.onButLast) throw new Error(`${dx} m: ${r.live.onButLast - r.live.down} of the meander's ${r.live.onButLast} channel cells have a way down that is not the next cell`);
    if (!(r.backed.backward > 0)) throw new Error(`${dx} m: walled at its end, no stretch of the meander ran back up (the backed-up case is not tested)`);
    if (r.backed.kept !== r.backed.of) throw new Error(`${dx} m: backed up, ${r.backed.of - r.backed.kept} of ${r.backed.of} cells turned their way down`);
    out[`at${dx}m`] = `${Object.entries(r.runs).map(([s, x]) => `from ${s}: ${x.out.toFixed(3)} of ${P0.Q} m3/s out, depth ${x.h.toFixed(3)} m (Manning ${r.hM.toFixed(3)}, ${((x.qAtH / P0.Q - 1) * 100).toFixed(2)} %)`).join('; ')}; as the page makes it, ${r.live.channel} of ${r.live.of} cells channel cells, each way down the next; walled, ${r.backed.backward} stretches running back up, every way down kept`;
  }
  return out;
}
