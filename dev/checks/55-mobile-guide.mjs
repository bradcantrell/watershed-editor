// The guide on a phone (decision 64, open item 25), in Chromium's phone emulation: a step about
// controls in the drawer opens the drawer and scrolls them into view below the card (the first
// control's centre can be seen, not covered by the card or cut off by the drawer); a step about
// something outside the drawer shuts it; closing the guide shuts it.
import { openAsPhone, tap } from '../lib/mobile.mjs';

export const name = 'phone guide: steps open the drawer';

export async function run(page) {
  const cdp = await openAsPhone(page);
  await tap(cdp, page, '#tb-guide'); await page.waitForTimeout(400);
  const seen = { inDrawer: 0, outside: 0 }, problems = [];
  for (let k = 0; k < 40; k++) {
    await page.waitForTimeout(700);   // the drawer's slide (0.3 s), then the spotlight's move (0.25 s)
    const r = await page.evaluate(() => {
      const side = document.getElementById('sidebar'), card = document.getElementById('guide-card');
      const title = card.querySelector('.g-title span')?.textContent ?? '';
      // The step's first target: whatever the spotlight's hole starts at.
      const spot = document.getElementById('guide-spot').getBoundingClientRect();
      if (spot.width < 1) return { title, none: true, open: side.classList.contains('open'), last: card.querySelector('button[data-g="next"]')?.textContent === 'done' };
      const x = spot.left + 6 + 4, y = spot.top + 6 + 4;   // just inside the hole's top left corner (the spotlight's pad is 6 px)
      const at = document.elementFromPoint(x, y);
      return { title, open: side.classList.contains('open'), inDrawer: !!at && side.contains(at), onCard: !!at && card.contains(at), at: at ? (at.id || at.className || at.tagName) : null, holeTop: spot.top, cardBottom: card.getBoundingClientRect().bottom, sideTop: side.getBoundingClientRect().top, last: card.querySelector('button[data-g="next"]')?.textContent === 'done' };
    });
    if (!r.none) {
      const meantDrawer = await page.evaluate((y) => { const side = document.getElementById('sidebar').getBoundingClientRect(); return side.top < innerHeight - 2 && y + 6 >= side.top - 2; }, r.holeTop);
      if (r.open) {
        seen.inDrawer++;
        if (!r.inDrawer) problems.push(`"${r.title}": the drawer is open but its control is not in view (${r.onCard ? 'under the card' : `shows ${r.at}`}, hole at ${Math.round(r.holeTop)} px, card ends ${Math.round(r.cardBottom)} px)`);
      } else {
        seen.outside++;
        if (r.inDrawer || meantDrawer) problems.push(`"${r.title}": points into the shut drawer`);
      }
    } else if (r.open) problems.push(`"${r.title}": points at nothing but the drawer is open`);
    if (r.last) break;
    await tap(cdp, page, '#guide-card button[data-g="next"]');
  }
  if (!seen.inDrawer || !seen.outside) throw new Error(`the walk saw ${seen.inDrawer} drawer steps and ${seen.outside} others`);
  if (problems.length) throw new Error(problems.join('; '));
  await tap(cdp, page, '#guide-card button[data-g="next"]');   // done
  await page.waitForTimeout(400);
  const end = await page.evaluate(() => ({ open: document.getElementById('sidebar').classList.contains('open'), cls: document.documentElement.classList.contains('guide-drawer'), card: !document.getElementById('guide-card').hidden }));
  if (end.card) throw new Error('"done" did not close the guide');
  if (end.open || end.cls) throw new Error('the drawer stayed open after the guide closed');
  return { walked: `${seen.inDrawer + seen.outside} steps`, steps: `${seen.inDrawer} opened the drawer and showed their control, ${seen.outside} pointed outside it with the drawer shut` };
}
