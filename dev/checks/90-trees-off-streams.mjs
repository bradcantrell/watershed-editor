// No trees in the streams (decision 111; model/ecology.js offChannels and the bed cap in grow;
// view/plants.js). On Doyles River at 1024, from its spun-up start, then after a long-term run:
// 1. the cover: no perennial cover on a cell whose bankfull channel fills it (W_bf >= the cell,
//    Lotspeich 2009 from the long-term routing's drainage area), at most 1 - W_bf / dx where it
//    takes part; no trees where water stands deeper than ECO_FLOOD_M at the spun-up start;
// 2. the drawn trees: the trees' placing pass run with its window over SPOTS of the main stem and
//    its branches; no tree stands on a cell whose bankfull channel fills it, on a channel cell where
//    water is drawn (TREE_STREAM_DEPTH_M), or in water deeper than ECO_FLOOD_M. A channel cell is one
//    whose on bit is set (model/channel.js), as the trees' placing reads it. Trees in a film between
//    the two depths off the channels (seeps, mostly at the stream heads) are allowed, counted and
//    held under FILM_TREES_MAX.
export const name = 'no trees on streams\' beds or in standing water, at the spun-up start and after a long-term run';

const SPOTS = 8;            // places along the streams the trees' window is put over; chosen
const LT_STEPS = 25;        // long-term steps (LT_DT_YEARS each: 5000 years); chosen
const FILM_TREES_MAX = 0.01;   // share of the drawn trees that may stand in a film off the channels; chosen (0.86 % at the spun-up start when it was set, 0.13 % of the trees on cells with a stream's bed)
const CAMERA_UP_M = 300;    // m above the stream the camera stands for the placing; chosen

