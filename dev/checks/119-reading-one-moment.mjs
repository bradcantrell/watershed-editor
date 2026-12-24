// The time to the edge is worked out from one moment of the water (decision 129). Its inputs are read
// back one a frame (open item 36); before, the water moved on while they were read and the field mixed
// its moments. They are now copied on the GPU in one frame (Reading.snapshot) and read from the copy,
// one updateReading at a time.
// On Doyles River at 512:
// 1. before the water has run LEAF_KNOWN_AFTER_S, updateReading gives no times (as the leaf);
// 2. with the water stopped and the page's own loop running, the field is worked out here from its
//    inputs read at once (edgeTimes, as the worker). Then updateReading is called, and after its first
//    readback the water is changed (FLOOD_M more everywhere, a fast clock forced) and the page's loop
//    asked to refresh, so its own updateReading starts during the reads. The field that call gives
//    must be the one from before the flood: the same cells with no way out, every other cell's time
//    within SAME_TOL;
// 3. guards: the flood changes the field (at least MIN_CHANGED cells), the page's loop did start its
//    refresh during the reads, and the water did not move otherwise;
// 4. without room for the copy (forced), updateReading still gives times, read as before, and says so
//    on the console.
export const name = 'the time to the edge is worked out from one moment of the water';

const FLOOD_M = 0.5;         // m of water added everywhere after the first readback; chosen (floods every hollow, so the field changes)
const SAME_TOL = 1e-6;       // relative; the same inputs through the same code (float32 times); chosen
const MIN_CHANGED = 1000;    // cells whose time the flood must change for the check to tell; chosen (0.4 % of 512^2)
const KNOWN_MAX_CALLS = 200; // calls of 200 water steps at most while the water starts to move; chosen
const LOOP_WAIT_MS = 30000;  // ms at most for the page's loop to finish a refresh; chosen

