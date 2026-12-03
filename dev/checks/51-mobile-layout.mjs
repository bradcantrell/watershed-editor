// The phone layout (decision 64), in Chromium's phone emulation (an iPhone-sized screen with
// touch and a coarse pointer; real iOS WebKit is not tested). The compact layout is on, the top
// bar sits below the notch, the numbers start rolled up, the key list is hidden, the drawer opens
// and closes by tap, and no control that can be seen (with the drawer shut, open at its top, and
// scrolled to its end) lies under the notch or the home bar.
import { openAsPhone, tap, IPHONE } from '../lib/mobile.mjs';

export const name = 'phone layout: top bar, drawer and safe areas';

export async function run(page) {
  const cdp = await openAsPhone(page);
  const s = IPHONE.safe;
  const visibleControls = () => page.evaluate((s) => {
    const bad = [], seen = [];
    for (const el of document.querySelectorAll('button, select, input')) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue;
      const at = document.elementFromPoint(cx, cy);
      if (!at || !(at === el || el.contains(at) || (at.tagName === 'LABEL' && at.htmlFor === el.id))) continue;   // covered or clipped (its centre shows something else)
      seen.push(el.id || el.dataset.value || el.dataset.action || el.tagName);
      // In the drawer, only the part inside its scroll area shows: its bottom border is the home
      // bar's inset and hides what is scrolled under it (style.css), so a control half scrolled out
      // of view is clipped there, not drawn under the home bar.
      const side = el.closest('#sidebar');
      let bottom = r.bottom;
      if (side) { const sr = side.getBoundingClientRect(); bottom = Math.min(bottom, sr.bottom - parseFloat(getComputedStyle(side).borderBottomWidth)); }
      if (r.top < s.top || bottom > innerHeight - s.bottom || r.left < s.left || r.right > innerWidth - s.right) bad.push(`${el.id || el.dataset.value || el.dataset.action || el.tagName} at ${Math.round(r.top)}-${Math.round(r.bottom)}`);
    }
    return { bad, seen: seen.length };
  }, s);
  const state = () => page.evaluate(() => {
    const side = document.getElementById('sidebar').getBoundingClientRect(), bar = document.getElementById('topbar').getBoundingClientRect();
    return { compact: document.documentElement.classList.contains('compact'), open: document.getElementById('sidebar').classList.contains('open'), sideTop: side.top, sideBottom: side.bottom, barTop: bar.top, barBottom: bar.bottom, h: innerHeight, w: innerWidth,
      rolled: document.getElementById('stats-box').classList.contains('rolled'), help: getComputedStyle(document.getElementById('help')).display, canvas: document.getElementById('view').getBoundingClientRect().width };
  });

  const a = await state();
  if (!a.compact) throw new Error('the phone did not get the compact layout');
  if (a.barTop < s.top) throw new Error(`the top bar starts at ${a.barTop} px, under the ${s.top} px notch`);
  if (!a.rolled) throw new Error('the numbers are not rolled up on a phone');
  if (a.help !== 'none') throw new Error('the key list shows on a phone');
  if (Math.abs(a.canvas - a.w) > 1) throw new Error(`the view is ${a.canvas} px wide on a ${a.w} px screen`);
  if (a.sideTop < a.h - 2) throw new Error(`the drawer shows before it is opened (top ${a.sideTop} of ${a.h})`);
  const shut = await visibleControls();
  if (shut.bad.length) throw new Error(`drawer shut: under a safe area: ${shut.bad.join(', ')}`);

  await tap(cdp, page, '#tb-menu');
  await page.waitForTimeout(400);   // the slide
  const b = await state();
  if (!b.open || b.sideBottom > b.h + 1 || b.sideTop < b.barBottom - 1) throw new Error(`the drawer did not open into view (${JSON.stringify(b)})`);
  const top = await visibleControls();
  if (top.bad.length) throw new Error(`drawer open: under a safe area: ${top.bad.join(', ')}`);
  await page.evaluate(() => { const el = document.getElementById('sidebar'); el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(50);
  const end = await visibleControls();
  if (end.bad.length) throw new Error(`drawer scrolled to its end: under a safe area: ${end.bad.join(', ')}`);

  await tap(cdp, page, '#drawer-close');
  await page.waitForTimeout(400);
  const c = await state();
  if (c.open || c.sideTop < c.h - 2) throw new Error('the drawer did not close');
  // A tap on the dimmed view closes it too.
  await tap(cdp, page, '#tb-menu'); await page.waitForTimeout(400);
  await tap(cdp, page, '#drawer-scrim', { x: 100, y: 120 }); await page.waitForTimeout(400);
  if ((await state()).open) throw new Error('a tap beside the drawer did not close it');
  return { screen: `${a.w} x ${a.h}, notch ${s.top} px, home bar ${s.bottom} px`, topBar: `${a.barTop}-${a.barBottom} px`, controlsSeen: `${shut.seen} shut, ${top.seen} open, ${end.seen} scrolled`, drawer: `opens to ${Math.round(b.sideTop)}-${Math.round(b.sideBottom)} px` };
}
