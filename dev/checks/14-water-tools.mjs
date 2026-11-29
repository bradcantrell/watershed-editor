// The water tools through the real sidebar and mouse: painted rain falls
// only where it was painted, "Rain everywhere" covers the whole map again,
// and a spring placed with a click adds its water.
export const name = 'paint rain and place a spring with the mouse';

export async function run(page) {
  await page.evaluate(async () => {
    const w = window.watershed;
    await w.newLandscape({ kind: 'flat' });
    w.setView('plan');
    w.setBrush({ radius: 400, strength: 1 });
    w.setWaterRunning(false);
  });
  const box = await page.locator('#view').boundingBox();
  if (!box) throw new Error('canvas not found');
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;

  // Paint rain at the centre.
  await page.click('#sidebar button[data-value="painted"]');
  await page.click('#sidebar button[data-value="rain"]');
  await page.evaluate(() => window.watershed.resume());
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.waitForTimeout(400);
  await page.mouse.up();
  await page.evaluate(() => window.watershed.pause());
  const painted = await page.evaluate(async () => {
    const w = window.watershed, t = w.terrain, N = t.size, m = await w.water.readRainMap();
    let inside = 0, outside = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const r = Math.hypot(i + 0.5 - N / 2, j + 0.5 - N / 2) * t.cellSize;
      if (m[j * N + i] > 0) { if (r < 400) inside++; else outside++; }
    }
    return { centre: m[(N / 2) * N + N / 2], inside, outside, where: w.water.settings.rainWhere };
  });
  if (painted.where !== 'painted') throw new Error(`rain area is "${painted.where}" after clicking Painted`);
  if (!(painted.centre > 0.5)) throw new Error(`painted rain at the centre is only ${painted.centre}`);
  if (painted.outside) throw new Error(`${painted.outside} cells outside the brush got rain`);

  await page.click('#sidebar button[data-value="everywhere"]');
  const everywhere = await page.evaluate(async () => { const m = await window.watershed.water.readRainMap(); let n = 0; for (const v of m) if (v !== 1) n++; return n; });
  if (everywhere) throw new Error(`${everywhere} cells have no rain after "Rain everywhere"`);

  // A spring with a click; then let the water run for 100 s with no rain.
  await page.click('#sidebar button[data-value="spring"]');
  await page.mouse.click(cx, cy);
  await page.waitForFunction(() => window.watershed.water.springs.length === 1, null, { timeout: 5000 });
  const spring = await page.evaluate(async () => {
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, water = w.water, q = water.u.springQ.value;
    water.setRain({ on: false }); water.setInfiltration(0); water.setEvaporation(0);
    await W.run(water, 400);
    const s = await W.totals(water);
    const r = { springs: water.springs.length, stored: s.stored, expected: q * 400 * water.dt, markers: w.view.springGroup.children.length };
    W.restore(w);
    w.setTool('look'); w.setView('orbit'); w.setWaterRunning(true);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    return r;
  });
  if (spring.markers !== 1) throw new Error(`${spring.markers} spring markers drawn, expected 1`);
  if (Math.abs(spring.stored - spring.expected) / spring.expected > 1e-4) throw new Error(`spring added ${spring.stored} m3, expected ${spring.expected} m3`);
  return { paintedCellsWithRain: painted.inside, springWater_m3: +spring.stored.toFixed(1), springExpected_m3: spring.expected };
}
