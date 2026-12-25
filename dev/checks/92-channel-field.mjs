// The channel cells and their width (open item 13; the channel inside the cell, part 1; model/channel.js;
// decision 112).
// 1. The field's arithmetic, on Doyles River at 512 with set flows: a cell's flow is the larger of
//    what its pipes send out and what arrives; it is smoothed over CHANNEL_HOLD_S (exactly, over a
//    step of known length); the channel's width is Lotspeich 2009's W_bf times (Q / Q_bf)^0.26, held
//    between the channel's smallest flow and Q_bf, and never wider than the cell; the channel's bed
//    lies the bankfull depth less CHANNEL_DEM_CUT_M below the ground, never above it (decision 113).
// 2. Hysteresis: a channel cell stays one until its smoothed flow falls below CHANNEL_OFF_SHARE of
//    CHANNEL_Q; a cell that is not one becomes one only at CHANNEL_Q.
// 3. The map overlay ('channels') draws the channel's share of each channel cell, and nothing elsewhere.
// 4. Against NHDPlus HR on Doyles River at 1024: the channel cells the spun-up state opens with, then
//    after a day of the page's water, each against NHD's line cells (snapped within SNAP_CELLS). The
//    state opens on the average flow between storms (decision 138), so what it
//    must find is what flows all year: at least PERENNIAL_AGREE of the lines NHD classes perennial
//    (FCode 46006), on opening and after the day; the intermittent (46003) are reported.
export const name = 'the channel cells: the flow, the width, the hysteresis, against NHD';

const SNAP_CELLS = 3;       // cells an NHD line's cell may be from a channel cell to count as found (as check 85's snap); chosen
const PERENNIAL_AGREE = 0.9;  // share of NHD's perennial line cells; chosen (0.966 measured 2026-12-25)
const RUN_S = 86400;        // s of water from the spun-up start before the second comparison; chosen (the smoothing's time scale)