export async function run(page) {
  const r = await page.evaluate(async ({ SPOTS, LT_STEPS, CAMERA_UP_M }) => {
    const w = window.watershed, C = w.constants, keep = w.state.gridCap, out = {};
    const { TREE_STREAM_DEPTH_M, SLOT_M } = await import('/view/plants.js');
    w.state.gridCap = 1024;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      out.spun = w.spun;
      const judge = async (label) => {
        const T = w.terrain, N = T.size, dx = T.cellSize, eco = w.ecology;
        if (eco.side !== 0) throw new Error('cover not in buffer 0');
        const [{ a, w: cw }, d, q, { on }] = await Promise.all([eco.readCover(), w.water.readDepth(), w.longTerm.readDischarge(), w.channel.readField()]);
        if (!(on?.length === N * N) || !on.some((x) => x)) throw new Error(`${label}: no channel cells read`);
        const runoff = eco.u.runoff.value, share = new Float32Array(N * N);
        for (let k = 0; k < N * N; k++) { const A = q[k] / runoff; share[k] = A >= C.CHANNEL_HEAD_AREA_M2 ? Math.min(1, C.CHANNEL_BF_WIDTH[0] * 0.3048 * (Math.max(A, dx * dx) / C.M2_PER_MI2) ** C.CHANNEL_BF_WIDTH[1] / dx) : 0; }
        let full = 0, fullCovered = 0, over = 0, worstOver = 0, pools = 0, poolTrees = 0;
        for (let k = 0; k < N * N; k++) {
          const tot = a[4 * k] + a[4 * k + 1] + a[4 * k + 2] + a[4 * k + 3] + cw[k], cap = 1 - share[k] * (1 - C.ECO_BED_COVER_MAX);
          if (share[k] >= 1) { full++; if (tot > 1e-5) fullCovered++; }
          if (tot > cap + 1e-4) { over++; worstOver = Math.max(worstOver, tot - cap); }
          if (d[k] > C.ECO_FLOOD_M) { pools++; if (a[4 * k] + a[4 * k + 1] + a[4 * k + 3] > 1e-5) poolTrees++; }
        }
        // Spots: the cells whose channel fills them, spread over the map (every n-th by drainage area).
        const filled = []; for (let k = 0; k < N * N; k++) if (share[k] >= 1) filled.push(k);
        if (filled.length < SPOTS) throw new Error(`${label}: only ${filled.length} cells whose channel fills them`);
        filled.sort((x, y) => q[y] - q[x]);
        const spots = Array.from({ length: SPOTS }, (_, s) => filled[Math.floor((s + 0.5) * filled.length / SPOTS)]);
        const P = w.view.plants;
        if (!P) throw new Error(`${label}: the view has no trees to place`);
        const g = await T.readGround();
        let trees = 0, near = 0, film = 0;
        const bad = { bed: 0, drawnWater: 0, deep: 0 }, eg = [];
        for (const k of spots) {
          const x = (k % N + 0.5) * dx, z = (Math.floor(k / N) + 0.5) * dx, y = g[k] * w.view.exaggeration.value;
          P.update({ x, z }, { x, y: y + CAMERA_UP_M, z });
          const inst = new Float32Array(await w.renderer.getArrayBufferAsync(P.inst.value));
          for (let s = 0; s < inst.length; s += 16) {
            if (!(inst[s + 3] > 0)) continue;
            const cx = Math.floor(inst[s] / dx), cz = Math.floor(inst[s + 2] / dx);
            if (cx < 0 || cz < 0 || cx >= N || cz >= N) continue;
            const c = cz * N + cx;
            trees++;
            if (Math.hypot(inst[s] - x, inst[s + 2] - z) < 200) near++;
            const why = share[c] >= 1 ? 'bed' : share[c] > 0 && on[c] && d[c] > TREE_STREAM_DEPTH_M ? 'drawnWater' : d[c] > C.ECO_FLOOD_M ? 'deep' : null;
            if (!why && d[c] > TREE_STREAM_DEPTH_M) film++;
            if (why) { bad[why]++; if (eg.length < 3) eg.push(`${why} at cell ${cx},${cz} (W_bf share ${share[c].toFixed(2)}, depth ${d[c].toFixed(3)} m)`); }
          }
        }
        return { full, fullCovered, over, worstOver, pools, poolTrees, trees, near, film, bad, eg, slot: SLOT_M };
      };
      out.start = await judge('the spun-up start');
      // A long-term run, as the page steps it (main.js): the ground, then the plants over the same years.
      w.setGroundMode?.('longterm');
      for (let s = 0; s < LT_STEPS; s++) {
        w.longTerm.step(1); w.renderer.compute(w.ecology.k.twi); w.ecology.grow(C.LT_DT_YEARS, C.ECO_LT_STEP_YR);
        if (s % 5 === 4) await w.renderer.backend.device.queue.onSubmittedWorkDone();
      }
      out.years = LT_STEPS * C.LT_DT_YEARS;
      out.after = await judge('after the long-term run');
      w.setGroundMode?.('storm');
      return out;
    } finally {
      w.state.gridCap = keep;
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
    }
  }, { SPOTS, LT_STEPS, CAMERA_UP_M });
  const out = {};
  for (const [key, j] of [['start', r.start], ['after', r.after]]) {
    const when = key === 'start' ? 'at the spun-up start' : `after ${r.years} years of the long-term mode`;
    if (j.fullCovered) throw new Error(`${when}, ${j.fullCovered} of ${j.full} cells whose bankfull channel fills them have plant cover`);
    if (j.over) throw new Error(`${when}, ${j.over} cells hold more cover than their channel leaves room for (by up to ${j.worstOver.toFixed(4)})`);
    if (key === 'start' && j.poolTrees) throw new Error(`${when}, ${j.poolTrees} of ${j.pools} cells under more than the flood depth of water have trees`);
    if (!(j.near > 0)) throw new Error(`${when}, no trees were placed near the streams looked at (${j.trees} in all): nothing judged`);
    const n = j.bad.bed + j.bad.drawnWater + j.bad.deep;
    if (n) throw new Error(`${when}, ${n} of ${j.trees} drawn trees stand in a stream or a pool: ${j.eg.join('; ')}`);
    if (j.film > FILM_TREES_MAX * j.trees) throw new Error(`${when}, ${j.film} of ${j.trees} drawn trees stand in a film of water off the channels (at most ${100 * FILM_TREES_MAX} %)`);
    out[key] = `${j.full} cells filled by their channel, none covered; ${j.pools} cells under more than the flood depth${key === 'start' ? ', none with trees' : ''}; ${j.trees} trees placed over ${SPOTS} stretches (${j.near} within 200 m of the stream), none on a bed, in drawn stream water or in a pool; ${j.film} in a film off the channels (${(100 * j.film / j.trees).toFixed(2)} %)`;
  }
  if (!r.spun) throw new Error('Doyles River at 1024 did not open on its spun-up state (stale? regenerate with dev/analysis/spin-scenes.mjs)');
  return out;
}
