// The stream card on the overview's drawn rivers (open item 58): its flow and its drainage area come
// from one and the same stream. The averaged ground's network runs beside a river's surveyed line, so
// a card that took its area there gave the river's flow over a gully's area, thousands of times normal.
// In Node, a made-up river on a line with a gully's stream running two cells beside it:
// 1. a click on the river reads the river's flow and the line's area, a click on the gully's stream
//    the gully's own, a click midway (as near to both) the line; the river's ground network, moved a
//    cell aside, has no say; a line from the edge brings its area from beyond the map. The river's card
//    has the line's own order and name; above the first named cell, and on the gully that runs into
//    the river, it is an unnamed tributary of it; the gully's order is the ground's, but not over the river's.
// In the page, the overview at 512 and at 1024 after RUN_S of water, clicked at up to CLICKS of the
// line cells over MIN_KM2 and up to CLICKS running streams off the lines within reach of one:
// 2. the flow of every card is the flow through the card's own cell, by the pipes, to FLOW_TOL (at
//    MIN_AGREE of the cards at least); where the stream is over its banks, no less than that;
// 3. the area of every card on a line is the line's own, or, where a larger river only clips the cell
//    or it is a side channel, less (how many, printed); the card is the nearest channel cell of a line
//    or nearer; a click on a stream off the lines reads that cell; and between storms the flow fits
//    the area, FIT_BAND times normal at MIN_AGREE of the lines' cards the map feeds;
// 4. a river whose basin lies off the map by over a tenth says so and is not set against normal, the
//    others are; at most MAX_TIMES_SHARE of the lines' other cards say over MAX_TIMES times normal
//    between storms (at 512 one ponded reach by the west edge sloshes: its cells are printed).
// On Moormans River at 512, a scene without lines, after RUN_S of water, clicked at up to CLICKS mouths
// (a running stream over MOUTH_KM2 whose next cell drains over CARD_SAME_STREAM times as much):
// 5. every card reads at least what its own cell carries, or the same stream's cell just above (the water
//    may pass the network's cell a cell aside), to FLOW_TOL (a stream of 29 km^2 read "dry
//    now" at a mouth while this was made), and MIN_AGREE of them no more of the river's water: within
//    the banks no more than the cell carries, to FLOW_TOL; over them, where a brook also runs in the
//    cells beside it, at most FIT_BAND's upper end times the larger of that and its normal flow.
import { CARD_SAME_STREAM, streamCard, filledGround, drainageArea, streamsWithLines, offMapArea, LEAF_CHANNEL_M2, CARD_SNAP_CELLS } from '../../model/leaf.js';
import { PIPES } from '../../model/pipes.js';

export const name = 'the stream card on the overview\'s rivers: flow and area from the same stream';

const RUN_S = 3600;        // s of water after opening; chosen (past the start from rest, open item 55)
const CLICKS = 300;        // cards of each kind a grid; chosen
const MOUTH_KM2 = 1;       // km^2, the streams clicked at their mouths; chosen
const MIN_KM2 = 50;        // km^2, the line cells clicked; chosen
const FLOW_TOL = 0.25;     // of the cell's own flow; chosen
const MIN_AGREE = 0.95;    // of the cards; chosen
const FIT_BAND = [0.5, 1.5];   // times normal; chosen (the card's own "about normal")
const MAX_TIMES_SHARE = 0.02;   // of the cards; chosen
const MAX_TIMES = 5;       // times normal, a river the map feeds, no storm; chosen

