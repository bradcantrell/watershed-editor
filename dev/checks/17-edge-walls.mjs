// Walls on map edges, through the sidebar: with a wall on the low (south)
// edge of a tilted plane, no water leaves there, the water ponds against the
// wall, the balance still closes, and a new landscape opens every edge again.
export const name = 'walls on the map edges';

export async function run(page) {
  await page.evaluate(async () => { await window.watershed.newLandscape({ kind: 'flat' }); });
  await page.click('#sidebar .ctrl-toggles[data-flags="walls"] button[data-value="south"]');
  const r = await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, N = t.size, dx = t.cellSize, L = t.extent;
    if (water.openU.s.value !== 0 || water.openU.n.value !== 1) fail('clicking South did not wall the south edge only');
    const bed = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) bed[j * N + i] = 100 + 0.02 * (L - (j + 0.5) * dx);
    t.setHeights(bed);
    W.quiet(water);
    water.setRain({ on: true, mmPerH: 50 });
    await W.run(water, 8000, 1000);
    const q = (await water.readout()).discharge;
    const s = await W.totals(water);
    const d = await water.readDepth();
    if (q.south !== 0) fail(`water leaves through the south wall: ${q.south} m3/s`);
    if (!(q.east > 0 && q.west > 0)) fail('no water leaves by the open side edges');
    const residual = Math.abs(s.rainIn - (s.stored + s.infiltrated + s.evaporated + s.out)) / s.rainIn;
    if (residual > 1e-6) fail(   // chosen: measured 1.5e-7 with the compensated depth (decision 79); was 1e-4
      `water balance off by ${residual}`);
    const atWall = d[(N - 1) * N + N / 2], upslope = d[(N - 200) * N + N / 2];
    if (!(atWall > 2 * upslope)) fail(`no pond against the wall: ${atWall} m at the wall, ${upslope} m upslope`);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    const reopened = [water.openU, w.water.openU].every((o) => o.n.value === 1 && o.s.value === 1 && o.e.value === 1 && o.w.value === 1);
    const button = document.querySelector('#sidebar .ctrl-toggles[data-flags="walls"] button[data-value="south"]').classList.contains('tg-on');
    return { south: q.south, east: q.east, west: q.west, residual, atWall, upslope, reopened, button };
  });
  if (!r.reopened || r.button) throw new Error('a new landscape did not open every edge again');
  return { outflow_m3_per_s: `S ${r.south}, E ${r.east.toFixed(1)}, W ${r.west.toFixed(1)}`, depthAtWall_m: +r.atWall.toFixed(3), depth2kmUpslope_m: +r.upslope.toFixed(3), residualFraction: +r.residual.toExponential(2) };
}
