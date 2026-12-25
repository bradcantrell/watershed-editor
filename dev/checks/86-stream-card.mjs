// The stream card and the stream names (stage 4 part 3; streamCard in model/leaf.js,
// tools/nhd_names.mjs; decision 102).
// In Node (the card alone, on a made-up grid):
// 1. A channel five cells wide, 0.5 m deep, flowing east at 1 m/s: the card's discharge is the flux
//    across it, 5 x 0.5 x 1 x 10 m = 25 m^3/s; a click 3 cells off it snaps to it; with names only
//    downstream, it is an unnamed tributary of that name; off the streams there is no card.
// 1b. A stream one cell wide with a deeper, almost still pool two cells beside it: a click on the
//    stream reads the stream, 0.1 x 1 x 10 m = 1 m^3/s at 1 m/s, not the pool (decision 138).
// 1c. A stream one cell wide carrying 1 m^3/s by the pipes' own flows, straight, diagonal and round a
//    corner: the card reads 1 m^3/s at every cell of it, not sqrt(2) on the diagonal (decision 138).
// In the page:
// 2. Every name in the Rivanna scenes' tables is on the map in the page (loaded and decoded), but the
//    ones whose NHD lines come in from beyond the map's edge (said by name); and the names follow the
//    channels: each named cell is a channel cell.
// 3. The steady start, the streams filled on base flow: the card on Doyles River's main stem says
//    how its flow stands against normal (reported, with the ratio).
// 3b. Doyles River's spun-up start, paused (decision 120): before the first water step the file's
//    water has no flow yet, so the card on the main stem does not say "dry now" but that the water
//    is only starting to move, once; after a minute of water it says what the stem carries.
// 4. A click with the look tool on a stream shows the card; a click off the streams shows none.
// 5. On a phone, a long press over a stream shows the card.
import { filledGround, drainageArea, streamCard, LEAF_CHANNEL_M2 } from '../../model/leaf.js';
import { PIPES } from '../../model/pipes.js';
import { openAsPhone, touch } from '../lib/mobile.mjs';

export const name = 'the stream card: flow across the channel, names, a click and a long press';

const OPEN = { north: true, south: true, west: true, east: true };

