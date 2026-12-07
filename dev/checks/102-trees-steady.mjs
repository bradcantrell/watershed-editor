// The drawn trees hold still while only the water moves (Brad, 2026-12-06: trees flashed on and off
// in renders and on the page). On Doyles River at 1024 from its spun-up start, a fixed camera
// CAMERA_M from a hillside over the main stem, rain falling and the water running with the plants
// not stepped (no ground years: erosion off), the trees' placing pass each frame:
// no tree's size changes between two looks SAMPLE frames apart by more than the ease allows in that
// time (view/plants.js TREE_EASE_S), plus EASE_SLACK: a tree may come or go as the channels change, but
// it grows or shrinks, never pops. The frames are stepped with the plants' frameDt at 1/60 s, so the
// ease is the page's and not the check's speed.
// Reported: how many trees came or went (eased), and where any pops came from (the cell's own channel
// bit, a channel bit round its crown, or neither).
// Then the camera pulls out from CAMERA_M to PULL_TO_M over PULL_FRAMES, its target still (the leaf
// shot's pull-out): no broadleaf crown on the screen, at SWAP_SIZE or more, changes between the near
// mesh (finer crowns) and the far one from one frame to the next (Brad 2026-12-06: crowns changed
// shape as the camera moved).
export const name = 'with the water running or the camera pulling out, no tree pops in or out';

const FRAMES = 90, SAMPLE = 10;   // frames run; frames between two looks at the trees; chosen
const CAMERA_M = 1200;            // m from the camera to its target (the leaf's hillside view); chosen
const FRAME_S = 1 / 60;           // s per frame on the page; chosen
const EASE_SLACK = 1e-3;          // allowance on the ease's step for float rounding; chosen
const PULL_TO_M = 2400, PULL_FRAMES = 300;   // the pull-out's end (m from the target) and length; chosen (the leaf shot)
const SWAP_SIZE = 0.25;           // a tree's drawn size (0-1) from which a change of mesh would show; chosen

