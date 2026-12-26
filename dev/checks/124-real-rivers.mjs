// The real rivers carry what Manning says (decisions 133, 134). A made channel alone is how a
// conveyance thirty times too small stayed hidden: on each shipped scene at 1024 (Doyles River at
// 10 m, Moormans River at 20 m, the Rivanna basin at 76 m), from its spun-up state, RUN_S of the
// page's water (the water, the buckets, the ground's water and the channel field, the beavers):
// along the model's own main stem, up the channel's own ways from the cell the most drains to, to
// STEM_SHARE of it or to the map's edge. The drainage is summed down the ways the water has: a channel
// cell's own, the filled ground's D8 elsewhere, and a river's line that comes in over the edge (under
// EDGE_FED_SHARE of its area on lines running into it there) brings the rest of its area from beyond the map. (Until 2026-12-25 the stem was the D8's trunk, which on the overview runs
// beside the river, open item 47; its pairs are still printed, with how many are left out and why.)
// The stem is the river the map itself feeds most, not the James, which crosses the overview's edge with
// its water left outside: from the outlet up, the most drainage without what comes from beyond the map.
// 1. the ways bring at least REACH_SHARE of the largest river's drainage (its line's, else the D8's) to
//    one outlet at the map's edge, and as much of the largest river the map feeds; every cell of the main stem is a channel cell: else the river is
//    cut (the James was, on the overview, until its side channels' lines went on; open item 59). And the
//    main stem's cells send at least MIN_LINK_FLOW of their outflow through their channel links (this
//    cell's way down, or a neighbour's way down back into it). BREAK=n in the environment turns the
//    link n cells up from the outlet back upstream, to show that this fails;
// 2. the upstream cell's outflow against Manning's at its depth on the bed's slope to the next (in
//    its channel, below bankfull, where the bed falls): the median within MANNING_BAND;
// 3. the water's balance over the run closes: the stored water's change against what came in (the
//    rain and springs, and what came out of the ground, which the water's ledger books as its own in),
//    less what soaked in, evaporated and left the map, to BALANCE_TOL of what went through.
export const name = 'the real rivers carry what Manning says, along linked main stems, the water balance closing';

const CASES = [['rivanna-doyles', 1024], ['rivanna-moormans', 1024], ['rivanna-overview', 1024]];
const RUN_S = 3600;               // s of water after opening; chosen (past LEAF_KNOWN_AFTER_S, the flows the water's own)
const STEM_SHARE = 0.1;           // of the outlet's drainage, the main stem's top; chosen
const EDGE_CELLS = 3;             // cells from the map's edge the outlet is taken from; chosen
const EDGE_FED_SHARE = 0.5;       // of a line's area at the edge; chosen (as LINE_FED_SHARE in model/leaf.js: the James comes back onto the overview where a brook joins it)
const REACH_SHARE = 0.9;          // of the largest river's drainage (its line's, else the D8's), what the ways must bring to the outlet; chosen
const MIN_LINK_FLOW = 0.9;        // of the main stem's outflow through its channel links; chosen (2026-12-24: Doyles 1.000, Moormans 0.992, the overview 0.943)
const BREAK = +(process.env.BREAK ?? 0);   // cells up from the outlet, the link broken on purpose; 0 none
const MANNING_BAND = [0.7, 1.4];  // the median of Q / Q_Manning; chosen (before decisions 133 and 134: 0.32, 0.072 and 0.023)
const BALANCE_TOL = 1e-3;         // relative; chosen