export async function run(page) {
  const out = {};
  // 1. Made-up channel.
  {
    const N = 64, dx = 10, ground = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) ground[j * N + i] = 100 + (N - 1 - i) * dx * 0.01;
    const filled = filledGround(ground, N, OPEN), { rec } = drainageArea(filled, N, dx);
    const area = new Float32Array(N * N).fill(1e3), depth = new Float32Array(N * N), vel = new Float32Array(2 * N * N), names = new Uint16Array(N * N);
    for (let j = 30; j <= 34; j++) for (let i = 0; i < N; i++) { const k = j * N + i; area[k] = 2 * LEAF_CHANNEL_M2; depth[k] = 0.5; vel[2 * k] = 1; }
    for (let j = 30; j <= 34; j++) names[j * N + N - 2] = 7;   // named only near the east edge
    const g = { N, dx, ground, filled, area, rec, order: new Uint8Array(N * N).fill(1), depth, vel, open: OPEN, sheetN: () => 0.24, paved: () => false };
    const c = streamCard(g, 32 * N + 20, names), off = streamCard(g, 37 * N + 20, names), none = streamCard(g, 45 * N + 20, names);
    if (!c || Math.abs(c.discharge - 25) > 1e-6) throw new Error(`a channel 5 cells wide, 0.5 m deep at 1 m/s: the card's discharge is ${c?.discharge}, not 25 m3/s`);
    if (Math.abs(c.speed - 1) > 1e-9) throw new Error(`the card's speed is ${c.speed}, not 1 m/s`);
    if (!off || off.cell !== 34 * N + 20) throw new Error(`a click 3 cells off the channel did not snap to it (${off?.cell})`);
    if (c.nameId !== 7 || !c.tributary) throw new Error(`with a name only downstream, the card is not a tributary of it (${c.nameId}, ${c.tributary})`);
    if (none) throw new Error('a click 11 cells off the streams gave a card');
    const d2 = new Float32Array(N * N), v2 = new Float32Array(2 * N * N);
    for (let i = 0; i < N; i++) { d2[32 * N + i] = 0.1; v2[2 * (32 * N + i)] = 1; }
    d2[34 * N + 20] = 0.5; v2[2 * (34 * N + 20)] = 0.005;
    const s = streamCard({ ...g, depth: d2, vel: v2 }, 32 * N + 20, names);
    if (!s || Math.abs(s.discharge - 1) > 1e-6 || Math.abs(s.speed - 1) > 1e-6) throw new Error(`beside a deep still pool the card reads ${s?.discharge} m3/s at ${s?.speed} m/s, not the stream's 1 m3/s at 1 m/s`);
    for (const [shape, step] of [['straight', () => [1, 0]], ['diagonal', () => [1, 1]], ['round a corner', (q) => (q < 20 ? [1, 0] : [0, 1])]]) {
      const path = [[8, 8]]; for (let q = 0; q < 40; q++) { const [i, j] = path.at(-1), [x, y] = step(q); path.push([i + x, j + y]); }
      const d3 = new Float32Array(N * N), v3 = new Float32Array(2 * N * N), fx = new Float32Array(8 * N * N), a3 = new Float32Array(N * N).fill(1e3);
      path.forEach(([i, j], q) => {
        const k = j * N + i, s = step(Math.min(q, 39)), b = q ? step(q - 1) : s; d3[k] = 0.1; a3[k] = 2 * LEAF_CHANNEL_M2;
        if (q < 40) fx[8 * k + PIPES.findIndex((p) => p.ox === s[0] && p.oy === s[1])] = 1;
        v3[2 * k] = (s[0] + b[0]) / 2 / (0.1 * dx); v3[2 * k + 1] = (s[1] + b[1]) / 2 / (0.1 * dx);
      });
      const gs = { ...g, area: a3, depth: d3, vel: v3, flux: { i: fx } };
      for (let q = 5; q < 36; q++) { const c3 = streamCard(gs, path[q][1] * N + path[q][0], null); if (!c3 || Math.abs(c3.discharge - 1) > 1e-6) throw new Error(`a stream of 1 m3/s, ${shape}, reads ${c3?.discharge} m3/s at its cell ${q}`); }
    }
    out.madeUp = `discharge ${c.discharge} m3/s across 5 cells at ${c.speed} m/s; snaps 3 cells; tributary of name ${c.nameId}`;
  }

  const p = await page.evaluate(async () => {
    const w = window.watershed, L = await import('/model/leaf.js'), res = {};
    try {
      // 2. Names on both Rivanna scenes, on the ground as loaded (the page stays paused, so erosion
      // does not move the bed meanwhile).
      for (const [key, scene] of [['doyles', 'scenes/rivanna-doyles/scene.json'], ['moormans', 'scenes/rivanna-moormans/scene.json']]) {
        await w.newLandscape({ kind: 'scene', scene });
        const meta = await (await fetch('/' + scene)).json(), nm = w.names, T = w.terrain, N = T.size;
        if (!nm || nm.grid.length !== N * N) return { error: `${key}: no names loaded (${nm?.grid?.length})` };
        const ids = new Set(); for (const v of nm.grid) if (v) ids.add(v);
        const want = meta.names.table.filter((t) => !meta.names.fromBeyondTheMap.includes(t)), have = new Set([...ids].map((v) => nm.table[v - 1]));
        const missing = want.filter((t) => !have.has(t));
        const ground = await T.readGround(), { area } = L.drainageArea(L.filledGround(ground, N, T.openEdges), N, T.cellSize);
        let off = 0, named = 0; for (let k = 0; k < N * N; k++) if (nm.grid[k]) { named++; if (area[k] < L.LEAF_CHANNEL_M2) off++; }
        res[key] = { names: nm.table.length, onMap: have.size, missing, fromBeyond: meta.names.fromBeyondTheMap, named, offChannel: off, size: N };
      }
      // 3. Doyles River's main stem at the steady start, streams filled.
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      w.resume();   // the harness pauses the page; the card's readback and the click are the page's own
      w.setRain(false); await w.fillStreams();
      const T = w.terrain, N = T.size, dx = T.cellSize, nm = w.names, id = nm.table.indexOf('Doyles River') + 1;
      const ground = await T.readGround(), { area } = L.drainageArea(L.filledGround(ground, N, T.openEdges), N, dx);
      let best = -1; for (let k = 0; k < N * N; k++) if (nm.grid[k] === id && (best < 0 || area[k] > area[best])) best = k;
      const at = (k) => [((k % N) + 0.5) * dx, (Math.floor(k / N) + 0.5) * dx];
      // Halfway down: the cell of the main stem with half the largest drainage.
      let mid = best; for (let k = 0; k < N * N; k++) if (nm.grid[k] === id && Math.abs(area[k] - area[best] / 2) < Math.abs(area[mid] - area[best] / 2)) mid = k;
      const c = await w.cardAt(...at(mid));
      res.steady = c ? { lines: c.lines, ratio: +(c.discharge / c.normal).toFixed(3), discharge: +c.discharge.toFixed(4), normal: +c.normal.toFixed(4), q2: +c.q2.toFixed(2), areaKm2: +(c.area / 1e6).toFixed(1) } : null;
      // 3b. The spun-up start, before the first water step and after a minute of it (the page paused).
      {
        w.pause();
        await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: true });
        if (!w.spun) return { error: 'Doyles River opened without its spun-up start: nothing to test before the first step' };
        const g2 = await T.readGround(), a2 = L.drainageArea(L.filledGround(g2, N, T.openEdges), N, dx).area;
        let b2 = -1; for (let k = 0; k < N * N; k++) if (nm.grid[k] === id && (b2 < 0 || a2[k] > a2[b2])) b2 = k;
        let m2 = b2; for (let k = 0; k < N * N; k++) if (nm.grid[k] === id && Math.abs(a2[k] - a2[b2] / 2) < Math.abs(a2[m2] - a2[b2] / 2)) m2 = k;
        const before = await w.cardAt(...at(m2)), since0 = w.water.sinceDepthSet;
        const per = Math.round(60 / w.water.dt); w.water.step(per); await w.renderer.backend.device.queue.onSubmittedWorkDone();
        const after = await w.cardAt(...at(m2));
        res.spun = { before: before?.lines, after: after?.lines, since0, afterQ: after?.discharge };
        await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
        w.resume(); w.setRain(false); await w.fillStreams();
      }
      // 4. A click with the look tool, on the stream and off it, through the page's pointer.
      w.setTool('look'); w.setView('plan'); w.view.resetView();
      for (let q = 0; q < 3; q++) await new Promise((r) => requestAnimationFrame(r));
      const { Vector3 } = await import('three');
      const screen = (k) => { const [x, z] = at(k), v = new Vector3(x, ground[k] * w.view.exaggeration.value, z).project(w.view.camera), r = w.renderer.domElement.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; };
      res.clickOn = screen(mid);
      // Off the streams: a cell more than 4 cells from any channel, near the middle.
      let dryCell = -1;
      for (let j = Math.floor(N * 0.4); j < N * 0.6 && dryCell < 0; j++) for (let i = Math.floor(N * 0.3); i < N * 0.7 && dryCell < 0; i++) {
        let near = false; for (let dj = -5; dj <= 5 && !near; dj++) for (let di = -5; di <= 5; di++) if (area[(j + dj) * N + i + di] >= L.LEAF_CHANNEL_M2) { near = true; break; }
        if (!near) dryCell = j * N + i;
      }
      res.clickOff = screen(dryCell);
      return res;
    } finally { w.pause(); }
  });
  if (p.error) throw new Error(p.error);
  for (const key of ['doyles', 'moormans']) {
    const r = p[key];
    if (r.missing.length) throw new Error(`${key}: names in NHD not on the map: ${r.missing.join(', ')}`);
    if (r.offChannel) throw new Error(`${key}: ${r.offChannel} of ${r.named} named cells are off the model's channels`);
    out[key] = `${r.onMap} of ${r.names} names on ${r.named} cells at ${r.size}, all on channels; from beyond the map (none expected) ${r.fromBeyond.join(', ') || 'none'}`;
  }
  if (!p.steady) throw new Error("no card on Doyles River's main stem");
  if (p.steady.lines[0] !== 'Doyles River') throw new Error(`the main stem's card is named "${p.steady.lines[0]}"`);
  {
    const s = p.spun, UNKNOWN = 'the water is only starting to move';
    if (!s.before || !s.after) throw new Error(`no card on Doyles River's main stem at the spun-up start (before ${!!s.before}, after ${!!s.after})`);
    if (s.since0 !== 0) throw new Error(`the spun-up start's water reads ${s.since0} s since its depth was set, not 0: nothing tested before the first step`);
    if (s.before.includes('dry now')) throw new Error(`before the first water step the card calls the stem dry: ${s.before.join(' / ')}`);
    if (s.before.filter((l) => l.startsWith(UNKNOWN)).length !== 1 || !s.before[2].startsWith(UNKNOWN)) throw new Error(`before the first water step the card's flow row does not say, once, that the water is only starting to move: ${s.before.join(' / ')}`);
    if (!s.after.some((l) => l.startsWith('carrying'))) throw new Error(`after a minute of water the card does not say what the stem carries: ${s.after.join(' / ')} (${s.afterQ} m3/s)`);
    out.spunStart = `before the first step: ${s.before.join(' / ')}; after 60 s: ${s.after.join(' / ')}`;
  }
  out.steady = `${p.steady.lines.join(' / ')} (flow ${p.steady.discharge} m3/s against R a ${p.steady.normal}, ratio ${p.steady.ratio}; Q2 ${p.steady.q2} m3/s at ${p.steady.areaKm2} km2)`;

  // 4. The click, as a mouse.
  const shown = () => page.evaluate(() => ({ hidden: document.getElementById('stream-card').hidden, text: document.getElementById('stream-card-lines').innerText.split(String.fromCharCode(10)).join(' / ') }));
  await page.mouse.click(...p.clickOn);
  await page.waitForFunction(() => !document.getElementById('stream-card').hidden, null, { timeout: 15000 }).catch(() => {});
  const a = await shown();
  if (a.hidden || !/drains/.test(a.text)) throw new Error(`a click with the look tool on Doyles River showed no card (${a.text || 'hidden'})`);
  await page.click('#stream-card-close');
  await page.mouse.click(...p.clickOff);
  await page.waitForTimeout(3000);
  const b = await shown();
  if (!b.hidden) throw new Error(`a click off the streams showed a card (${b.text})`);
  out.click = `${a.text}; off the streams, none`;
  // 4b. The words against normal follow the ratio (CARD_LOW_BANDS in main.js).
  const words = await page.evaluate(() => {
    const w = window.watershed, q2 = 100, normal = 1;
    return [0.03, 0.11, 0.2, 0.3, 0.45, 1, 3, 150].map((r) => w.cardLines({ name: 'X', area: 1e6, discharge: r, normal, q2, speed: 0.1, order: 1, trip: { end: 'edge', seconds: 60 } })[2]);
  });
  const want = ['less than a twentieth of normal', 'about a tenth of normal', 'about a fifth of normal', 'about a third of normal', 'less than half of normal', 'about normal', '3 times normal', '150 times normal, a flood'];
  words.forEach((l, i) => { if (!l.endsWith(want[i])) throw new Error(`the card reads "${l}", want it to end "${want[i]}"`); });
  out.words = words.map((l) => l.replace(/^carrying [^,]*, /, '')).join(' / ');

  // 5. A phone: a long press over the same stream.
  const cdp = await openAsPhone(page);
  const ph = await page.evaluate(async () => {
    const w = window.watershed, L = await import('/model/leaf.js'), { Vector3 } = await import('three');
    await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
    w.resume();
    w.setTool('look'); w.setView('plan'); w.view.resetView();
    for (let q = 0; q < 3; q++) await new Promise((r) => requestAnimationFrame(r));
    const T = w.terrain, N = T.size, dx = T.cellSize, nm = w.names, id = nm.table.indexOf('Doyles River') + 1;
    const ground = await T.readGround(), { area } = L.drainageArea(L.filledGround(ground, N, T.openEdges), N, dx);
    let best = -1; for (let k = 0; k < N * N; k++) if (nm.grid[k] === id && (best < 0 || area[k] > area[best])) best = k;
    let mid = best; for (let k = 0; k < N * N; k++) if (nm.grid[k] === id && Math.abs(area[k] - area[best] / 2) < Math.abs(area[mid] - area[best] / 2)) mid = k;
    const v = new Vector3(((mid % N) + 0.5) * dx, ground[mid] * w.view.exaggeration.value, (Math.floor(mid / N) + 0.5) * dx).project(w.view.camera), r = w.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, size: N };
  });
  await touch(cdp, 'touchStart', [{ x: ph.x, y: ph.y }]);
  await page.waitForTimeout(900);
  await touch(cdp, 'touchEnd', []);
  await page.waitForFunction(() => !document.getElementById('stream-card').hidden, null, { timeout: 15000 }).catch(() => {});
  const c = await shown();
  if (c.hidden || !/drains/.test(c.text)) throw new Error(`a long press on Doyles River on a phone showed no card (${c.text || 'hidden'})`);
  out.phone = `${c.text} (at ${ph.size})`;
  await page.evaluate(() => window.watershed.pause());
  return out;
}
