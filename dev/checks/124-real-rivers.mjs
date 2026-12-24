// The real rivers carry what Manning says (decisions 133, 134). A made channel alone is how a
// conveyance thirty times too small stayed hidden: on each shipped scene at 1024 (Doyles River at
// 10 m, Moormans River at 20 m, the Rivanna basin at 76 m), from its spun-up state, RUN_S of the
// page's water (the water, the buckets, the ground's water and the channel field, the beavers):
// along the model's own main stem (from the cell draining the most, up the trunk, the upstream
// neighbour draining the most, to STEM_SHARE of it), each pair of consecutive cells:
// 1. the main stem's channel cells send at least MIN_LINK_FLOW of their outflow through their channel
//    links (this cell's way down, or a neighbour's way down back into it); reported, the pairs of
//    consecutive channel cells joined by one (the trunk here is the leaf's D8 on its filled ground,
//    the links the long-term routing's: on the overview's conditioned flats they part on ties);
// 2. the upstream cell's outflow against Manning's at its depth on the bed's slope to the next (in
//    its channel, below bankfull, where the bed falls): the median within MANNING_BAND;
// 3. the water's balance over the run closes: the stored water's change against what came in (the
//    rain and springs, and what came out of the ground, which the water's ledger books as its own in), less what soaked in, evaporated and left
//    the map, to BALANCE_TOL of what went through.
export const name = 'the real rivers carry what Manning says, along linked main stems, the water balance closing';

const CASES = [['rivanna-doyles', 1024], ['rivanna-moormans', 1024], ['rivanna-overview', 1024]];
const RUN_S = 3600;               // s of water after opening; chosen (past LEAF_KNOWN_AFTER_S, the flows the water's own)
const STEM_SHARE = 0.1;           // of the outlet's drainage, the main stem's top; chosen
const EDGE_CELLS = 3;             // cells from the map's edge the outlet is taken from; chosen
const MIN_LINK_FLOW = 0.9;        // of the main stem's outflow through its channel links; chosen (2026-12-24: Doyles 1.000, Moormans 0.992, the overview 0.943)
const MANNING_BAND = [0.7, 1.4];  // the median of Q / Q_Manning; chosen (before decisions 133 and 134: 0.32, 0.072 and 0.023)
const BALANCE_TOL = 1e-3;         // relative; chosen