export async function run(page) {
  const r = await page.evaluate(async (P) => {
    const w = window.watershed, L = await import('/model/leaf.js'), st = w.state, keepCap = st.gridCap, keepRunning = st.running, keepWater = st.waterRunning;
    const rb = w.renderer, orig = rb.getArrayBufferAsync, origWarn = console.warn;
    const res = { problems: [] };
    const until = async (ok, what) => { const t0 = performance.now(); while (!ok()) { if (performance.now() - t0 > P.LOOP_WAIT_MS) throw new Error(`waited ${P.LOOP_WAIT_MS} ms for ${what}`); w.activity.wake(); await new Promise((f) => requestAnimationFrame(f)); } };
    try {
      st.gridCap = 512;
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      w.pause();
      const T = w.terrain, N = T.size, dx = T.cellSize, q = rb.backend.device.queue;
      res.N = N;
      // 1. Not before the water moves.
      if (!(w.water.sinceDepthSet < L.LEAF_KNOWN_AFTER_S)) res.problems.push(`the scene opened with ${w.water.sinceDepthSet} s since its water was set (under ${L.LEAF_KNOWN_AFTER_S} wanted, to test the wait)`);
      else {
        const early = await w.updateReading({ times: true });
        res.early = early;
        if (!early?.unknown || w.reading.hasTimes) res.problems.push(`at ${w.water.sinceDepthSet.toFixed(0)} s of water updateReading gave ${JSON.stringify(early && { stats: early.stats, unknown: early.unknown })}, hasTimes ${w.reading.hasTimes} (no times wanted before ${L.LEAF_KNOWN_AFTER_S} s)`);
      }
      for (let s = 0; w.water.sinceDepthSet < L.LEAF_KNOWN_AFTER_S; s++) { if (s > P.KNOWN_MAX_CALLS) return { error: `the water did not run ${L.LEAF_KNOWN_AFTER_S} s` }; w.water.step(200); await q.onSubmittedWorkDone(); }
      // 2. The water stopped, the page's loop running; its first refresh of the overlay let finish.
      w.setWaterRunning(false); w.resume();
      w.sidebar.choose('overlay', 'edgetime');
      await until(() => w.reading.hasTimes && !w.readingState.busy, "the page's first time to the edge");
      const t0 = w.water.time;
      const lc = st.landcover && st.landcover.length === N * N ? st.landcover : null;
      const fieldOf = async () => {
        const [ground, depth, velRaw, cov, use, chan, fi] = await Promise.all([T.readGround(), w.water.readDepth(), w.water.readVelocityRaw(), w.ecology.readCover(), w.ecology.readLanduse(), w.channel.readField(), w.water.readFlux()]);
        const vel = new Float32Array(2 * N * N); for (let k = 0; k < N * N; k++) { vel[2 * k] = velRaw[4 * k]; vel[2 * k + 1] = velRaw[4 * k + 1]; }
        const open = T.openEdges, filled = L.filledGround(ground, N, open), { area, rec } = L.drainageArea(filled, N, dx);
        return { depth, field: L.edgeTimes({ N, dx, ground, filled, area, rec, depth, vel, open, chan, flux: { i: fi }, sheetN: (k) => L.sheetNAt(cov.a, cov.w, use, lc, k), paved: (k) => L.pavedAt(lc, k) }) };
      };
      const A = await fieldOf();
      let calls = 0, flooded = false, loopStarted = false;
      rb.getArrayBufferAsync = async function (...args) {
        const out = await orig.apply(this, args);
        calls++;
        if (calls === 1) {
          const keepSet = w.water.depthSetAt;   // the flood is not a new start: the page's loop still wants times
          w.water.setDepth(Float32Array.from(A.depth, (v) => v + P.FLOOD_M)); w.water.depthSetAt = keepSet;
          await q.onSubmittedWorkDone(); flooded = true;
          w.readingState.force = true; w.activity.wake();
        } else if (w.readingState.busy) loopStarted = true;
        return out;
      };
      let info, got;
      try { info = await w.updateReading({ times: true }); got = w.readingState.time; } finally { rb.getArrayBufferAsync = orig; }
      if (!flooded) return { error: `the water was not flooded during the reads (${calls} readbacks)` };
      if (!info || info.unknown) return { error: `updateReading gave no times after the water ran (${JSON.stringify(info)})` };
      if (!got || got.length !== N * N) return { error: `the page kept no times (${got && got.length})` };
      res.still = w.readingState.still;
      await until(() => !w.readingState.busy, "the page's own refresh");
      res.loopStarted = loopStarted; res.moved = w.water.time - t0;
      const B = await fieldOf();   // the field of the flooded water
      const compare = (x, y) => {
        let finiteDiffers = 0, worst = 0, at = -1, changed = 0;
        for (let k = 0; k < N * N; k++) {
          const a = x[k], b = y[k], fa = Number.isFinite(a), fb = Number.isFinite(b);
          if (fa !== fb) { finiteDiffers++; changed++; continue; }
          if (!fa) continue;
          const e = Math.abs(a - b) / Math.max(Math.abs(b), 1);
          if (e > worst) { worst = e; at = k; }
          if (e > 1e-3) changed++;
        }
        return { finiteDiffers, worst, at: at >= 0 ? [at % N, Math.floor(at / N)] : null, changed };
      };
      res.pageVsBefore = compare(got, A.field);
      res.floodVsBefore = compare(B.field, A.field);
      let none = 0; for (let k = 0; k < N * N; k++) if (!Number.isFinite(A.field[k])) none++;
      res.noWayBefore = none / (N * N);
      res.readbacks = calls;
      // 4. No room for the copy: the water's own buffers, and a warning.
      const warned = [];
      console.warn = (...a) => { warned.push(a.join(' ')); origWarn.apply(console, a); };
      w.pause();
      w.reading.forceSnapshotFailure = true;
      const fb = await w.updateReading({ times: true });
      console.warn = origWarn;
      res.fallback = { times: !!fb && !fb.unknown && !!fb.stats, still: w.readingState.still, warned: warned.filter((s) => s.includes('still copy')) };
      return res;
    } finally {
      rb.getArrayBufferAsync = orig; console.warn = origWarn;
      st.gridCap = keepCap; w.setWaterRunning(keepWater);
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
      if (keepRunning) w.resume(); else w.pause();
    }
  }, { FLOOD_M, KNOWN_MAX_CALLS, LOOP_WAIT_MS });
  if (r.error) throw new Error(r.error);
  const p = r.problems, pv = r.pageVsBefore, fv = r.floodVsBefore, f = r.fallback;
  if (fv.changed < MIN_CHANGED) p.push(`the flood changed the time of only ${fv.changed} cells (at least ${MIN_CHANGED} wanted, or the check cannot tell)`);
  if (!r.loopStarted) p.push("the page's loop did not start its own refresh during the reads (the check cannot tell)");
  if (r.moved !== 0) p.push(`the water moved ${r.moved} s with the water stopped`);
  if (r.still !== true) p.push(`the times did not come from the still copy (${r.still})`);
  if (pv.finiteDiffers > 0 || !(pv.worst <= SAME_TOL)) p.push(`the page's field is not the one from before the flood: ${pv.finiteDiffers} cells differ in having a way out, the worst time ${pv.worst.toExponential(2)} off at ${JSON.stringify(pv.at)} (the flood's own field differs in ${fv.finiteDiffers} and ${fv.changed} cells)`);
  if (!f.times || f.still !== false || f.warned.length !== 1) p.push(`without room for the copy: times ${f.times}, from the copy ${f.still}, ${f.warned.length} warnings (times from the water's own buffers and one warning wanted)`);
  if (p.length) throw new Error(p.join('; '));
  return {
    early: `before the water moved: no times (${JSON.stringify(r.early)})`,
    same: `${r.N}: the page's field against the one worked out from the water before the flood, the page's own refresh started during the reads: ${pv.finiteDiffers} cells differ in having a way out, the worst time ${pv.worst.toExponential(1)} off; ${(100 * r.noWayBefore).toFixed(2)} % with no way out; ${r.readbacks} readbacks`,
    guard: `the flood's own field differs in ${fv.finiteDiffers} cells' way out and ${fv.changed} cells' times`,
    fallback: `no room for the copy: times from the water's own buffers; the console: "${f.warned[0]}"`,
  };
}
