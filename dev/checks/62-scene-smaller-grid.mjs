// A saved scene opened on a device with a smaller grid (decision 73, open item 26): a 1024 scene
// opened with the grid capped at 512 (as on a phone) comes in at 512 cells of twice the size, its
// totals kept (mean ground height, water volume, spring flow, plant cover), its ground not
// conditioned again, and a one-line notice says what happened.
export const name = 'saved 1024 scene opens averaged down on a smaller grid';

const TOL = 1e-4;   // relative difference allowed in the totals (float32 sums of a million cells); chosen

export async function run(page) {
  return await page.evaluate(async (TOL) => {
    const { fail, pickDown } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'generated', seed: 4 });
    const t = w.terrain, water = w.water, L = t.extent;
    water.setRain({ on: true, mmPerH: 40 });
    await pickDown(t, L * 0.6, L * 0.5); water.addSpringAtPick(L * 0.6, L * 0.5);
    w.state.springMarkers.push({ x: L * 0.6, y: 0, z: L * 0.5 });
    water.step(400); await w.renderer.backend.device.queue.onSubmittedWorkDone();
    const totals = async () => {
      const t = w.terrain, water = w.water;
      const [h, z, d, sp, p] = await Promise.all([t.readHeights(), t.readChange(), water.readDepth(), water.readSpringField(), w.ecology.readState()]);
      const a = t.cellSize ** 2; let g = 0, vol = 0, q = 0, cov = 0;
      for (let k = 0; k < h.length; k++) { g += h[k] + z[k]; vol += d[k] * a; q += sp[k]; }
      for (let k = 0; k < p.cover.length; k++) cov += p.cover[k];
      return { size: t.size, cell: t.cellSize, meanGround: g / h.length, water: vol, springs: q, cover: cov / h.length };
    };
    const a = await totals();
    const blob = await w.makeZip(await w.sceneFiles());
    const keepCap = w.state.gridCap;
    let b;
    try {
      w.state.gridCap = 512;
      await w.openScene(await blob.arrayBuffer());
      b = await totals();
    } finally { w.state.gridCap = keepCap; }
    const notice = document.getElementById('notice');
    const rel = (x, y) => Math.abs(x - y) / Math.max(Math.abs(y), 1e-9);
    if (b.size !== 512 || b.cell !== a.cell * 2) fail(`opened at ${b.size} cells of ${b.cell} m, not 512 of ${a.cell * 2}`);
    for (const k of ['meanGround', 'water', 'springs', 'cover']) if (rel(b[k], a[k]) > TOL) fail(`${k} changed: ${a[k]} -> ${b[k]}`);
    if (notice.hidden || !/averaged from the saved 1024/.test(notice.textContent)) fail(`no notice (${notice.textContent})`);
    const text = notice.textContent;
    notice.hidden = true;
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const pc = (k) => `${(100 * rel(b[k], a[k])).toExponential(1)} %`;
    return { opened: `${a.size} at ${a.cell} m -> ${b.size} at ${b.cell} m`, kept: `mean ground ${pc('meanGround')}, water ${pc('water')}, springs ${pc('springs')}, cover ${pc('cover')} off`, notice: text };
  }, TOL);
}