function madeUp() {
  const N = 64, dx = 76, n = N * N, OPEN = { north: true, south: true, west: true, east: true }, K = (i, j) => j * N + i, E = PIPES.findIndex((p) => p.ox === 1 && p.oy === 0);
  const ground = new Float32Array(n); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) ground[K(i, j)] = 100 + (N - 1 - i) * 0.1 + Math.abs(j - 31) * 0.5;   // the ground's low line at row 31
  const filled = filledGround(ground, N, OPEN), { area, rec } = drainageArea(filled, N, dx);
  const lines = { area: new Float32Array(n).fill(-1), way: new Int8Array(n).fill(-1), order: new Uint8Array(n) }, names = new Uint16Array(n), on = new Uint8Array(n), depth = new Float32Array(n), vel = new Float32Array(2 * n), fx = new Float32Array(8 * n);
  const run = (j, q, i0 = 0) => { for (let i = i0; i < N; i++) { const k = K(i, j); on[k] = 1; depth[k] = 0.5; vel[2 * k] = 0.3; if (i < N - 1) fx[8 * k + E] = q; } };
  for (let i = 0; i < N; i++) { lines.area[K(i, 30)] = 9e8; lines.way[K(i, 30)] = i < N - 1 ? E : -1; lines.order[K(i, 30)] = 6; if (i >= 20) names[K(i, 30)] = 3; }   // the river's line, a cell from the ground's
  run(30, 10); run(34, 0.01);
  lines.offMap = offMapArea(lines, N);
  const S = { ...streamsWithLines(rec, lines, N, dx), lines }; for (let i = 0; i < N; i++) { S.area[K(i, 34)] = 2 * LEAF_CHANNEL_M2; S.next[K(i, 34)] = i < N - 2 ? K(i + 1, 34) : K(i, 30); }   // the gully's stream
  const g = { N, dx, ground, filled, area, rec, order: new Uint8Array(n).fill(5), streams: S, chan: { on, width: new Float32Array(n).fill(20), bedDepth: new Float32Array(n).fill(3) }, depth, vel, flux: { i: fx }, open: OPEN, velKnown: false };
  const river = streamCard(g, K(30, 30), names), above = streamCard(g, K(10, 30), names), gully = streamCard(g, K(30, 34), names), mid = streamCard(g, K(30, 32)), side = streamCard(g, K(30, 33));
  const want = (c, what, q, a) => { if (!c || Math.abs(c.discharge - q) > 1e-6 || Math.abs(c.area - a) > 1) throw new Error(`made up: a click ${what} reads ${c?.discharge} m3/s over ${c?.area} m2, not ${q} over ${a}`); };
  want(river, 'on the river', 10, 9e8); want(gully, "on the gully's stream", 0.01, 2 * LEAF_CHANNEL_M2); want(mid, 'as near to both', 10, 9e8); want(side, "a cell from the gully's stream, three from the river", 0.01, 2 * LEAF_CHANNEL_M2);
  if (river.order !== 6 || !(river.fromBeyond === true)) throw new Error(`made up: the river's card gives order ${river.order} and ${river.fromBeyond ? 'a' : 'no'} basin beyond the map, not 6 and one`);
  if (river.nameId !== 3 || river.tributary || above.nameId !== 3 || !above.tributary || gully.nameId !== 3 || !gully.tributary) throw new Error(`made up: names ${[river, above, gully].map((c) => `${c.nameId}${c.tributary ? ' (tributary of)' : ''}`).join(', ')}, not 3, 3 (tributary of), 3 (tributary of)`);
  const low = lines.order.slice(); lines.order.fill(3); const capped = streamCard(g, K(30, 34), names).order; lines.order.set(low);   // the ground's network says 5 there
  if (gully.order !== 5 || capped !== 3) throw new Error(`made up: the gully's order is ${gully.order} into a river of order 6 and ${capped} into one of order 3, not 5 and 3`);
  // Rivers at the map's edge: one comes in with a brook joining it there (the James on the overview), one leaves with a side stream joining it there.
  const at = { area: new Float32Array(n).fill(-1), way: new Int8Array(n).fill(-1) }, put = (i, j, a) => { at.area[K(i, j)] = a; at.way[K(i, j)] = i < N - 1 ? E : -1; };
  put(0, 10, 5e6); for (let i = 1; i < N; i++) put(i, 10, 9e8); for (let i = 20; i < N; i++) put(i, 40, i < N - 2 ? 6e8 : 9e8);
  const off = offMapArea(at, N), inn = off[K(30, 10)], leaves = off[K(N - 1, 40)];
  if (Math.abs(inn - 9e8) > 100 || leaves !== 0) throw new Error(`made up: a river that comes in where a brook joins it has ${inn / 1e6} km2 beyond the map, not 900; one that leaves where a stream joins it ${leaves / 1e6}, not 0`);
  return `river ${river.discharge} m3/s over ${river.area / 1e6} km2, gully ${gully.discharge} over ${gully.area / 1e6}, midway the river`;
}

