// The beavers in the interface (stage 3 part 4, decision 92), on the gentle test valley:
// 1. the sidebar's beaver controls are there and set the model (beavers on and off, storms
//    breaking dams);
// 2. "release beavers" on a stream settles a family, draws its lodge and says so; on a ridge, on a
//    stretch already taken, with the beavers off, and in the long-term mode it says why not;
// 3. with the beavers off their clock stops (the page's frames run, rain falls, no beaver year
//    passes), and on it runs;
// 4. the "ponds and meadows" overlay draws the ponds' ages, and the readout counts the families,
//    dams, ponds and meadows;
// 5. on the map the overlay's legend is drawn, and the "beaver sites" overlay draws the streams
//    wider than one cell at full-map zoom.
export const name = 'beavers: the interface';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js'), Bh = await import('/dev/lib/beaver-helpers.js');
    const w = window.watershed, C = w.constants, sb = w.sidebar, q = w.renderer.backend.device.queue, N = Bh.SIZE, DX = Bh.DX;
    await Bh.load(w);
    const b = w.beaver, v = w.view, notes = w.beaverNotices;
    // 1. Controls.
    for (const sel of ['[data-group="beavers"] [data-value="on"]', '[data-group="beavers"] [data-value="off"]', '[data-value="beaver"]', '[data-group="damFloods"] [data-value="storms"]', '[data-value="beavers"]', '[data-value="ponds"]']) if (!document.querySelector(sel)) fail(`no ${sel} in the sidebar`);
    sb.choose('damFloods', 'storms'); if (!b.floodsBreach) fail('"storms break dams" did not set the model');
    sb.choose('damFloods', 'yearly'); if (b.floodsBreach) fail('"yearly floods" did not clear it');
    // 2. Release.
    const said = {};
    said.ridge = await w.releaseAt((150 + 0.5) * DX, (Bh.MID - Bh.RIDGE + 0.5) * DX);
    said.stream = await w.releaseAt((150 + 0.5) * DX, (Bh.MID + 0.5) * DX);
    said.again = await w.releaseAt((152 + 0.5) * DX, (Bh.MID + 0.5) * DX);
    sb.choose('beavers', 'off'); said.off = await w.releaseAt((60 + 0.5) * DX, (Bh.MID + 0.5) * DX); sb.choose('beavers', 'on');
    w.setGroundMode('longterm'); said.longterm = await w.releaseAt((60 + 0.5) * DX, (Bh.MID + 0.5) * DX); w.setGroundMode('storm');
    const want = { ridge: notes['not a stream'], stream: notes.settled, again: notes['another colony lives here'], off: notes.off, longterm: notes.longterm };
    for (const [k, t] of Object.entries(want)) if (said[k] !== t) fail(`release ${k}: said "${said[k]}", expected "${t}"`);
    const lodges = v._lodges?.length ?? 0;
    if (lodges !== 1 || b.colonies.filter((c) => c.active).length !== 1) fail(`${lodges} lodges drawn for ${b.colonies.filter((c) => c.active).length} families`);
    // 3. The clock: frames with rain, erosion on and a fast ground clock.
    W.quiet(w.water); w.erosion.setEnabled(true); w.erosion.setMorphFactor(C.MORPH_FACTOR_MAX); w.water.setRain({ on: true, mmPerH: C.RAIN_DEFAULT_MM_PER_H });
    const frames = async (n) => { for (let k = 0; k < n; k++) { w.frame(1 / 60); await q.onSubmittedWorkDone(); } for (let k = 0; k < 50 && w.state.beaverBusy; k++) await new Promise((r) => setTimeout(r, 20)); };
    sb.choose('beavers', 'off');
    const y0 = b.years; await frames(60);
    if (b.years !== y0) fail(`with the beavers off ${b.years - y0} beaver years passed`);
    sb.choose('beavers', 'on');
    // At the fastest ground speed the beavers keep the pace of BEAVER_MAX_GROUND_SPEED (decision 94).
    // The rain's years alone: the beavers' own clock (decision 126) set to 0 a minute for this, then put back.
    const keepPace = w.state.beaverPace; sb.setParam('beaverPace', 0, true);
    const g0 = w.erosion.years, by0 = b.years + b.yearAcc + (w.state.beaverYears ?? 0);
    try { await frames(240); } finally { sb.setParam('beaverPace', keepPace, true); }
    const yearsOn = b.years - y0, dg = w.erosion.years - g0, db = b.years + b.yearAcc + (w.state.beaverYears ?? 0) - by0;
    const pace = C.BEAVER_MAX_GROUND_SPEED / C.MORPH_FACTOR_MAX;
    if (!(yearsOn >= 1)) fail(`with the beavers on, no beaver year passed in 240 frames (ground clock ${dg.toFixed(2)} years)`);
    if (Math.abs(db / dg - pace) > 0.01) fail(`at ground speed ${C.MORPH_FACTOR_MAX} the beavers ran ${(db / dg).toFixed(3)} of the ground's years, expected ${pace}`);
    w.hud();
    if (!/keep the pace of ground speed/.test(document.getElementById('stats-box').textContent)) fail('the readout does not say the beavers are kept to a slower pace');
    // 4. Ponds and meadows, and the readout.
    if (!(b.stats.pondCells > 0)) fail(`no pond counted after ${yearsOn} years (${b.dams.filter((d) => d.standing).length} dams standing)`);
    v.setOverlay('ponds'); v.render(); await q.onSubmittedWorkDone();
    const [od, pa] = await Promise.all([w.renderer.getArrayBufferAsync(w.ecology.overlayData.value).then((x) => new Float32Array(x)), b.readPondAges()]);
    let pondDrawn = 0, off = 0;
    for (let k = 0; k < N * N; k++) {
      const z = od[4 * k + 2], want2 = pa[2 * k + 1] > 0 ? 1 : pa[2 * k] > 0 ? -1 : 0;
      if (Math.sign(z) !== want2) off++; if (want2 === -1) pondDrawn++;
    }
    if (off || !pondDrawn) fail(`the ponds overlay disagrees with the ages at ${off} cells (${pondDrawn} pond cells)`);
    w.hud();
    const readout = document.getElementById('stats-box')?.textContent ?? '';
    const fam = readout.match(/beavers (\d+) families, (\d+) dams, ponds ([\d.]+) ha, meadows they left ([\d.]+) ha/);
    if (!fam) fail(`the readout does not count the beavers: "${readout.replace(/\s+/g, ' ').slice(0, 300)}"`);
    const pondsHa = (b.stats.pondCells * DX * DX / 1e4).toFixed(1);
    if (+fam[1] !== b.colonies.filter((c) => c.active).length || +fam[2] !== b.dams.filter((d) => d.standing).length || fam[3] !== pondsHa) fail(`the readout says "${fam[0]}", the model has ${b.colonies.filter((c) => c.active).length} families, ${b.dams.filter((d) => d.standing).length} dams, ${pondsHa} ha of ponds`);
    const pondCellsSeen = b.stats.pondCells;
    // 5. The map: the legend, and streams drawn wide.
    w.setView('plan'); v.resetView(); v.render(); w.drawFurniture();
    const legend = v.mapLegend(), fur = document.getElementById('map-furniture');
    const g = fur.getContext('2d'), img = g.getImageData(Math.floor(fur.width / 2), Math.floor(fur.height / 2), Math.ceil(fur.width / 2), Math.ceil(fur.height / 2)).data;
    let inked = 0; for (let k = 3; k < img.length; k += 4) if (img[k] > 0) inked++;
    if (fur.hidden || !/beaver ponds/.test(legend?.title ?? '') || inked < 500) fail(`the map's legend is not drawn (hidden ${fur.hidden}, title "${legend?.title}", ${inked} px inked in the lower right)`);
    v.setOverlay('water'); w.setView('orbit');
    b.resetDams(); W.restore(w);
    // On a 1024 map, under a pixel a cell, the "beaver sites" overlay draws the streams wider.
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const b2 = w.beaver, N2 = w.terrain.size;
    w.setView('plan'); v.resetView(); v.setOverlay('beavers'); b2.refresh(); v.render(); await q.onSubmittedWorkDone();
    const [od2, siting] = await Promise.all([w.renderer.getArrayBufferAsync(w.ecology.overlayData.value).then((x) => new Float32Array(x)), b2.readSiting()]);
    let streamCells = 0, drawnCells = 0;
    for (let k = 0; k < N2 * N2; k++) { if (Math.floor(siting.site[4 * k]) > 0) streamCells++; if (Math.floor(od2[4 * k + 2]) > 0) drawnCells++; }
    const widen = drawnCells / Math.max(streamCells, 1);
    const pxPerCell = w.terrain.cellSize / v.mapMetresPerPixel(w.renderer.domElement.getBoundingClientRect().width);
    if (!(pxPerCell < 1.5)) fail(`the 1024 map shows ${pxPerCell.toFixed(2)} px a cell; the widening is not tested`);
    if (!(widen > 2)) fail(`at ${pxPerCell.toFixed(2)} px a cell the streams draw ${widen.toFixed(1)} times their cells`);
    v.setOverlay('water'); w.setView('orbit');
    return {
      said: Object.entries(said).map(([k, t]) => `${k}: ${t}`),
      clock: `beavers off: no year in 60 frames; on, at ground speed ${C.MORPH_FACTOR_MAX}: ${yearsOn} beaver years in 240 frames while the ground ran ${dg.toFixed(1)} (${(db / dg).toFixed(3)} of its pace)`,
      ponds: `${pondCellsSeen} pond cells counted, ${pondDrawn} drawn as ponds`,
      readout: fam[0],
      map: `legend "${legend.title}", ${inked} px inked; streams ${widen.toFixed(1)} times their cells at ${pxPerCell.toFixed(2)} px a cell`,
    };
  });
}
