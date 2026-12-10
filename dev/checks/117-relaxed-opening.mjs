// The relaxed start over frames (decision 127). With the groundwater zone the water under the
// ground relaxes in sub-steps of under half a minute, too many to run before the page draws. On the
// user's openings the landscape shows at once and the relaxation runs a slice a frame.
// The hills at 1024 from the sidebar, as a person opens them (seed 2, grown):
// 1. a frame of the new landscape is drawn within FIRST_FRAME_MS of the click, with the relaxation
//    still pending (the scene opened once before, without the zone: its first fetch and shaders,
//    3-4 s with or without the zone, are not the zone's);
// 2. the page does not rest while it is pending, and the water stays still meanwhile;
// 3. it ends within RELAX_MAX_MS, and the streams' fill waits for its end;
// 4. it reaches the same start as the relaxation run at once (the checks' newLandscape): each store's
//    mean deficit within MATCH of it, and what comes out of the ground over the next day too.
export const name = 'the relaxed start over frames: drawn at once, no rest meanwhile, the same start';

const FIRST_FRAME_MS = 2000;   // ms from the click to the first frame of the new landscape (Claude (hub): "about 2 s")
const RELAX_MAX_MS = 10000;    // ms from the click to the relaxation's end; chosen: 3.8 s measured here at 1024 (2026-12-10), with room for a shared GPU
const MATCH = 0.01;            // share; the slices' sub-steps differ a little in length from the run at once; chosen