export async function run(page) {
  const out = {};
  for (const [scene, cap] of CASES) {
    const r = await page.evaluate(async ({ scene, cap, RUN_S, STEM_SHARE, EDGE_CELLS }) => {
      const w = window.watershed, C = w.constants, keep = w.state.gridCap, q = w.renderer.backend.device.queue, L = await import('/model/leaf.js'), { PIPES } = await import('/model/pipes.js');
      try {
        w.state.gridCap = cap; w.pause();
        await w.newLandscape({ kind: 'scene', scene: `scenes/${scene}/scene.json` });
        if (!w.spun) return { error: 'did not open on its spun-up state' };
        const T = w.terrain, N = T.size, dx = T.cellSize, water = w.water;
        const w0 = await water.readout();
        for (let s = 0; water.time < RUN_S; s++) { if (s > 20000) return { error: `the water stuck at ${water.time} s` }; const n = Math.max(1, Math.min(240, Math.ceil((RUN_S - water.time) / water.dt))); water.step(n); const sec = n * water.dt; w.ecology.afterWater(sec, 0); w.subsurface.afterWater(sec); w.beaver.afterWater(sec); if (s % 32 === 31) await q.onSubmittedWorkDone(); }
        await q.onSubmittedWorkDone();
        const [g, depth, ch, fi
          , w1] = await Promise.all([T.readGround(), water.readDepthExact(), w.channel.readField(), water.readFlux(), water.readout()]);
        const filled = L.filledGround(g, N, T.openEdges), { area, rec } = L.drainageArea(filled, N, dx);
        const inside = (k) => { const i = k % N, j = (k - i) / N; return i >= EDGE_CELLS && j >= EDGE_CELLS && i < N - EDGE_CELLS && j < N - EDGE_CELLS; };
        let top = -1; for (let k = 0; k < N * N; k++) if (inside(k) && (top < 0 || area[k] > area[top])) top = k;
        const up = new Map(); for (let k = 0; k < N * N; k++) if (rec[k] >= 0) { const b = up.get(rec[k]); if (b === undefined || area[k] > area[b]) up.set(rec[k], k); }
        const stem = [top]; while (up.has(stem.at(-1)) && area[up.get(stem.at(-1))] >= STEM_SHARE * area[top]) stem.push(up.get(stem.at(-1)));
        const on = (k) => ch.on[k] && ch.width[k] > 0, full = (k) => ch.width[k] * ch.bedDepth[k] / dx;
        const h = (k) => (depth[k] <= full(k) ? depth[k] * dx / ch.width[k] : ch.bedDepth[k] + depth[k] - full(k));
        const bed = (k) => g[k] - ch.bedDepth[k];
        const pipeTo = (k, m) => PIPES.findIndex((p) => p.ox === m % N - k % N && p.oy === Math.floor(m / N) - Math.floor(k / N));
        // The share of each main-stem channel cell's outflow that leaves through its channel links.
        const linkPipe = (k, p) => { const m = (Math.floor(k / N) + PIPES[p].oy) * N + k % N + PIPES[p].ox; return ch.dir[k] === p || (m >= 0 && m < N * N && on(m) && ch.dir[m] === PIPES[p].opp); };
        let qAll = 0, qLink = 0;
        for (const k of stem) { if (!on(k)) continue; for (let p = 0; p < 8; p++) { const v = Math.max(0, fi[8 * k + (PIPES[p].buf === 'A' ? 0 : 4) + 'xyzw'.indexOf(PIPES[p].c)]); qAll += v; if (linkPipe(k, p)) qLink += v; } }
        let both = 0, linked = 0; const ratios = [];
        for (let s = stem.length - 1; s > 0; s--) {
          const k = stem[s], m = stem[s - 1], pk = pipeTo(k, m);   // k drains into m
          if (pk < 0 || !on(k) || !on(m)) continue;
          both++;
          if (ch.dir[k] === pk || ch.dir[m] === PIPES[pk].opp) linked++; else continue;
          const S = (bed(k) - bed(m)) / ((PIPES[pk].diag ? Math.SQRT2 : 1) * dx), hk = h(k);
          if (!(S > 1e-6) || !(hk > 1e-3) || hk >= ch.bedDepth[k]) continue;
          let qo = 0; for (let p = 0; p < 8; p++) qo += Math.max(0, fi[8 * k + p]);
          const A = ch.width[k] * hk, qM = A * (A / (ch.width[k] + 2 * hk)) ** (2 / 3) * Math.sqrt(S) / C.CHANNEL_N_S_PER_M_1_3;
          ratios.push(qo / qM);
        }
        ratios.sort((a, b) => a - b);
        const inn = w1.rainIn - w0.rainIn,   // the rain, springs and what came out of the ground (model/subsurface.js books it as the water's own in)
          lostX = 0, lost = (w1.infiltrated - w0.infiltrated) + (w1.evaporated - w0.evaporated) + (w1.out - w0.out);
        const through = Math.max(inn + lost, 1e-9), off = (w1.stored - w0.stored) - (inn - lost);
        return { N, dx, stem: stem.length, area: area[top] / 1e6, both, linked, n: ratios.length, p10: ratios[Math.floor(0.1 * ratios.length)], med: ratios[Math.floor(ratios.length / 2)], p90: ratios[Math.floor(0.9 * ratios.length)], linkShare: qLink / Math.max(qAll, 1e-12), balance: off / through, inn, lost, dS: w1.stored - w0.stored };
      } finally { w.state.gridCap = keep; }
    }, { scene, cap, RUN_S, STEM_SHARE, EDGE_CELLS });
    if (r.error) throw new Error(`${scene}: ${r.error}`);
    const label = `${scene} at ${r.N} (${r.dx} m)`;
    if (!(r.both > 0) || !(r.n > 0)) throw new Error(`${label}: no main-stem pairs to judge (${r.both} both channel cells, ${r.n} with a falling bed below bankfull)`);
    if (!(r.linkShare >= MIN_LINK_FLOW)) throw new Error(`${label}: ${(100 * r.linkShare).toFixed(2)} % of the main stem's outflow leaves through its channel links, under ${MIN_LINK_FLOW * 100} % (${r.linked} of ${r.both} pairs linked)`);
    if (!(r.med >= MANNING_BAND[0] && r.med <= MANNING_BAND[1])) throw new Error(`${label}: the main stem's flow is ${r.med.toFixed(3)} of Manning's at the median (p10 ${r.p10.toFixed(3)}, p90 ${r.p90.toFixed(3)}, ${r.n} pairs), outside ${MANNING_BAND.join('-')}`);
    if (!(Math.abs(r.balance) <= BALANCE_TOL)) throw new Error(`${label}: the water's balance is off by ${(r.balance * 100).toFixed(4)} % of what went through (stored ${r.dS.toFixed(1)} m3, in ${r.inn.toFixed(1)}, out ${r.lost.toFixed(1)})`);
    out[scene] = `${r.dx} m: a main stem of ${r.stem} cells from ${r.area.toFixed(0)} km2; ${(100 * r.linkShare).toFixed(2)} % of its outflow through channel links, ${r.linked} of ${r.both} pairs of channel cells linked; Q / Q_Manning p10 ${r.p10.toFixed(3)}, median ${r.med.toFixed(3)}, p90 ${r.p90.toFixed(3)} (${r.n} pairs); the balance ${(r.balance * 100).toFixed(5)} %`;
  }
  return out;
}
