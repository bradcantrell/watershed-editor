// The whole path a person uses: choose Raise in the sidebar, drag on the map
// with the mouse, and the ground rises under the pointer and nowhere far away.
export const name = 'sculpting with the mouse';

export async function run(page) {
  await page.evaluate(async () => {
    const w = window.watershed;
    await w.newLandscape({ kind: 'flat' });
    w.setView('plan');
    w.setBrush({ radius: 300, strength: 0.5 });
  });
  await page.click('#sidebar button[data-value="raise"]');
  const box = await page.locator('#view').boundingBox();
  if (!box) throw new Error('canvas not found');
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;

  await page.evaluate(() => window.watershed.resume());
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();
  await page.evaluate(() => window.watershed.pause());

  const r = await page.evaluate(async () => {
    const w = window.watershed, t = w.terrain, N = t.size, base = w.constants.FLAT_SLAB_HEIGHT_M;
    const h = await t.readHeights();
    const centre = h[(N / 2) * N + N / 2], corner = h[50 * N + 50];
    let changed = 0, far = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (h[j * N + i] !== base) {
        changed++;
        if (Math.hypot(i - N / 2, j - N / 2) * t.cellSize > 300 + 2 * t.cellSize) far++;
      }
    }
    return { centre, corner, changed, far, tool: w.state.tool };
  });
  await page.click('#sidebar button[data-value="look"]');
  await page.evaluate(async () => { const w = window.watershed; w.setView('orbit'); await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED }); });

  if (r.tool !== 'raise') throw new Error(`clicking Raise chose "${r.tool}"`);
  if (!(r.centre > 101)) throw new Error(`ground under the pointer rose only to ${r.centre} m`);
  if (r.corner !== 100) throw new Error(`a far corner moved to ${r.corner} m`);
  if (r.far) throw new Error(`${r.far} cells changed outside the brush`);
  return { centreRise_m: +(r.centre - 100).toFixed(2), cellsChanged: r.changed };
}