export async function run(page) {
  const out = {}, bad = [];
  for (const [scene, cap] of CASES) {
    const r = await page.evaluate(async ({ scene, cap, RUN_S, STEM_SHARE, EDGE_CELLS, EDGE_FED_SHARE, REACH_SHARE, BREAK }) => {
      const w = window.watershed, C = w.constants, keep = w.state.gridCap, q = w.renderer.backend.device.queue, L = await import('/model/leaf.js'), { PIPES } = await import('/model/pipes.js');
      try {
        w.state.gridCap = cap; w.pause();
        await w.newLandscape({ kind: 'scene', scene: `scenes/${scene}/scene.json` });
        if (!w.spun) return { error: 'did not open on its spun-up state' };
        const T = w.terrain, N = T.size, dx = T.cellSize, water = w.water;
        const inside = (k) => { const i = k % N, j = (k - i) / N; return i >= EDGE_CELLS && j >= EDGE_CELLS && i < N - EDGE_CELLS && j < N - EDGE_CELLS; };
        const nextOf = (ch, k) => { const p = PIPES[ch.dir[k]], i = k % N + p.ox, j = Math.floor(k / N) + p.oy; return i >= 0 && j >= 0 && i < N && j < N ? j * N + i : -1; };
        // The main stem from the channel field's own ways, outlet first. The drainage is summed down the
        // ways the water has: a channel cell's own, the filled ground's D8 elsewhere; a line that comes
        // in over the edge brings its area from beyond the map. { stem, ok, ... }.
        const walk = async (ch) => {
          const M = N * N, LA = w.channel.lines?.area, LW = w.channel.lines?.way, on = (k) => ch.on[k] > 0 && ch.width[k] > 0, xy = (k) => (k < 0 ? 'off the map' : `(${k % N}, ${Math.floor(k / N)})`);
          const d8 = L.drainageArea(L.filledGround(await T.readGround(), N, T.openEdges), N, dx), next = Int32Array.from(d8.rec, (m, k) => (on(k) ? nextOf(ch, k) : m));
          const area = new Float64Array(M).fill(dx * dx), into = new Int32Array(M), lineIn = new Float64Array(M), off = new Float64Array(M), done = new Uint8Array(M);
          if (LA) {
            for (let k = 0; k < M; k++) if (LA[k] > 0 && LW[k] >= 0) { const m = nextOf({ dir: LW }, k); if (m >= 0) lineIn[m] += LA[k]; }
            for (let k = 0; k < M; k++) { const i = k % N, j = (k - i) / N; if (LA[k] > 0 && lineIn[k] < EDGE_FED_SHARE * LA[k] && Math.min(i, j, N - 1 - i, N - 1 - j) <= 1) area[k] = off[k] = LA[k] - lineIn[k]; }
          }
          for (let k = 0; k < M; k++) if (next[k] >= 0) into[next[k]]++;
          const ready = []; for (let k = 0; k < M; k++) if (!into[k]) ready.push(k);
          while (ready.length) { const k = ready.pop(), m = next[k]; done[k] = 1; if (m >= 0) { area[m] += area[k]; off[m] += off[k]; if (!--into[m]) ready.push(m); } }
          // What should reach the outlet: the largest river's drainage by its line, else by the D8.
          const S = LA ? L.streamsWithLines(d8.rec, w.channel.lines, N, dx) : null, own = (k) => area[k] - off[k];
          let should = 0, at = -1, big = -1, fedShould = 0, fedAt = -1, top = -1;
          for (let k = 0; k < M; k++) if (on(k) && inside(k)) { const a = LA && LA[k] > 0 ? LA[k] : d8.area[k]; if (a > should) { should = a; at = k; } if (done[k] && (big < 0 || area[k] > area[big])) big = k;
            const fed = S ? (S.beyond[k] || S.aside[k] ? 0 : S.area[k]) : d8.area[k]; if (fed > fedShould) { fedShould = fed; fedAt = k; } if (done[k] && (top < 0 || own(k) > own(top))) top = k; }
          if (top < 0) throw new Error('no channel cell inside the map');
          const circles = done.reduce((s, v) => s + !v, 0), ups = new Map(); for (let k = 0; k < M; k++) if (next[k] >= 0 && done[k]) { const b = ups.get(next[k]); if (b === undefined || own(k) > own(b)) ups.set(next[k], k); }
          const stem = [top]; let why = null;
          if (area[big] < REACH_SHARE * should) why = `the largest river the ways bring together drains ${(area[big] / 1e6).toFixed(1)} km2 at ${xy(big)}, under ${REACH_SHARE * 100} % of the ${(should / 1e6).toFixed(1)} km2 at ${xy(at)} (${circles} cells run in circles)`;
          else if (own(top) < REACH_SHARE * fedShould) why = `the river the map feeds most brings ${(own(top) / 1e6).toFixed(1)} km2 together at ${xy(top)}, under ${REACH_SHARE * 100} % of the ${(fedShould / 1e6).toFixed(1)} km2 at ${xy(fedAt)} (${circles} cells run in circles)`;
          else if (next[top] >= 0 && inside(next[top])) why = `the main stem stops inside the map at ${xy(top)}, ${(area[top] / 1e6).toFixed(1)} km2 (${circles} cells run in circles)`;
          while (!why) {
            const k = stem.at(-1), u = ups.get(k);
            if (k !== top && !inside(k)) break;
            if (u === undefined || own(u) < STEM_SHARE * own(top)) break;
            if (!on(u)) { why = `the main stem runs through ${xy(u)}, ${(area[u] / 1e6).toFixed(1)} km2, ${stem.length} cells up from the outlet ${xy(top)}: not a channel cell`; break; }
            stem.push(u);
          }
          const last = stem.at(-1);
          return { stem, why, area: own(top), reach: area[big], top, end: `${xy(last)}, ${(own(last) / 1e6).toFixed(1)} km2`, outlet: xy(top), circles };
        };
        const pipeTo = (k, m) => PIPES.findIndex((p) => p.ox === m % N - k % N && p.oy === Math.floor(m / N) - Math.floor(k / N));
        const w0 = await water.readout();
        for (let s = 0; water.time < RUN_S; s++) { if (s > 20000) return { error: `the water stuck at ${water.time} s` }; const n = Math.max(1, Math.min(240, Math.ceil((RUN_S - water.time) / water.dt))); water.step(n); const sec = n * water.dt; w.ecology.afterWater(sec, 0); w.subsurface.afterWater(sec); w.beaver.afterWater(sec); if (s % 32 === 31) await q.onSubmittedWorkDone(); }
        await q.onSubmittedWorkDone();
        const [g, depth, ch, fi, w1] = await Promise.all([T.readGround(), water.readDepthExact(), w.channel.readField(), water.readFlux(), water.readout()]);
        // BREAK: a link of the main stem turned back upstream, in the field as read (the model takes no way it
        // would have to climb, and turned aside the river comes back a cell on, which is no break).
        let broke = null;
        if (BREAK > 0) {
          const s0 = (await walk(ch)).stem, k = s0[BREAK]; if (!(BREAK < s0.length - 1)) return { error: `BREAK=${BREAK}: the main stem has ${s0.length} cells` };
          ch.dir[k] = pipeTo(k, s0[BREAK + 1]); broke = `cell (${k % N}, ${Math.floor(k / N)}), ${BREAK} up from the outlet`;
        }
        const { stem, why, area, reach, end, outlet, circles } = await walk(ch);
        const on = (k) => ch.on[k] && ch.width[k] > 0, full = (k) => ch.width[k] * ch.bedDepth[k] / dx;
        const h = (k) => (depth[k] <= full(k) ? depth[k] * dx / ch.width[k] : ch.bedDepth[k] + depth[k] - full(k));
        const bed = (k) => g[k] - ch.bedDepth[k];
        // The share of each main-stem channel cell's outflow that leaves through its channel links.
        const linkPipe = (k, p) => { const m = (Math.floor(k / N) + PIPES[p].oy) * N + k % N + PIPES[p].ox; return ch.dir[k] === p || (m >= 0 && m < N * N && on(m) && ch.dir[m] === PIPES[p].opp); };
        let qAll = 0, qLink = 0;
        for (const k of stem) { if (!on(k)) continue; for (let p = 0; p < 8; p++) { const v = Math.max(0, fi[8 * k + (PIPES[p].buf === 'A' ? 0 : 4) + 'xyzw'.indexOf(PIPES[p].c)]); qAll += v; if (linkPipe(k, p)) qLink += v; } }
        const ratios = [], left = { 'no fall': 0, dry: 0, 'over its banks': 0 };
        for (let s = stem.length - 1; s > 0; s--) {
          const k = stem[s], m = stem[s - 1], pk = pipeTo(k, m);   // k drains into m
          const S = (bed(k) - bed(m)) / ((PIPES[pk].diag ? Math.SQRT2 : 1) * dx), hk = h(k);
          if (!(S > 1e-6)) { left['no fall']++; continue; }
          if (!(hk > 1e-3)) { left.dry++; continue; }
          if (hk >= ch.bedDepth[k]) { left['over its banks']++; continue; }
          let qo = 0; for (let p = 0; p < 8; p++) qo += Math.max(0, fi[8 * k + p]);
          const A = ch.width[k] * hk, qM = A * (A / (ch.width[k] + 2 * hk)) ** (2 / 3) * Math.sqrt(S) / C.CHANNEL_N_S_PER_M_1_3;
          ratios.push(qo / qM);
        }
        // For the record, the old walk: the trunk of the leaf's D8 on the filled ground, its pairs.
        const filled = L.filledGround(g, N, T.openEdges), d8 = L.drainageArea(filled, N, dx), up = new Map(), old = { pairs: 0, linked: 0, unlinked: 0, 'one or both not channel cells': 0 };
        let t8 = -1; for (let k = 0; k < N * N; k++) { if (inside(k) && (t8 < 0 || d8.area[k] > d8.area[t8])) t8 = k; if (d8.rec[k] >= 0) { const b = up.get(d8.rec[k]); if (b === undefined || d8.area[k] > d8.area[b]) up.set(d8.rec[k], k); } }
        for (let m = t8, k = up.get(m); k !== undefined && d8.area[k] >= STEM_SHARE * d8.area[t8]; m = k, k = up.get(m)) {
          const pk = pipeTo(k, m); old.pairs++;
          if (pk < 0 || !on(k) || !on(m)) old['one or both not channel cells']++; else if (ch.dir[k] === pk || ch.dir[m] === PIPES[pk].opp) old.linked++; else old.unlinked++;
        }
        ratios.sort((a, b) => a - b);
        const inn = w1.rainIn - w0.rainIn,   // the rain, springs and what came out of the ground (model/subsurface.js books it as the water's own in)
          lost = (w1.infiltrated - w0.infiltrated) + (w1.evaporated - w0.evaporated) + (w1.out - w0.out);
        const through = Math.max(inn + lost, 1e-9), off = (w1.stored - w0.stored) - (inn - lost);
        return { N, dx, stem: stem.length, area: area / 1e6, reach: reach / 1e6, why, end, outlet, circles, broke, left, old, n: ratios.length, p10: ratios[Math.floor(0.1 * ratios.length)], med: ratios[Math.floor(ratios.length / 2)], p90: ratios[Math.floor(0.9 * ratios.length)], linkShare: qLink / Math.max(qAll, 1e-12), balance: off / through, inn, lost, dS: w1.stored - w0.stored };
      } finally { w.state.gridCap = keep; }
    }, { scene, cap, RUN_S, STEM_SHARE, EDGE_CELLS, EDGE_FED_SHARE, REACH_SHARE, BREAK });
    if (r.error) { bad.push(`${scene}: ${r.error}`); continue; }
    const label = `${scene} at ${r.N} (${r.dx} m)`;
    const broken = r.broke ? ` [broken on purpose at ${r.broke}]` : '', list = (o) => Object.entries(o).map(([a, b]) => `${b} ${a}`).join(', ');
    if (r.why) { bad.push(`${label}: ${r.why}${broken}`); continue; }
    if (!(r.stem > 1) || !(r.n > 0)) { bad.push(`${label}: no main-stem pairs to judge (${r.stem} cells; left out: ${list(r.left)})`); continue; }
    if (!(r.linkShare >= MIN_LINK_FLOW)) { bad.push(`${label}: ${(100 * r.linkShare).toFixed(2)} % of the main stem's outflow leaves through its channel links, under ${MIN_LINK_FLOW * 100} %${broken}`); continue; }
    if (!(r.med >= MANNING_BAND[0] && r.med <= MANNING_BAND[1])) { bad.push(`${label}: the main stem's flow is ${r.med.toFixed(3)} of Manning's at the median (p10 ${r.p10.toFixed(3)}, p90 ${r.p90.toFixed(3)}, ${r.n} pairs), outside ${MANNING_BAND.join('-')}`); continue; }
    if (!(Math.abs(r.balance) <= BALANCE_TOL)) { bad.push(`${label}: the water's balance is off by ${(r.balance * 100).toFixed(4)} % of what went through (stored ${r.dS.toFixed(1)} m3, in ${r.inn.toFixed(1)}, out ${r.lost.toFixed(1)})`); continue; }
    out[scene] = `${r.dx} m: a main stem of ${r.stem} cells from ${r.outlet}, ${r.area.toFixed(0)} km2 of the map's own (${r.reach.toFixed(0)} km2 reach one outlet), to ${r.end}; ${(100 * r.linkShare).toFixed(2)} % of its outflow through channel links; Q / Q_Manning p10 ${r.p10.toFixed(3)}, median ${r.med.toFixed(3)}, p90 ${r.p90.toFixed(3)} (${r.n} of ${r.stem - 1} pairs judged; left out: ${list(r.left)}); the balance ${(r.balance * 100).toFixed(5)} %; the filled ground's trunk: ${list(r.old)}${broken}`;
  }
  if (bad.length) throw new Error(bad.join('\n        ') + '\n        ' + Object.entries(out).map(([k, v]) => `${k}: ${v}`).join('\n        '));
  return out;
}