export async function run(page) {
  const r = await page.evaluate(async (P) => {
    const w = window.watershed, C = w.constants, S0 = w.subsurface, proto = Object.getPrototypeOf(S0);
    const keepRunning = w.state.running, keepCap = w.state.gridCap, keepSeed = w.sidebar.param('seed'), keepGrid = w.sidebar.param('grid'), orig = proto.relaxTick;
    if (keepCap < 1024) return { skip: `this graphics card's grid cap is ${keepCap}` };
    if (!C.GROUNDWATER_ON) return { error: 'the groundwater zone is off: this check is for its relaxed start' };
    let ended = null, wantedFill = null;
    // At the relaxation's end: the page paused and the fill dropped, so the start can be read as it is.
    proto.relaxTick = function (n) {
      const done = orig.call(this, n);
      if (done && !ended) { ended = performance.now(); wantedFill = w.state.fillAfterRelax; w.state.fillAfterRelax = false; w.pause(); }
      return done;
    };
    const res = {};
    try {
      // The grown hills' first opening fetches the scene and builds its shaders, 3-4 s with or without
      // the zone: done once beforehand, without the zone, so the click measures the zone's part.
      const tw = performance.now();
      w.setGroundwater(false); await w.newLandscape({ kind: 'grown', seed: C.START_GROWN_SEED, size: 1024 }); w.setGroundwater(true);
      await w.renderer.backend.device.queue.onSubmittedWorkDone(); res.warm = performance.now() - tw;
      w.setRain(false); w.resume();   // the checks' page is paused; a person's runs
      w.sidebar.setParam('seed', C.START_GROWN_SEED, false); w.sidebar.setParam('grid', 1024, false);
      const before = w.state.landscape, t0 = performance.now();
      w.sidebar.choose('start', 'generated');
      let ticksAt = null, firstFrame = null, restedWhile = false, water0 = null;
      while (performance.now() - t0 < P.RELAX_MAX_MS + 10000 && !ended) {
        await new Promise((ok) => setTimeout(ok, 5));
        const L = w.state.landscape;
        if (L === before || !L) continue;
        if (ticksAt === null) { ticksAt = w.activity.ticks; water0 = w.water.time; res.pendingAtOpen = !!w.subsurface.relaxing; }
        else if (firstFrame === null && w.activity.ticks > ticksAt) firstFrame = performance.now() - t0;
        if (w.subsurface.relaxing && (w.activity.resting || w.state.sim.asleep)) restedWhile = true;
      }
      if (!ended) return { error: `the relaxation had not ended ${((performance.now() - t0) / 1000).toFixed(0)} s after the click` };
      if (w.terrain.size !== 1024 || w.state.landscape?.kind !== 'grown') return { error: `opened ${w.state.landscape?.kind} at ${w.terrain.size}, not the grown hills at 1024` };
      Object.assign(res, { firstFrame, relaxMs: ended - t0, restedWhile, wantedFill, waterMoved: w.water.time - water0, relaxed: w.state.relaxed });
      // The start reached over frames, then the same landscape relaxed at once.
      const read = async () => {
        const S = w.subsurface, Z = S.below, mean = (a) => a.reduce((x, v) => x + v, 0) / a.length;
        const out = { layer: mean(await S.readDeficit()), zone: mean(await Z.readDeficit()) };
        S.step(86400); await w.renderer.backend.device.queue.onSubmittedWorkDone();
        const u = await S.readout(); out.dayM3 = u.returned + u.outUnder;
        return out;
      };
      res.frames = await read();
      await w.newLandscape({ kind: 'grown', seed: C.START_GROWN_SEED, size: 1024 });
      if (w.subsurface.relaxing) return { error: "newLandscape's relaxed start was left pending without relax: 'frames'" };
      res.now = await read();
    } finally {
      proto.relaxTick = orig;
      w.setGroundwater(C.GROUNDWATER_ON);
      w.sidebar.setParam('seed', keepSeed, false); w.sidebar.setParam('grid', keepGrid, false);
      if (keepRunning) w.resume(); else w.pause();
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
    return res;
  }, { RELAX_MAX_MS });
  if (r.skip) return { notJudged: r.skip };
  if (r.error) throw new Error(r.error);
  if (!r.pendingAtOpen) throw new Error('the hills opened with their relaxed start already done: nothing ran over frames');
  if (!(r.firstFrame <= FIRST_FRAME_MS)) throw new Error(`the first frame of the hills came ${r.firstFrame === null ? 'never' : `${r.firstFrame.toFixed(0)} ms`} after the click (at most ${FIRST_FRAME_MS})`);
  if (r.restedWhile) throw new Error('the page rested while the start was still relaxing');
  if (r.waterMoved !== 0) throw new Error(`the water ran ${r.waterMoved} s while the start was relaxing`);
  if (!(r.relaxMs <= RELAX_MAX_MS)) throw new Error(`the relaxation ended ${(r.relaxMs / 1000).toFixed(1)} s after the click (at most ${RELAX_MAX_MS / 1000})`);
  if (r.wantedFill !== true) throw new Error('the streams were not waiting to be filled at the relaxation\'s end');
  const off = (a, b) => Math.abs(a - b) / Math.abs(b);
  for (const k of ['layer', 'zone', 'dayM3']) if (!(off(r.frames[k], r.now[k]) <= MATCH)) throw new Error(`${k}: over frames ${r.frames[k].toPrecision(5)}, at once ${r.now[k].toPrecision(5)} (${(off(r.frames[k], r.now[k]) * 100).toFixed(2)} % apart, at most ${MATCH * 100})`);
  return {
    opening: `(the scene's first opening, without the zone, beforehand: ${(r.warm / 1000).toFixed(1)} s) first frame ${r.firstFrame.toFixed(0)} ms after the click; relaxed in ${(r.relaxMs / 1000).toFixed(1)} s (${r.relaxed.subSteps} sub-steps in ${r.relaxed.ticks} frames, ${r.relaxed.days} days); no rest and no water meanwhile; the fill waited`,
    sameStart: `mean deficit: layer ${(r.frames.layer * 1000).toFixed(2)} mm (at once ${(r.now.layer * 1000).toFixed(2)}), zone ${(r.frames.zone * 1000).toFixed(2)} mm (${(r.now.zone * 1000).toFixed(2)}); out of the ground over the next day ${Math.round(r.frames.dayM3)} m3 (${Math.round(r.now.dayM3)})`,
  };
}