export async function run(page) {
  const r = await page.evaluate(async ({ FRAMES, SAMPLE, CAMERA_M, FRAME_S, EASE_SLACK, PULL_TO_M, PULL_FRAMES, SWAP_SIZE }) => {
    const w = window.watershed, keep = w.state.gridCap, v = w.view;
    w.state.gridCap = 1024;
    w.pause();
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      const T = w.terrain, N = T.size, dx = T.cellSize;
      w.erosion.setEnabled?.(false);
      if (w.erosion.enabled) throw new Error('erosion still on: the plants would step');
      // The target: the main stem's cell of largest smoothed flow in the middle third, then 200 m up its hillside.
      const g = await T.readGround();
      let best = -1, bq = 0;
      const field = new Float32Array(await w.renderer.getArrayBufferAsync(w.water.channel.value));
      for (let j = Math.floor(N / 3); j < 2 * N / 3; j++) for (let i = Math.floor(N / 3); i < 2 * N / 3; i++) { const k = j * N + i; if (field[4 * k] > bq) { bq = field[4 * k]; best = k; } }
      if (best < 0) throw new Error('no channel in the middle of the map');
      const bx = (best % N + 0.5) * dx, bz = (Math.floor(best / N) + 0.5) * dx, ex = v.exaggeration.value;
      w.setView('orbit');
      v.orbitControls.target.set(bx, g[best] * ex, bz);
      v.orbitCamera.position.set(bx + CAMERA_M * 0.7, g[best] * ex + CAMERA_M * 0.5, bz + CAMERA_M * 0.5);
      v.orbitControls.update();
      w.setRain(true); w.setWaterRunning?.(true);
      const P = v.plants;
      if (!P) throw new Error('the view has no trees');
      const { TREE_EASE_S, NEAR_SLOTS, SLOTS_ACROSS, SLOT_M } = await import('/view/plants.js');
      if (!(NEAR_SLOTS > 0 && SLOTS_ACROSS > 0 && SLOT_M > 0)) throw new Error("the trees' near square is not exported");
      if (!(TREE_EASE_S > 0) || !P.easeStep) throw new Error('the trees have no ease to judge against');
      const keepDt = P.frameDt; P.frameDt = FRAME_S;
      const maxStep = SAMPLE * FRAME_S / TREE_EASE_S + EASE_SLACK;
      const read = async () => new Float32Array(await w.renderer.getArrayBufferAsync(P.inst.value));
      const readF = async () => new Float32Array(await w.renderer.getArrayBufferAsync(w.water.channel.value));
      w.frame(1 / 60);
      let prev = await read(), prevF = await readF();
      let shown = 0; for (let s = 0; s < prev.length; s += 16) if (prev[s + 3] > 0) shown++;
      const on = (F, k) => (Math.floor(F[4 * k + 1]) & 1) === 1;   // the channel's on bit, as view/plants.js reads it
      const pops = { stream: 0, strip: 0, other: 0 }; let worst = 0, looks = 0, total = 0, eased = 0;
      const t0 = w.water.time;
      for (let f = 1; f <= FRAMES; f++) {
        w.frame(1 / 60);
        if (f % SAMPLE) continue;
        const cur = await read(), F = await readF(); looks++;
        for (let s = 0; s < cur.length; s += 16) {
          const a = prev[s + 3], b = cur[s + 3];
          if ((a > 0) !== (b > 0)) eased++;
          const d = Math.abs(a - b);
          worst = Math.max(worst, d);
          if (d > maxStep) {
            total++;
            const x = b > 0 ? cur[s] : prev[s], z = b > 0 ? cur[s + 2] : prev[s + 2];
            const cx = Math.floor(x / dx), cz = Math.floor(z / dx), k = cz * N + cx;
            let strip = false;
            for (let oj = -1; oj <= 1; oj++) for (let oi = -1; oi <= 1; oi++) {
              const kk = Math.min(N - 1, Math.max(0, cz + oj)) * N + Math.min(N - 1, Math.max(0, cx + oi));
              if (on(prevF, kk) !== on(F, kk)) strip = true;
            }
            pops[on(prevF, k) !== on(F, k) ? 'stream' : strip ? 'strip' : 'other']++;
          }
        }
        prev = cur; prevF = F;
      }
      const hours = (w.water.time - t0) / 3600;

      // The pull-out, the rain stopped. Which mesh draws a slot: the near square's corner as the
      // view placed it (P.nearOrigin), in the window's slots (view/plants.js _mesh).
      w.setRain(false);
      const S = SLOTS_ACROSS, Sn = NEAR_SLOTS;
      const nearOf = () => { const nl = { x: P.nearOrigin.value.x - (Math.floor(P.focus.value.x / SLOT_M) - S / 2), z: P.nearOrigin.value.y - (Math.floor(P.focus.value.y / SLOT_M) - S / 2) }; return nl; };
      const isNear = (nl, i) => { const sx = i % S - nl.x, sz = Math.floor(i / S) - nl.z; return sx >= 0 && sz >= 0 && sx < Sn && sz < Sn; };
      const cam = v.orbitCamera, tgt = v.orbitControls.target.clone(), off = cam.position.clone().sub(tgt), p3 = tgt.clone();
      const onScreen = (x, y, z) => { p3.set(x, y, z).project(cam); return p3.z < 1 && Math.abs(p3.x) <= 1 && Math.abs(p3.y) <= 1; };
      let pPrev = null, nlPrev = null; const swaps = { shown: 0, all: 0 }; let worstPull = 0, pullTrees = 0, anyNear = 0;
      for (let f = 0; f <= PULL_FRAMES; f++) {
        cam.position.copy(tgt).add(off.clone().multiplyScalar((CAMERA_M + (PULL_TO_M - CAMERA_M) * f / PULL_FRAMES) / CAMERA_M));
        v.orbitControls.update();
        w.frame(FRAME_S);
        const cur = await read(), nl = nearOf();
        if (pPrev) {
          for (let i = 0, s = 0; s < cur.length; i++, s += 16) {
            const a = pPrev[s + 3], b = cur[s + 3];
            worstPull = Math.max(worstPull, Math.abs(a - b));
            if (cur[s + 5] > 0.5 || Math.min(a, b) < SWAP_SIZE) continue;   // conifers have one mesh; small trees do not show it
            if (isNear(nlPrev, i) !== isNear(nl, i)) { swaps.all++; if (onScreen(cur[s], cur[s + 1], cur[s + 2])) swaps.shown++; }
          }
        } else for (let i = 0, s = 0; s < cur.length; i++, s += 16) if (cur[s + 3] > 0) { pullTrees++; if (isNear(nl, i)) anyNear++; }
        pPrev = cur; nlPrev = nl;
      }
      P.frameDt = keepDt;
      return { shown, pops, total, eased, worst, maxStep, looks, hours, bq, swaps, worstPull, pullTrees, anyNear };
    } finally {
      if (v.plants) v.plants.frameDt = undefined;
      w.setRain(false);
      w.resume();
      w.state.gridCap = keep;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
  }, { FRAMES, SAMPLE, CAMERA_M, FRAME_S, EASE_SLACK, PULL_TO_M, PULL_FRAMES, SWAP_SIZE });
  if (!(r.shown > 1000)) throw new Error(`only ${r.shown} trees drawn in the view: nothing judged`);
  const where = `${r.pops.stream} on a cell whose channel bit changed, ${r.pops.strip} next to one, ${r.pops.other} by neither`;
  if (r.total) throw new Error(`${r.total} trees popped (size changed by more than ${r.maxStep.toFixed(3)} in ${SAMPLE} frames; largest ${r.worst.toFixed(3)}) over ${r.looks} looks (${r.hours.toFixed(2)} h of water, ${r.shown} trees drawn): ${where}`);
  if (!(r.pullTrees > 1000)) throw new Error(`only ${r.pullTrees} trees drawn at the pull-out's start: nothing judged`);
  if (r.swaps.shown) throw new Error(`pulling out from ${CAMERA_M} to ${PULL_TO_M} m over ${PULL_FRAMES} frames, ${r.swaps.shown} crowns on the screen changed between the near and far mesh (${r.swaps.all} in all; ${r.pullTrees} trees drawn, ${r.anyNear} in the near square at the start; largest size change in a frame ${r.worstPull.toFixed(3)})`);
  return {
    trees: `${r.shown} trees drawn; over ${r.looks} looks ${FRAMES / r.looks} frames apart (${r.hours.toFixed(2)} h of rain and water), none popped: ${r.eased} came or went eased, largest size change ${r.worst.toFixed(4)} (allowed ${r.maxStep.toFixed(4)})`,
    pullOut: `${CAMERA_M} to ${PULL_TO_M} m over ${PULL_FRAMES} frames: no crown on the screen changed mesh (${r.swaps.all} in all, off the screen; ${r.pullTrees} trees drawn, ${r.anyNear} near at the start); largest size change in a frame ${r.worstPull.toFixed(4)}`,
  };
}
