// A river on NHD's lines runs the way the line does (decision 137; tools/nhd_beds.py): on the
// overview at 76 and 152 m, where the averaged ground cuts the bends, opened with the scene's beds:
// 1. the ways down along the lines form no circle, and the beds along them never rise (TOL_M);
// 2. every line cell's direction in the channel field is the line's, but where the next cell's bed
//    stands above its ground, and there are none of those at the opening;
// 3. the next cell of the river raised RAISE_M above the banks turns its way down to the routing's,
//    and the ground put back turns it back;
// 4. every line cell that drains a stream's area is a channel cell at the opening, by the line's
//    area and not the routing's, which runs beside the line in places;
// 5. the overview saved to a scene file and opened again keeps its beds, ways and sizes, and its river
//    runs the same way; another landscape opened after it has none.
export const name = "a river on NHD's lines runs the way the line does, down a bed that never rises";

const CASES = [['rivanna-overview', 1024], ['rivanna-overview', 512]];
const TOL_M = 2e-3;      // m; two float32 heights of up to 1,200 m, 1e-4 each, and the depth between them; chosen
const RAISE_M = 20;      // m; over any bank here; chosen

export async function run(page) {
  const out = {};
  for (const [scene, cap] of CASES) {
    const r = await page.evaluate(async ({ scene, cap, TOL_M, RAISE_M }) => {
      const w = window.watershed, keep = w.state.gridCap, { PIPES } = await import('/model/pipes.js');
      try {
        w.state.gridCap = cap; w.pause();
        await w.newLandscape({ kind: 'scene', scene: `scenes/${scene}/scene.json`, spun: false });
        const N = w.terrain.size, n = N * N, over = w.channel.bedOver.value.array, way = (k) => over[4 * k + 1], has = (k) => over[4 * k] >= 0;
        const next = (k) => { const p = PIPES[way(k)], i = k % N + p.ox, j = Math.floor(k / N) + p.oy; return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i; };
        const read = async () => { const [g, f] = await Promise.all([w.terrain.readGround(), w.channel.readField()]); return { g, f }; };
        const { g, f } = await read(), bed = (k) => g[k] - Math.max(over[4 * k], 0);
        let cells = 0, ends = 0, rises = 0, worst = 0, held = 0, wrong = 0, offLine = 0, dryBed = 0;
        const seen = new Uint8Array(n);   // 1 on this walk, 2 done
        let circle = 0;
        for (let k = 0; k < n; k++) {
          if (!has(k)) continue;
          cells++;
          if (over[4 * k + 2] >= 1.01 * w.constants.CHANNEL_HEAD_AREA_M2 && !f.on[k]) dryBed++;
          if (way(k) < 0) { ends++; continue; }
          const m = next(k);
          if (m >= 0) {
            if (!has(m)) { offLine++; continue; }
            const d = bed(m) - bed(k); if (d > TOL_M) { rises++; worst = Math.max(worst, d); }
            if (bed(m) > g[k]) { held++; continue; }
          }
          if (f.dir[k] !== way(k)) wrong++;
        }
        for (let s = 0; s < n; s++) {
          if (!has(s) || seen[s]) continue;
          const path = []; let k = s;
          while (k >= 0 && has(k) && !seen[k]) { seen[k] = 1; path.push(k); k = way(k) < 0 ? -1 : next(k); }
          if (k >= 0 && seen[k] === 1) circle++;
          for (const c of path) seen[c] = 2;
        }
        // The largest river's cell in the middle of the map: its next cell raised, and put back.
        const qa = await w.longTerm.readDischarge(); let at = -1;
        for (let k = 0; k < n; k++) { const i = k % N, j = (k - i) / N; if (i < N / 4 || j < N / 4 || i > 3 * N / 4 || j > 3 * N / 4 || !has(k) || way(k) < 0 || !has(next(k))) continue; if (at < 0 || qa[k] > qa[at]) at = k; }
        if (at < 0) return { error: 'no line cell in the middle of the map' };
        const m = next(at), put = async (h) => { w.terrain.setHeights(h); w.longTerm.groundChanged(); w.longTerm.route(); w.channel.seed(); return (await w.channel.readField()).dir[at]; };
        const up = Float32Array.from(g); up[m] += RAISE_M + Math.max(over[4 * m], 0);
        const raised = await put(up), back = await put(g);
        return { cells, dryBed, ends, rises, worst, held, wrong, offLine, circle, raised, back, way: way(at), km2: qa[at] / Math.max(w.longTerm.u.runoff.value, 1e-9) / 1e6 };
      } finally { w.state.gridCap = keep; }
    }, { scene, cap, TOL_M, RAISE_M });
    const label = `${scene} at ${cap}`;
    if (r.error) throw new Error(`${label}: ${r.error}`);
    if (!(r.cells > 1000)) throw new Error(`${label}: only ${r.cells} cells on the lines`);
    if (r.circle || r.offLine) throw new Error(`${label}: ${r.circle} circles, ${r.offLine} ways down to a cell that is on no line`);
    if (r.dryBed) throw new Error(`${label}: ${r.dryBed} cells of the lines are no channel at the opening`);
    if (r.rises) throw new Error(`${label}: the bed rises downstream at ${r.rises} cells, by up to ${r.worst.toFixed(3)} m`);
    if (r.held || r.wrong) throw new Error(`${label}: ${r.wrong} cells do not point the line's way, ${r.held} have a next bed above their ground`);
    if (r.raised === r.way) throw new Error(`${label}: the river still points into a cell raised ${RAISE_M} m`);
    if (r.back !== r.way) throw new Error(`${label}: the ground put back, the way down is ${r.back}, not the line's ${r.way}`);
    out[label] = `${r.cells} cells, ${r.ends} where a line ends inside; all channels, the way down the line's, no circle, no rise; raised at ${r.km2.toFixed(0)} km2 it turned from ${r.way} to ${r.raised} and back`;
  }
  const s = await page.evaluate(async () => {
    const w = window.watershed, keep = w.state.gridCap;
    try {
      w.state.gridCap = 512;
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-overview/scene.json', spun: false });
      const a = Float32Array.from(w.channel.bedOver.value.array), fa = await w.channel.readField(), blob = await w.makeZip(await w.sceneFiles());
      await w.openScene(await blob.arrayBuffer());
      const b = w.channel.bedOver.value.array, fb = await w.channel.readField();
      let n = 0, diff = 0, dirs = 0; for (let k = 0; k < fa.dir.length; k++) { if (a[4 * k] >= 0) { n++; if (fa.dir[k] !== fb.dir[k] || fa.on[k] !== fb.on[k]) dirs++; } for (let c = 0; c < 3; c++) if (a[4 * k + c] !== b[4 * k + c]) diff++; }
      return { n, diff, dirs, size: fb.dir.length };
    } finally { w.state.gridCap = keep; await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED }); }
  });
  const left = await page.evaluate(() => { const a = window.watershed.channel.bedOver.value.array; let n = 0; for (let k = 0; k < a.length; k += 4) if (a[k] >= 0 || a[k + 1] >= 0 || a[k + 2] >= 0) n++; return n; });
  if (!(s.n > 1000)) throw new Error(`the saved overview had only ${s.n} line cells`);
  if (s.diff || s.dirs) throw new Error(`saved and opened again: ${s.diff} of the beds' values differ, ${s.dirs} of ${s.n} line cells run another way`);
  if (left) throw new Error(`${left} cells of the generated hills kept the overview's beds`);
  out.saved = `${s.n} line cells kept through a scene file; none left on the next landscape`;
  return out;
}
