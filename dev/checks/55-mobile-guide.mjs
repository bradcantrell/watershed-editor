// The guide on a phone (decision 64, open item 25), in Chromium's phone emulation: a step about
// controls in the drawer opens the drawer and scrolls them into view below the card (the first
// control's centre can be seen, not covered by the card or cut off by the drawer); a step about
// something outside the drawer shuts it; closing the guide shuts it. Where a step's topmost control has a
// label of its own (a slider's name and value stand above it), the label can be seen too (2026-12-27).
import { openAsPhone, tap } from '../lib/mobile.mjs';

export const name = 'phone guide: steps open the drawer';

export async function run(page) {
  const cdp = await openAsPhone(page);
  await tap(cdp, page, '#tb-guide'); await page.waitForTimeout(400);
  const seen = { inDrawer: 0, outside: 0, labels: 0 }, problems = [];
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
        const label = await page.evaluate(async (title) => {
          const { GUIDE_STEPS } = await import('/interface/guide-text.js');
          const step = GUIDE_STEPS.find((q) => q.title === title), t = typeof step.target === 'function' ? step.target() : step.target;
          const top = [t].flat().map((q) => (typeof q === 'string' ? document.querySelector(q) : q)).filter(Boolean).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
          const l = top?.id ? document.querySelector(`label[for="${top.id}"]`) : null;
          if (!l) return null;
          const b = l.getBoundingClientRect(), at = document.elementFromPoint(b.left + 4, b.top + b.height / 2);
          return { text: l.textContent.trim(), seen: !!at && l.contains(at) };
        }, r.title);
        if (label) { seen.labels++; if (!label.seen) problems.push(`"${r.title}": the label "${label.text}" is out of view`); }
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
  if (!seen.labels) throw new Error('no step pointed at a control with a label: the labels are not tested');
  if (problems.length) throw new Error(problems.join('; '));
  await tap(cdp, page, '#guide-card button[data-g="next"]');   // done
  await page.waitForTimeout(400);
  const end = await page.evaluate(() => ({ open: document.getElementById('sidebar').classList.contains('open'), cls: document.documentElement.classList.contains('guide-drawer'), card: !document.getElementById('guide-card').hidden }));
  if (end.card) throw new Error('"done" did not close the guide');
  if (end.open || end.cls) throw new Error('the drawer stayed open after the guide closed');
  return { walked: `${seen.inDrawer + seen.outside} steps`, steps: `${seen.inDrawer} opened the drawer and showed their control, ${seen.labels} of them with its label, ${seen.outside} pointed outside it with the drawer shut` };
}
