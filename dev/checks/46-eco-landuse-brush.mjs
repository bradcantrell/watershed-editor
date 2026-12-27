// Land use and the plant brush (stage 2 part 5; decision 54). On Doyles River started from NLCD:
// pasture, hay and crops are managed (kept as meadow), developed land managed low, the rest
// natural; through 200 years of plant growth managed pasture stays meadow, while land let go wild
// grows back to forest. The brush modes (plant, clear, keep as pasture, let go wild) do what they
// say inside the brush, and nothing outside it. The section cut's vegetation band reads managed and
// natural land. The four plant overlays draw (and differ from the plain view).
export const name = 'plants: land use, the plant brush, section band and overlays';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants, v = w.view;
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
    const t = w.terrain, e = w.ecology, N = t.size, dx = t.cellSize, lc = w.state.landcover;
    // 1. Land use from NLCD.
    const lu = await e.readLanduse();
    let wrong = 0, managed = 0;
    for (let i = 0; i < lc.length; i++) {
      const f = C.ECO_MANAGED_MEADOW[lc[i]], want = f !== undefined ? 1 + f : lc[i] === C.OPEN_WATER_CLASS ? -1 : 0;   // open water keeps its mark (decision 145)
      if (Math.abs(lu[i] - want) > 1e-6) wrong++;
      if (want >= 1) managed++;
    }
    if (wrong) fail(`${wrong} cells have the wrong land use`);
    if (managed < 10000) fail(`only ${managed} managed cells on Doyles; nothing to test`);
    // 2. 200 years: managed pasture stays meadow.
    const pastureCells = []; for (let i = 0; i < lc.length; i += 7) if (lc[i] === 81) pastureCells.push(i);
    const meanOn = (cv, cells, f) => cells.reduce((s, i) => s + f(cv, i), 0) / cells.length;
    const meadowOf = (cv, i) => cv.a[4 * i + 2], forestOf = (cv, i) => cv.a[4 * i] + cv.a[4 * i + 1] + cv.a[4 * i + 3];
    e.grow(200, C.ECO_LT_STEP_YR);
    const kept = await e.readCover();
    const keptMeadow = meanOn(kept, pastureCells, meadowOf), keptForest = meanOn(kept, pastureCells, forestOf);
    if (!(keptMeadow > 0.98 && keptForest < 0.01)) fail(`managed pasture after 200 years: meadow ${keptMeadow.toFixed(3)}, forest ${keptForest.toFixed(3)}`);
    // 3. The brush, aimed straight down at two spots.
    const pickAt = (x, z) => { const o = v.orbitCamera.position.clone().set(x, 1e5, z), d = o.clone().set(0, -1, 0); t.pickRay(o, d); };
    t.setBrush({ radius: 150, strength: 1 });
    const disc = (x, z, r0, r1) => { const out = []; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const d = Math.hypot((i + 0.5) * dx - x, (j + 0.5) * dx - z); if (d >= r0 && d < r1) out.push(j * N + i); } return out; };
    const brush = (mode, q) => { for (let k = 0; k < 20; k++) e.applyBrush(mode, q, 0.1); };
    const L = t.extent, P1 = [L * 0.3, L * 0.3], P2 = [L * 0.7, L * 0.3];
    const before = await e.readCover();
    pickAt(...P1); brush('plant', 0);
    const afterPlant = await e.readCover();
    const inner1 = disc(...P1, 0, 50), outer1 = disc(...P1, 160, 400);
    const coveIn = meanOn(afterPlant, inner1, (cv, i) => cv.a[4 * i]);
    if (!(coveIn > 0.95)) fail(`planting cove hardwoods: cove ${coveIn.toFixed(3)} at the brush's centre`);
    let outside = 0; for (const i of outer1) for (let k = 0; k < 4; k++) outside = Math.max(outside, Math.abs(afterPlant.a[4 * i + k] - before.a[4 * i + k]));
    if (outside > 1e-6) fail(`planting changed cover outside the brush by ${outside}`);
    pickAt(...P2); brush('clear');
    const afterClear = await e.readCover();
    const inner2 = disc(...P2, 0, 50);
    const clearTot = meanOn(afterClear, inner2, (cv, i) => cv.a[4 * i] + cv.a[4 * i + 1] + cv.a[4 * i + 2] + cv.a[4 * i + 3] + cv.w[i]);
    if (!(clearTot < 0.05)) fail(`clearing left ${clearTot.toFixed(3)} cover at the brush's centre`);
    brush('pasture');
    const lu2 = await e.readLanduse(), afterPasture = await e.readCover();
    if (!inner2.every((i) => lu2[i] >= 1.5)) fail('keep as pasture did not mark the brushed land as managed meadow');
    if (!(meanOn(afterPasture, inner2, meadowOf) > 0.95)) fail('keep as pasture did not make the brushed land meadow');
    // Undo takes a plant stroke back exactly.
    const beforeStroke = await e.readState();
    e.saveUndo(); brush('clear');
    if (!e.undoLast()) fail('the plant brush has nothing to undo');
    const afterUndo = await e.readState();
    for (const k of ['cover', 'wetland', 'landuse']) { let d = 0; for (let i = 0; i < beforeStroke[k].length; i++) if (beforeStroke[k][i] !== afterUndo[k][i]) d++; if (d) fail(`undo left ${d} values of ${k} changed`); }
    brush('wild');
    const lu3 = await e.readLanduse();
    if (!inner2.every((i) => lu3[i] === 0)) fail('let go wild did not return the brushed land to natural');
    e.grow(200, C.ECO_LT_STEP_YR);
    const wild = await e.readCover();
    const wildForest = meanOn(wild, inner2, forestOf);
    if (!(wildForest > 0.7)) fail(`land let go wild should grow back to forest in 200 years: forest ${wildForest.toFixed(3)}`);
    // 4. Section band along a row with both managed and natural land.
    let row = -1;
    for (let j = Math.floor(N * 0.3); j < N * 0.7 && row < 0; j++) { let m = 0; for (let i = 0; i < N; i++) if (lu3[j * N + i] >= 1) m++; if (m > N * 0.15 && m < N * 0.85) row = j; }
    if (row < 0) fail('no row with both managed and natural land for the section');
    const z = (row + 0.5) * dx;
    pickAt(5, z); t.lineBegin(); pickAt(L - 5, z); w.section.sample();
    const sec = await w.section.read();
    if (!sec.veg) fail('the section has no vegetation band');
    let agree = 0;
    for (let k = 0; k < sec.S; k++) {
      const x = 5 + (L - 10) * k / (sec.S - 1), i = row * N + Math.min(N - 1, Math.floor(x / dx));
      if ((sec.veg[4 * k + 1] >= 1) === (lu3[i] >= 1)) agree++;
    }
    if (agree / sec.S < 0.98) fail(`the section's land use agrees with the map at only ${(100 * agree / sec.S).toFixed(1)} % of its samples`);
    // 5. Overlays draw.
    w.setView('plan'); v.setCursorVisible(false);
    v.setOverlay('water'); const plain = await v.renderToPixels(320, 180);
    const spread = (px) => { let lo = 255, hi = 0; for (let k = 0; k < px.length; k += 4) { const y = (px[k] + px[k + 1] + px[k + 2]) / 3; lo = Math.min(lo, y); hi = Math.max(hi, y); } return hi - lo; };
    const ov = {};
    for (const name of ['suits', 'moisture', 'heat', 'landuse', 'under']) {
      v.setOverlay(name);
      const px = await v.renderToPixels(320, 180);
      let diff = 0; for (let k = 0; k < px.length; k += 4) if (Math.abs(px[k] - plain[k]) + Math.abs(px[k + 1] - plain[k + 1]) + Math.abs(px[k + 2] - plain[k + 2]) > 30) diff++;
      ov[name] = `${(100 * diff / (px.length / 4)).toFixed(0)} % differs from the plain map, value spread ${spread(px).toFixed(0)}`;
      if (diff / (px.length / 4) < 0.2 || spread(px) < 40) fail(`overlay "${name}" hardly draws: ${ov[name]}`);
      if (!v.mapLegend()?.entries?.length) fail(`overlay "${name}" has no legend`);
    }
    v.setOverlay('water'); w.setView('orbit');
    t.setBrush({ radius: C.BRUSH_DEFAULT_RADIUS_M, strength: C.BRUSH_DEFAULT_STRENGTH });
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return {
      managedCells: `${(100 * managed / lc.length).toFixed(1)} % of Doyles (pasture, hay, crops, developed)`,
      managedPastureAfter200yr: `meadow ${keptMeadow.toFixed(3)}, forest ${keptForest.toFixed(3)}`,
      brush: `plant cove ${coveIn.toFixed(3)} at the centre, nothing changed outside; clear leaves ${clearTot.toFixed(3)}; let go wild, then forest ${wildForest.toFixed(2)} after 200 years`,
      sectionLanduseAgreement: `${(100 * agree / sec.S).toFixed(1)} % of samples`,
      overlays: Object.entries(ov).map(([k, s]) => `${k}: ${s}`).join('; '),
    };
  });
}
