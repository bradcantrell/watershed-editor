// Saving and opening a scene gives the same state (the plan's check): a scene with sculpted
// ground, erosion, water, a spring, a walled edge and changed controls is saved to a .zip, read
// back and opened; ground, change, soil, water and springs come back bit for bit, and the
// controls, walls and clocks are restored.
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
    await w.renderer.backend.device.queue.onSubmittedWorkDone();
    const read = async () => Promise.all([t.readHeights(), t.readChange(), t.readSoil(), water.readDepth(), water.readSpringField()]);
    const a = await read();
    const clocks = [water.time, e.years];
    const files = await w.sceneFiles();
    const blob = w.makeZip(files);
    // Start somewhere else, then open the file.
    await w.newLandscape({ kind: 'flat' });
    sb.setParam('infiltration', 6.8, true);
    const scene = await w.openScene(await blob.arrayBuffer());
    const b = await read();
    const names = ['heights', 'change', 'soil', 'water', 'springs'];
    const diffs = {};
    a.forEach((arr, k) => { let d = 0; for (let i = 0; i < arr.length; i++) if (arr[i] !== b[k][i]) d++; diffs[names[k]] = d; });
    for (const [k, d] of Object.entries(diffs)) if (d) fail(`${k}: ${d} cells differ after saving and opening`);
    if (Math.abs(sb.param('infiltration') - 3.4) > 1e-9) fail('the infiltration control was not restored');
    if (!sb.flags('walls').north) fail('the north wall was not restored');
    if (sb.chosen.overlay !== 'cutfill') fail('the overlay was not restored');
    if (water.time !== clocks[0] || e.years !== clocks[1]) fail('the clocks were not restored');
    if (w.state.springMarkers.length !== 1) fail('the spring marker was not restored');
    W.restore(w); w.setWalls({}); sb.choose('overlay', 'water', true);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { zipBytes: blob.size, files: files.map((f) => f.name).join(', '), cellsDiffering: diffs, format: scene.format };
  });
}