export async function run(page) {
  const out = {}, bad = []; let made = null;
  try { made = madeUp(); out.madeUp = made; } catch (e) { bad.push(e.message); }
  for (const cap of [512, 1024]) {
    const r = await page.evaluate(async ({ cap, RUN_S, CLICKS, MIN_KM2, SNAP }) => {
      const w = window.watershed, keep = w.state.gridCap, q = w.renderer.backend.device.queue, { PIPES } = await import('/model/pipes.js'), Lf = await import('/model/leaf.js');
      try {
        w.state.gridCap = cap; w.pause(); await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-overview/scene.json' });
        if (!w.spun) return { error: 'did not open on its spun-up state' };
        const W = w.water, N = w.terrain.size, dx = w.terrain.cellSize, n = N * N;
        while (W.time < RUN_S) { for (let b = 0; b < 8 && W.time < RUN_S; b++) { W.step(240); const s = 240 * W.dt; w.ecology.afterWater(s, 0); w.subsurface.afterWater(s); } await q.onSubmittedWorkDone(); }
        const o = w.channel.bedOver.value.array, line = (k) => (o[4 * k] >= 0 ? o[4 * k + 2] : 0), [f, fi, depth] = await Promise.all([w.channel.readField(), W.readFlux(), W.readDepth()]);
        // The flow through a cell, the larger of what the pipes bring and take.
        const through = (k) => { const i = k % N, j = (k - i) / N; let a = 0, b = 0; PIPES.forEach((p, m) => { a += Math.max(0, fi[8 * k + m]); const x = i - p.ox, y = j - p.oy; if (x >= 0 && y >= 0 && x < N && y < N) b += Math.max(0, fi[8 * (y * N + x) + m]); }); return Math.max(a, b); };
        const near = (k) => { const i = k % N, j = (k - i) / N; let best = Infinity; for (let y = -SNAP; y <= SNAP; y++) for (let x = -SNAP; x <= SNAP; x++) { const a = i + x, b = j + y; if (a >= 0 && b >= 0 && a < N && b < N && line(b * N + a) > 0 && f.on[b * N + a] && own[b * N + a] >= Lf.LEAF_CHANNEL_M2) best = Math.min(best, x * x + y * y); } return best; };
        const pick = (l) => { const s = Math.max(1, Math.floor(l.length / CLICKS)); return l.filter((_, m) => m % s === 0).slice(0, CLICKS); };
        // What drains to a cell off the lines without crossing one: under a stream's, a wet cell is no stream of its own.
        const g0 = await w.terrain.readGround(), area = Float32Array.from({ length: n }, (_, k) => line(k)), way = Int8Array.from({ length: n }, (_, k) => o[4 * k + 1]);
        const offMap = Lf.offMapArea({ area, way }, N), own = Lf.streamsWithLines(Lf.drainageArea(Lf.filledGround(g0, N, w.terrain.openEdges), N, dx).rec, { area, way, offMap }, N, dx).area;
        const onLines = [], beside = []; for (let k = 0; k < n; k++) { if (line(k) >= MIN_KM2 * 1e6) onLines.push(k); else if (!line(k) && f.on[k] && own[k] >= Lf.LEAF_CHANNEL_M2 && near(k) <= SNAP * SNAP) beside.push(k); }
        const R = w.constants.SUB_START_RECHARGE_MM_PER_YR / 1000 / w.constants.SECONDS_PER_YEAR, high = onLines.filter((k) => own[k] >= 0.999 * line(k) && offMap[k] <= 0.1 * line(k) && through(k) > 5 * R * line(k)).map((k) => `${k % N},${Math.floor(k / N)}`);
        const cards = [];
        for (const [kind, l] of [['line', pick(onLines)], ['beside', pick(beside)]]) for (const k of l) {
          const c = await w.cardAt((k % N + 0.5) * dx, (Math.floor(k / N) + 0.5) * dx), D = near(k);
          if (!c || c.flooded) { cards.push({ kind, k, none: true, D }); continue; }
          const m = c.cell, d = (m % N - k % N) ** 2 + (Math.floor(m / N) - Math.floor(k / N)) ** 2;
          cards.push({ kind, k, D, d, m, area: c.area, lineArea: line(m), q: c.discharge, own: through(m), ratio: c.discharge / c.normal, beyond: !!c.fromBeyond, aside: !!c.aside, text: c.lines.join(' / '), over: depth[m] > f.width[m] * f.bedDepth[m] / dx });
        }
        return { N, lines: onLines.length, besides: beside.length, cards, high };
      } finally { w.state.gridCap = keep; }
    }, { cap, RUN_S, CLICKS, MIN_KM2, SNAP: CARD_SNAP_CELLS });
    if (r.error) throw new Error(`${cap}: ${r.error}`);
    const at = (c) => `cell ${c.k % r.N},${Math.floor(c.k / r.N)}: ${c.q?.toPrecision(3)} m3/s over ${(c.area / 1e6).toFixed(2)} km2, its own cell carrying ${c.own?.toPrecision(3)}${c.lineArea ? `, the line's ${(c.lineArea / 1e6).toFixed(2)} km2` : ''}`;
    const L = r.cards.filter((c) => c.kind === 'line'), B = r.cards.filter((c) => c.kind === 'beside');
    if (L.length < 100 || B.length < 20) throw new Error(`${cap}: only ${L.length} clicks on lines and ${B.length} on streams beside them: nothing judged`);
    const differ = (l) => l.filter((c) => c.none || (c.over ? c.own - c.q : Math.abs(c.q - c.own)) > FLOW_TOL * Math.max(c.own, 1e-6));
    const judge = (l, what) => { const d = differ(l); if (d.length > (1 - MIN_AGREE) * l.length) bad.push(`${cap}: ${d.length} of ${l.length} cards ${what} give another stream's flow than their own cell carries, e.g. ${d.filter((c) => !c.none).slice(0, 2).map(at).join('; ')}`); return d.length; };
    const dl = judge(L, 'on the lines'), db = judge(B, 'on streams beside them');
    const offArea = L.filter((c) => !c.none && c.D < Infinity && c.d >= c.D && !(c.area > 0 && c.area <= 1.001 * c.lineArea)), less = L.filter((c) => !c.none && c.aside), far = L.filter((c) => !c.none && c.D < Infinity && c.d > c.D);
    if (offArea.length) bad.push(`${cap}: ${offArea.length} of ${L.length} cards on the lines give no area of the line's, e.g. ${at(offArea[0])}`);
    if (far.length) bad.push(`${cap}: ${far.length} cards took a stream further off than the nearest running line`);
    const strayed = B.filter((c) => !c.none && c.d > 0 && c.D > 0 && !(c.d <= c.D)), moved = B.filter((c) => c.none || c.d > 0);
    if (strayed.length) bad.push(`${cap}: ${strayed.length} clicks on a stream beside a line went past it`);
    const fed = r.cards.filter((c) => !c.none && !c.beyond && !c.aside), wild = fed.filter((c) => c.kind === 'line').filter((c) => c.ratio > MAX_TIMES), beyond = r.cards.filter((c) => c.beyond);
    if (wild.length > MAX_TIMES_SHARE * L.length) bad.push(`${cap}: ${wild.length} cards say over ${MAX_TIMES} times normal, e.g. ${at(wild[0])}`);
    if (!beyond.length) bad.push(`${cap}: no card says its river's basin lies off the map (the James crosses the corner)`);
    const said = beyond.filter((c) => /normal/.test(c.text) || !/off this map/.test(c.text)), unsaid = r.cards.filter((c) => !c.none && !c.beyond && (/off this map/.test(c.text) || (c.aside && /normal/.test(c.text))));
    if (said.length || unsaid.length) bad.push(`${cap}: the words do not follow the basin off the map: ${(said[0] ?? unsaid[0]).text}`);
    const lf = L.filter((c) => !c.none && !c.beyond && !c.aside), left = lf.filter((c) => c.ratio < FIT_BAND[0] || c.ratio > FIT_BAND[1]), rs = lf.map((c) => c.ratio).sort((a, b) => a - b), pc = (p) => rs[Math.min(rs.length - 1, Math.floor(p * rs.length))]?.toFixed(2);
    if (left.length > (1 - MIN_AGREE) * lf.length) bad.push(`${cap}: ${left.length} of ${lf.length} cards on lines the map feeds are outside ${FIT_BAND.join('-')} times normal`);
    out[cap] = `${L.length} of ${r.lines} line cells clicked: ${dl} with another flow than their cell's, ${L.filter((c) => c.none).length} without a card; ${less.length} clipped by a larger river or on a side channel; ${L.filter((c) => c.beyond).length} fed from off the map; the ${lf.length} others ${pc(0)}-${pc(1)} times normal (p5 ${pc(0.05)}, median ${pc(0.5)}, p95 ${pc(0.95)}), outside 0.5-1.5: ${left.length}; ${B.length} of ${r.besides} streams beside a line: ${db} with another flow, ${moved.length} read another cell; over their banks ${L.filter((c) => c.over).length} and ${B.filter((c) => c.over).length}`;
    out[`${cap} high`] = `${r.high.length} line cells carry over 5 times normal: ${r.high.join(' ')}`;
    out[`${cap} left`] = left.slice(0, 6).map((c) => `${at(c)} (${c.ratio.toFixed(2)})`).join('; ') || 'none';
    out[`${cap} differ`] = [...differ(L).slice(0, 4), ...differ(B).slice(0, 4)].map((c) => (c.none ? `${c.k} none` : at(c))).join('; ') || 'none';
    out[`${cap} says`] = `${lf[lf.length >> 1]?.text} | ${beyond[0]?.text}`;
  }
  const m = await page.evaluate(async ({ RUN_S, CLICKS, MOUTH_KM2, SAME }) => {
    const w = window.watershed, keep = w.state.gridCap, q = w.renderer.backend.device.queue, { PIPES } = await import('/model/pipes.js'), Lf = await import('/model/leaf.js');
    try {
      w.state.gridCap = 512; w.pause(); await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-moormans/scene.json' });
      if (!w.spun) return { error: 'did not open on its spun-up state' };
      if (w.channel.lines) return { error: 'has lines now: this part needs a scene without' };
      const W = w.water, N = w.terrain.size, dx = w.terrain.cellSize, n = N * N;
      while (W.time < RUN_S) { for (let b = 0; b < 8 && W.time < RUN_S; b++) { W.step(240); const s = 240 * W.dt; w.ecology.afterWater(s, 0); w.subsurface.afterWater(s); } await q.onSubmittedWorkDone(); }
      const [g, f, fi, depth] = await Promise.all([w.terrain.readGround(), w.channel.readField(), W.readFlux(), W.readDepth()]), { area, rec } = Lf.drainageArea(Lf.filledGround(g, N, w.terrain.openEdges), N, dx);
      const through = (k) => { const i = k % N, j = (k - i) / N; let a = 0, b = 0; PIPES.forEach((p, c) => { a += Math.max(0, fi[8 * k + c]); const x = i - p.ox, y = j - p.oy; if (x >= 0 && y >= 0 && x < N && y < N) b += Math.max(0, fi[8 * (y * N + x) + c]); }); return Math.max(a, b); };
      const above = (k) => { let u = -1; const i = k % N, j = (k - i) / N; PIPES.forEach((p) => { const x = i + p.ox, y = j + p.oy, c = y * N + x; if (x >= 0 && y >= 0 && x < N && y < N && rec[c] === k && (u < 0 || area[c] > area[u])) u = c; }); return u >= 0 && f.on[u] && area[u] >= area[k] / SAME ? through(u) : 0; };
      const all = []; for (let k = 0; k < n; k++) if (f.on[k] && area[k] >= MOUTH_KM2 * 1e6 && rec[k] >= 0 && area[rec[k]] > SAME * area[k]) all.push(k);
      const s = Math.max(1, Math.ceil(all.length / CLICKS)), cards = [];
      for (let c = 0; c < all.length; c += s) { const k = all[c], a = await w.cardAt((k % N + 0.5) * dx, (Math.floor(k / N) + 0.5) * dx); cards.push(a && !a.flooded ? { k, m: a.cell, q: a.discharge, own: Math.max(through(a.cell), above(a.cell)), area: a.area, normal: a.normal, over: depth[a.cell] > f.width[a.cell] * f.bedDepth[a.cell] / dx } : { k, none: true }); }
      return { N, mouths: all.length, cards };
    } finally { w.state.gridCap = keep; }
  }, { RUN_S, CLICKS, MOUTH_KM2, SAME: CARD_SAME_STREAM });
  if (m.error) throw new Error(`Moormans River at 512: ${m.error}`);
  if (m.cards.length < 20) throw new Error(`Moormans River at 512: only ${m.cards.length} mouths clicked: nothing judged`);
  const atM = (c) => (c.none ? `cell ${c.k % m.N},${Math.floor(c.k / m.N)}: no card` : `cell ${c.k % m.N},${Math.floor(c.k / m.N)}: ${c.q.toPrecision(3)} m3/s over ${(c.area / 1e6).toFixed(1)} km2, its own cell carrying ${c.own.toPrecision(3)}, normally ${c.normal.toPrecision(3)}`);
  const short = m.cards.filter((c) => c.none || c.q < (1 - FLOW_TOL) * c.own), more = m.cards.filter((c) => !c.none && c.q > (c.over ? FIT_BAND[1] * Math.max(c.own, c.normal) : (1 + FLOW_TOL) * c.own));
  if (short.length) bad.push(`mouths on Moormans River: ${short.length} of ${m.cards.length} cards read less than their own cell carries, e.g. ${short.sort((a, b) => (b.own ?? 0) - (a.own ?? 0)).slice(0, 3).map(atM).join('; ')}`);
  if (more.length > (1 - MIN_AGREE) * m.cards.length) bad.push(`mouths on Moormans River: ${more.length} of ${m.cards.length} cards read more than their own stream carries, e.g. ${more.slice(0, 3).map(atM).join('; ')}`);
  out.mouths = `Moormans River at 512: ${m.cards.length} of ${m.mouths} mouths clicked, ${m.cards.filter((c) => c.over).length} over their banks; ${short.length} read less than their own cell carries, ${more.length} more than their own stream`;
  await page.evaluate(async () => { const w = window.watershed; await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED }); });
  if (bad.length) throw new Error(bad.join('\n        ') + '\n        ' + Object.entries(out).map(([k, v]) => `${k}: ${v}`).join('\n        '));
  return out;
}
