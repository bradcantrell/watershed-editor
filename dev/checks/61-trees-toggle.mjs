// The trees toggle (decision 72, open item 27), in phone emulation: drawn trees start off on a
// phone; the toggle turns them on, measures what they cost a frame here and says so in words under
// it (no tooltips on a phone); the choice is remembered; turning it off hides them again.
import { openAsPhone, tap } from '../lib/mobile.mjs';

export const name = 'phone: trees toggle, off by default, cost shown';

export async function run(page) {
  const cdp = await openAsPhone(page);
  try {
    const before = await page.evaluate(() => ({ drawn: window.watershed.view.plantsDrawn, on: document.querySelector('[data-action="trees"]').classList.contains('tg-on') }));
    if (before.drawn !== false || before.on) throw new Error(`trees are drawn on a phone before being asked for (${JSON.stringify(before)})`);
    // Close to a forested slope, so there are trees to draw.
    await page.evaluate(async () => {
      const w = window.watershed, v = w.view, t = w.terrain, st = await w.ecology.readState(), h = await t.readHeights();
      let best = -1; for (let y = 100; y < t.size - 100; y += 5) for (let x = 100; x < t.size - 100; x += 5) { const c = y * t.size + x; if (best < 0 || st.cover[4 * c + 1] > st.cover[4 * best + 1]) best = c; }
      const tx = (best % t.size) * t.cellSize, tz = Math.floor(best / t.size) * t.cellSize, ty = h[best] * v.exaggeration.value;
      w.setView('orbit'); v.orbitControls.target.set(tx, ty, tz); v.orbitCamera.position.set(tx + 600, ty + 350, tz + 300); v.orbitControls.update();
    });
    await tap(cdp, page, '#tb-menu'); await page.waitForTimeout(400);
    await page.evaluate(() => document.querySelector('[data-action="trees"]').scrollIntoView({ block: 'center' }));
    await tap(cdp, page, '[data-action="trees"]');
    await page.waitForFunction(() => /ms more a frame|none in view/.test(document.getElementById('trees-val').textContent), null, { timeout: 15000 });
    const on = await page.evaluate(() => ({ drawn: window.watershed.view.plantsDrawn, note: document.getElementById('trees-val').textContent, saved: localStorage.getItem('watershed-trees'), shown: window.watershed.view.plants.group.visible }));
    if (on.drawn !== true || on.saved !== 'on') throw new Error(`the toggle did not turn trees on (${JSON.stringify(on)})`);
    if (!/about [\d.]+ ms more a frame/.test(on.note)) throw new Error(`no cost shown with trees in view: "${on.note}"`);
    await tap(cdp, page, '[data-action="trees"]'); await page.waitForTimeout(200);
    const off = await page.evaluate(() => ({ drawn: window.watershed.view.plantsDrawn, saved: localStorage.getItem('watershed-trees') }));
    if (off.drawn !== false || off.saved !== 'off') throw new Error(`the toggle did not turn trees off (${JSON.stringify(off)})`);
    return { note: on.note };
  } finally {
    await page.evaluate(() => { try { localStorage.removeItem('watershed-trees'); } catch { /* storage blocked */ } });
  }
}
