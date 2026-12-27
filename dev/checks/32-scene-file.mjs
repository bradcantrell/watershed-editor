// Saving and opening a scene gives the same state (the plan's check): a scene with sculpted
// ground, erosion, water, a spring, a walled edge and changed controls is saved to a .zip, read
// back and opened; ground, change, soil, water and springs come back bit for bit, and the
// controls, walls and clocks are restored. With the plants (stage 2): cover, wetland, land use,
// soil water and the plants' record come back bit for bit too, after brushing and growth, and the
// water's sources (rain map, springs, the open-sky share of evaporation) as they were.
export const name = 'saving and opening a scene gives the same state';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail, pickDown } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants, sb = w.sidebar;
    await w.newLandscape({ kind: 'generated', seed: 4 });
    const t = w.terrain, water = w.water, e = w.erosion, L = t.extent;
    await pickDown(t, L * 0.4, L * 0.4); t.applyBrush('raise', 0.03);
    water.setRain({ on: true, mmPerH: 40 });
    await pickDown(t, L * 0.6, L * 0.5); water.addSpringAtPick(L * 0.6, L * 0.5);
    w.state.springMarkers.push({ x: L * 0.6, y: 0, z: L * 0.5 });
    w.setWalls({ north: true });
    sb.setParam('infiltration', 3.4, true); sb.choose('overlay', 'cutfill', true);
    water.step(400);
    // Plants: plant a patch, keep another as pasture, grow a little.
    const eco = w.ecology;
    t.setBrush({ radius: 300, strength: 1 });
    await pickDown(t, L * 0.3, L * 0.6); for (let k = 0; k < 5; k++) eco.applyBrush('plant', 0, 0.1);
    await pickDown(t, L * 0.7, L * 0.7); for (let k = 0; k < 5; k++) eco.applyBrush('pasture', 0, 0.1);
    eco.afterWater(400 * water.dt, 3);
    t.setBrush({ radius: C.BRUSH_DEFAULT_RADIUS_M, strength: C.BRUSH_DEFAULT_STRENGTH });
    await w.renderer.backend.device.queue.onSubmittedWorkDone();
    const read = async () => { const [h, z, s, d, sp, p] = await Promise.all([t.readHeights(), t.readChange(), t.readSoil(), water.readDepth(), water.readSpringField(), w.ecology.readState()]); const [rm, ev] = await Promise.all([water.readRainMap(), water.readEvaporationShare()]); return [h, z, s, d, sp, p.cover, p.wetland, p.landuse, p.bucket, p.env, rm, ev]; };
    const a = await read();
    const clocks = [water.time, e.years];
    const files = await w.sceneFiles();
    const blob = await w.makeZip(files);
    // Start somewhere else, then open the file.
    await w.newLandscape({ kind: 'flat' });
    sb.setParam('infiltration', 6.8, true);
    const scene = await w.openScene(await blob.arrayBuffer());
    const b = await read();
    const names = ['heights', 'change', 'soil', 'water', 'springs', 'plantCover', 'wetland', 'landuse', 'soilWater', 'plantRecord', 'rainMap', 'evaporationShare'];
    let managed = 0; for (const v of a[7]) if (v >= 1) managed++;
    // The springs are saved as their own grid and load into the water's sources buffer (decision 81), beside the rain map and the evaporation share the plants set.
    if (!a[4].some((v) => v > 0)) fail('no spring before saving; the springs round trip tests nothing');
    if (!a[11].some((v) => v < 0.5)) fail('no evaporation share under canopy before saving; that round trip tests nothing');
    if (managed < 100) fail(`only ${managed} managed cells before saving; the land use round trip tests nothing`);
    const diffs = {};
    a.forEach((arr, k) => { let d = 0; for (let i = 0; i < arr.length; i++) if (arr[i] !== b[k][i]) d++; diffs[names[k]] = d; });
    for (const [k, d] of Object.entries(diffs)) if (d) fail(`${k}: ${d} cells differ after saving and opening`);
    if (Math.abs(sb.param('infiltration') - 3.4) > 1e-9) fail('the infiltration control was not restored');
    if (!sb.flags('walls').north) fail('the north wall was not restored');
    if (sb.chosen.overlay !== 'cutfill') fail('the overlay was not restored');
    if (water.time !== clocks[0] || e.years !== clocks[1]) fail('the clocks were not restored');
    if (w.state.springMarkers.length !== 1) fail('the spring marker was not restored');
    // The ground speed (decision 146): opened at 1, on a slider that goes to MORPH_FACTOR_SLIDER_MAX. A scene saved now
    // keeps its own. One saved before the published erosion rate, with no rainM and a speed of 200, opens at 1 with
    // its ground as saved, and the rain that fell is worked out at the speed it had.
    const slider = document.getElementById('morph');
    if (+slider.max !== C.MORPH_FACTOR_SLIDER_MAX || +slider.defaultValue !== C.MORPH_FACTOR_DEFAULT) fail(`the ground speed slider goes to ${slider.max} from ${slider.defaultValue}, the constants say ${C.MORPH_FACTOR_SLIDER_MAX} from ${C.MORPH_FACTOR_DEFAULT}`);
    sb.setParam('morph', 10, true);
    const later = await w.sceneFiles(), old = await w.sceneFiles();
    sb.setParam('morph', 1, true); await w.openScene(await (await w.makeZip(later)).arrayBuffer());
    if (sb.param('morph') !== 10 || w.erosion.morphFactor !== 10) fail(`a scene saved at ground speed 10 opened at ${w.erosion.morphFactor}`);
    const j = old.find((f) => f.name === 'scene.json'), sc = JSON.parse(j.data); delete sc.clocks.rainM; sc.controls.morph = 200; sc.controls.speedup = 100; sc.clocks.groundYears = 20; j.data = JSON.stringify(sc);
    await w.openScene(await (await w.makeZip(old)).arrayBuffer());
    if (sb.param('morph') !== 1 || w.erosion.morphFactor !== 1 || w.erosion.speedup !== 1) fail(`an older scene opened at ground speed ${w.erosion.morphFactor}, speed-up ${w.erosion.speedup}`);
    const z = await w.terrain.readChange(); if (z.some((v, k) => v !== a[1][k])) fail('an older scene\'s ground changed on opening');
    const rain = 20 * w.erosion.annualRainfallMm * 1e-3 / 200; if (Math.abs(w.erosion.rainM / rain - 1) > 1e-9) fail(`an older scene's rain is ${w.erosion.rainM} m, expected ${rain}`);
    if (document.getElementById('notice').hidden || !/ground speed/.test(document.getElementById('notice').textContent)) fail('nothing says that an older scene opened at another ground speed');
    sb.setParam('morph', C.MORPH_FACTOR_DEFAULT, true);
    W.restore(w); w.setWalls({}); sb.choose('overlay', 'water', true);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { zipBytes: blob.size, files: files.map((f) => f.name).join(', '), cellsDiffering: diffs, format: scene.format };
  });
}
