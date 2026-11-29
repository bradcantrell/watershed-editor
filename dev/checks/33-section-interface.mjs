// The section cut and the family conventions of the interface.
// - Section: dragged across the landscape, its samples are the ground, soil, water and change at
//   points along the line; the profile canvas is drawn.
// - Numbers box: rolls up to one line and out again on a click.
// - Keys: shown under the view while paused, hidden while running and with H; R restarts and T
//   toggles rain (R is restart in every sibling); ? opens the guide, Esc closes it.
export const name = 'section cut and interface conventions';

export async function run(page) {
  const r = await page.evaluate(async () => {
    const { fail, pickDown } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const t = w.terrain, L = t.extent, N = t.size, dx = t.cellSize;
    W.quiet(w.water);
    w.setTool('section');
    await pickDown(t, L * 0.2, L * 0.5); t.lineBegin();
    await pickDown(t, L * 0.8, L * 0.5);
    w.section.sample();
    const d = await w.section.read();
    if (!d.ok) fail('the section has no line');
    const g = await t.readGround(), soil = await t.readSoil();
    let worst = 0;
    for (const k of [0, 100, 300, 511]) {
      const x = L * 0.2 + (L * 0.6) * k / (d.S - 1), j = Math.floor(L * 0.5 / dx), i = Math.min(N - 1, Math.floor(x / dx));
      worst = Math.max(worst, Math.abs(d.ground[4 * k] - g[j * N + i]), Math.abs(d.ground[4 * k + 1] - soil[j * N + i]));
    }
    if (worst > 1e-3) fail(`section samples differ from the ground by ${worst} m`);
    if (Math.abs(d.length - L * 0.6) > 1) fail(`section length ${d.length} m, expected ${L * 0.6}`);
    w.sectionView.show(true); w.sectionView.draw(d, 2);
    const c = document.getElementById('section');
    if (c.hidden || !(c.width > 100)) fail('the profile canvas was not drawn');
    w.setTool('look');
    return { sectionLength_m: Math.round(d.length), sampleError_m: worst };
  });
  // Interface conventions, driven with real clicks and keys.
  const box = page.locator('#stats-box');
  const rolledAtStart = await box.evaluate((el) => el.classList.contains('rolled'));
  await page.click('#stats-head');
  const rolledAfter = await box.evaluate((el) => el.classList.contains('rolled'));
  await page.click('#stats-head');
  if (!rolledAtStart || rolledAfter) throw new Error(`numbers box: rolled at start ${rolledAtStart}, after a click ${rolledAfter}`);
  const helpShown = () => page.evaluate(() => !document.getElementById('help').classList.contains('hidden'));
  await page.evaluate(() => { window.watershed.setWaterRunning(true); window.watershed.resume(); });
  await page.waitForTimeout(100);
  const runningShown = await helpShown();
  await page.keyboard.press(' ');
  await page.waitForTimeout(100);
  const pausedShown = await helpShown();
  await page.keyboard.press('h');
  await page.waitForTimeout(100);
  const hiddenWithH = !(await helpShown());
  await page.keyboard.press('h');
  if (runningShown || !pausedShown || !hiddenWithH) throw new Error(`keys: shown while running ${runningShown}, while paused ${pausedShown}, hidden with H ${hiddenWithH}`);
  const rain0 = await page.evaluate(() => window.watershed.water.settings.rainOn);
  await page.keyboard.press('t');
  const rain1 = await page.evaluate(() => window.watershed.water.settings.rainOn);
  await page.keyboard.press('t');
  if (rain0 === rain1) throw new Error('T did not toggle the rain');
  await page.keyboard.press('?');
  const guideOpen = await page.evaluate(() => window.watershed.guide.open && !document.getElementById('guide-card').hidden);
  const steps = await page.evaluate(() => window.watershed.guide.steps.length);
  await page.keyboard.press('Escape');
  const guideClosed = await page.evaluate(() => !window.watershed.guide.open);
  if (!guideOpen || !guideClosed) throw new Error(`guide: opened with ? ${guideOpen}, closed with Esc ${guideClosed}`);
  await page.evaluate(() => { window.watershed.pause(); });
  return { ...r, statsBoxRollsUp: true, keysShownOnlyWhilePaused: true, guideSteps: steps };
}