export async function run(page) {
  const r = await page.evaluate(async ({ SNAP_CELLS, RUN_S }) => {
    const w = window.watershed, C = w.constants, keep = w.state.gridCap, out = {};
    const q = w.renderer.backend.device.queue;
    try {
      // 1-2. Set flows on Doyles at 512.
      w.state.gridCap = 512;
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: false });
      const T = w.terrain, N = T.size, dx = T.cellSize, ch = w.channel, W = w.water;
      if (!ch) throw new Error('no channel field on the page');
      W.reset();
      const qa = await w.longTerm.readDischarge(), runoff = w.longTerm.u.runoff.value;
      const bf = (k) => { const da = Math.max(qa[k] / runoff, dx * dx) / C.M2_PER_MI2; return { wbf: C.CHANNEL_BF_WIDTH[0] * 0.3048 * da ** C.CHANNEL_BF_WIDTH[1], dbf: C.CHANNEL_BF_DEPTH[0] * 0.3048 * da ** C.CHANNEL_BF_DEPTH[1], qbf: C.CHANNEL_BF_Q[0] * 0.3048 ** 3 * da ** C.CHANNEL_BF_Q[1] }; };
      const Qc = C.CHANNEL_Q_M3_PER_S, Qoff = Qc * C.CHANNEL_OFF_SHARE;
      const widthOf = (Q, b) => Math.min(dx, b.wbf * (Math.min(Math.max(Q, Qoff), Math.max(b.qbf, Qoff)) / Math.max(b.qbf, Qoff)) ** C.CHANNEL_WIDTH_EXPONENT);
      // Cells in a row in the middle of the map, apart; their pipes and the field set by hand.
      const y0 = N / 2, cells = [0, 1, 2, 3, 4, 5].map((n) => y0 * N + 40 + 20 * n);
      // cell: [out east, in from the west neighbour's east pipe, field Qs, field on]
      const set = [
        [3e-3, 1e-3, 0, 0],             // out wins
        [1e-3, 5e-3, 0, 0],             // in wins
        [0, 0, 0.8 * Qc, 1],            // smoothed down to 0.4 Qc, below the off share: off
        [0, 0, 0.8 * Qc, 0],            // not one, stays not
        [0, 0, 1.2 * Qc, 0],            // smoothed to 0.6 Qc: below Qc, stays off
        [0, 0, 1.4 * Qc, 1],            // smoothed to 0.7 Qc: above the off share, stays on
      ];
      if (W.cur !== 0) throw new Error('the flows are not in the first buffer after a reset');
      const fl = W.flux.value.array; fl.fill(0);
      const fd = ch.field.value.array; fd.fill(0);
      cells.forEach((k, n) => { const [o, i, qs, on] = set[n]; fl[8 * k + 1] = o; fl[8 * (k - 1) + 1] = i; fd[4 * k] = qs; fd[4 * k + 1] = on; });
      W.flux.value.needsUpdate = true; ch.field.value.needsUpdate = true;
      const dt = C.CHANNEL_HOLD_S * Math.LN2;   // halves the old smoothed flow
      ch.afterLayerStep(dt); await q.onSubmittedWorkDone();
      const f = await ch.readField();
      const rows = [];
      cells.forEach((k, n) => {
        const [o, i, qs] = set[n], Q = Math.max(o, i), b = bf(k);
        const want = { flow: qs * 0.5 + Q * 0.5, width: widthOf(Q, b), dbf: Math.max(b.dbf - C.CHANNEL_DEM_CUT_M, 0) };
        const got = { flow: f.flow[k], on: f.on[k], width: f.width[k], dbf: f.bedDepth[k] };
        const wantOn = [want.flow >= Qc, want.flow >= Qc, false, false, false, true][n];
        const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);
        if (rel(got.flow, want.flow) > 1e-4) throw new Error(`cell ${n}: smoothed flow ${got.flow}, want ${want.flow}`);
        if (rel(got.width, want.width) > 1e-3) throw new Error(`cell ${n}: width ${got.width} m, want ${want.width} (Q ${Q}, W_bf ${b.wbf.toFixed(2)}, Q_bf ${b.qbf.toExponential(2)})`);
        if (Math.abs(got.dbf - want.dbf) > 1e-4) throw new Error(`cell ${n}: the bed ${got.dbf} m below the ground, want ${want.dbf} (D_bf ${b.dbf.toFixed(3)} less ${C.CHANNEL_DEM_CUT_M})`);
        if (got.on !== (wantOn ? 1 : 0)) throw new Error(`cell ${n}: channel ${got.on}, want ${wantOn ? 1 : 0} (smoothed ${got.flow.toExponential(3)} against ${Qc.toExponential(3)}, off below ${Qoff.toExponential(3)})`);
        rows.push(`${got.flow.toExponential(2)} m3/s ${got.on ? 'on' : 'off'}, w ${got.width.toFixed(2)} m`);
      });
      out.arithmetic = rows.join('; ');
      // 3. Doyles at 1024 against NHD.
      w.state.gridCap = 1024;
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      if (!w.spun) throw new Error('Doyles River at 1024 did not open on its spun-up state');
      const N2 = w.terrain.size, fl2 = await (await fetch('/scenes/rivanna-doyles/nhd-flowlines.json')).json();
      const nhd = [], code = []; for (const l of fl2.lines) for (let p = 0; p < l.cells.length; p += 2) { nhd.push(l.cells[p + 1] * N2 + l.cells[p]); code.push(l.fcode); }
      const compare = (on) => {
        let found = 0; const s = SNAP_CELLS, by = { 46006: [0, 0], 46003: [0, 0] };
        for (const [q, k] of nhd.entries()) { const i = k % N2, j = Math.floor(k / N2); let hit = false; for (let dj = -s; dj <= s && !hit; dj++) for (let di = -s; di <= s && !hit; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < N2 && jj < N2 && on[jj * N2 + ii]) hit = true; } if (hit) found++; const b = by[code[q]]; if (b) { b[0]++; if (hit) b[1]++; } }
        let cells = 0; for (const v of on) cells += v;
        return { cells, nhdCells: nhd.length, found: +(found / nhd.length).toFixed(3), perennial: by[46006][1] / by[46006][0], intermittent: by[46003][1] / by[46003][0], perennialCells: by[46006][0] };
      };
      const f0 = await w.channel.readField();
      out.seeded = compare(f0.on);
      let wsum = 0, wn = 0; for (let k = 0; k < f0.on.length; k++) if (f0.on[k]) { wsum += f0.width[k] / w.terrain.cellSize; wn++; }
      out.seeded.meanWidthShare = +(wsum / Math.max(wn, 1)).toFixed(3);
      // The map overlay: the channel's share of the cell where there is a channel, nothing elsewhere.
      w.view.setOverlay('channels'); w.view.render(); await q.onSubmittedWorkDone();
      const ov = new Float32Array(await w.renderer.getArrayBufferAsync(w.ecology.overlayData.value));
      let bad = 0; for (let k = 0; k < f0.on.length; k++) { const want = f0.on[k] ? f0.width[k] / w.terrain.cellSize : 0; if (Math.abs(ov[4 * k] - want) > 1e-5) bad++; }
      out.overlay = { bad, legend: w.view.mapLegend()?.title ?? null };
      w.view.setOverlay('water');
      // A day of the page's coupling (water, buckets, the ground's water every SUB_STEP_S), erosion off.
      w.erosion.setEnabled(false); W.setRain?.({ on: false }); w.water.setRain({ on: false });
      const per = Math.round(C.SUB_STEP_S / w.water.dt), steps = Math.round(RUN_S / w.water.dt);
      for (let s = 0; s < steps; s += per) { w.water.step(per); w.ecology.afterWater(per * w.water.dt, 0); w.subsurface.afterWater(per * w.water.dt); if ((s / per) % 64 === 63) await q.onSubmittedWorkDone(); }
      await q.onSubmittedWorkDone();
      const f1 = await w.channel.readField();
      out.afterDay = compare(f1.on);
      let held = 0, kept = 0; for (let k = 0; k < f1.on.length; k++) if (f0.on[k]) { held++; if (f1.on[k]) kept++; }
      out.afterDay.keptShare = +(kept / Math.max(held, 1)).toFixed(3);
      return out;
    } finally {
      w.state.gridCap = keep;
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
    }
  }, { SNAP_CELLS, RUN_S });
  if (r.overlay.bad) throw new Error(`the channel overlay disagrees with the field at ${r.overlay.bad} cells`);
  if (r.overlay.legend !== 'stream channels') throw new Error(`the channel overlay's legend is "${r.overlay.legend}"`);
  for (const [when, f] of [['on opening', r.seeded], [`after ${RUN_S / 3600} h of water`, r.afterDay]]) {
    if (!(f.perennialCells > 1000)) throw new Error(`only ${f.perennialCells} of NHD's line cells are classed perennial: its FCodes were not read`);
    if (!(f.perennial >= PERENNIAL_AGREE)) throw new Error(`${when} the channel cells find ${(f.perennial * 100).toFixed(1)} % of NHD's perennial line cells, under ${PERENNIAL_AGREE * 100} %`);
  }
  const classes = (f) => `NHD's perennial ${(f.perennial * 100).toFixed(1)} %, intermittent ${(f.intermittent * 100).toFixed(1)} %`;
  return {
    arithmetic: r.arithmetic,
    opening: `${r.seeded.cells} channel cells against NHD's ${r.seeded.nhdCells} line cells; ${(r.seeded.found * 100).toFixed(1)} % of NHD's found within ${SNAP_CELLS} cells (${classes(r.seeded)}); mean width ${(r.seeded.meanWidthShare * 100).toFixed(1)} % of the cell`,
    afterDay: `after ${RUN_S / 3600} h of water from the spun-up start: ${r.afterDay.cells} channel cells, ${(r.afterDay.found * 100).toFixed(1)} % of NHD's found (${classes(r.afterDay)}); ${(r.afterDay.keptShare * 100).toFixed(1)} % of the seeded channel cells still channel cells`,
  };
}
