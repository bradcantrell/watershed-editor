// A big river between storms runs one way (decision 138; CHANNEL_WIDTH_FOLLOW_S, model/channel.js).
// On the Rivanna overview at 512, from its spun-up state, RUN_S of the page's water, no rain: on the
// links of NHD's lines draining over MIN_KM2, the flow along the bed (this cell's way down, less what
// comes back) read READS times over some minutes. At most MAX_BACK of them may run backwards in any
// reading. With the width set at once from the moment's flow each minute, 41 % of the flattest
// links swung by more than half their mean, and the stream card read anything from nothing to twice normal.
export const name = 'a big river between storms runs one way, without sloshing';

const RUN_S = 3600;        // s of water after opening; chosen (past the start from no flow)
const MIN_KM2 = 1000;      // drainage of the links judged; chosen (where it sloshed most)
const READS = 40, STEPS = 23;   // readings, and water steps between them (about 6 s each, 4 minutes in all; not a divisor of the minute); chosen
const MAX_BACK = 0.05;     // of the links; chosen (about 0.2 before, 0.02-0.03 now)

export async function run(page) {
  const r = await page.evaluate(async ({ RUN_S, MIN_KM2, READS, STEPS }) => {
    const w = window.watershed, C = w.constants, keep = w.state.gridCap, erosion = w.erosion.enabled, { PIPES } = await import('/model/pipes.js');
    try {
      w.state.gridCap = 512; w.pause(); await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-overview/scene.json' });
      if (!w.spun) return { error: 'the overview did not open on its spun-up state' };
      const W = w.water, N = w.terrain.size, q = w.renderer.backend.device.queue, over = w.channel.bedOver.value.array, per = Math.round(C.SUB_STEP_S / W.dt);
      w.erosion.setEnabled(false); W.setRain({ on: false });
      const go = (n) => { W.step(n); w.ecology.afterWater(n * W.dt, 0); w.subsurface.afterWater(n * W.dt); };
      for (let t = 0, b = 0; t < RUN_S; t += C.SUB_STEP_S, b++) { go(per); if (b % 32 === 31) await q.onSubmittedWorkDone(); }
      await q.onSubmittedWorkDone();
      const f = await w.channel.readField(), links = [];
      for (let k = 0; k < N * N; k++) {
        if (!(over[4 * k + 2] > MIN_KM2 * 1e6)) continue;
        const p = PIPES[f.dir[k]], i = k % N + p.ox, j = Math.floor(k / N) + p.oy;
        if (i >= 0 && j >= 0 && i < N && j < N) links.push({ k, m: j * N + i, d: f.dir[k], sum: 0, sq: 0, back: false });
      }
      for (let s = 0; s < READS; s++) {
        go(STEPS); const F = await W.readFlux();
        for (const l of links) { const v = F[8 * l.k + l.d] - F[8 * l.m + PIPES[l.d].opp]; l.sum += v; l.sq += v * v; if (v < 0) l.back = true; }
      }
      const swing = links.map((l) => { const m = l.sum / READS; return Math.sqrt(Math.max(0, l.sq / READS - m * m)) / Math.max(Math.abs(m), 1e-9); });
      return { n: links.length, back: links.filter((l) => l.back).length / links.length, half: swing.filter((v) => v > 0.5).length / links.length };
    } finally { w.erosion.setEnabled(erosion); w.state.gridCap = keep; await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED }); }
  }, { RUN_S, MIN_KM2, READS, STEPS });
  if (r.error) throw new Error(r.error);
  if (!(r.n > 500)) throw new Error(`only ${r.n} links of the river found`);
  if (!(r.back <= MAX_BACK)) throw new Error(`${(r.back * 100).toFixed(1)} % of the river's ${r.n} links run backwards at some moment between storms, over ${MAX_BACK * 100} %`);
  return { river: `${r.n} links over ${MIN_KM2} km2; ${(r.back * 100).toFixed(1)} % run backwards at some moment; ${(r.half * 100).toFixed(1)} % swing by more than half their mean` };
}
