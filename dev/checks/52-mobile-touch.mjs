// Touch on the phone (decision 64), with touches sent through Chromium's emulation (real iOS
// WebKit is not tested): one finger turns the 3D view in look mode; two fingers spreading zoom in;
// two fingers twisting turn the view; with a tool chosen, one finger shapes the ground (and the
// view does not turn); a long press shows the value under the finger; the page never scrolls or
// zooms.
import { openAsPhone, gesture, touch } from '../lib/mobile.mjs';

export const name = 'phone touch: orbit, pinch, twist, brush, long press';

export async function run(page) {
  const cdp = await openAsPhone(page);
  const box = await page.locator('#view').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height * 0.6;
  const cam = () => page.evaluate(() => { const v = window.watershed.view, p = v.orbitCamera.position, t = v.orbitControls.target; return { az: Math.atan2(p.x - t.x, p.z - t.z), dist: p.distanceTo(t), twisted: v.twisted ?? 0 }; });
  const deg = (r) => (r * 180 / Math.PI).toFixed(1);
  const out = {};

  // One finger, look tool: the view turns.
  let a = await cam();
  await gesture(cdp, [{ x: cx - 80, y: cy }], [{ x: cx + 80, y: cy }], { page });
  let b = await cam();
  if (Math.abs(b.az - a.az) < 0.05) throw new Error(`one finger did not turn the view (${deg(b.az - a.az)} degrees)`);
  out.orbit = `${deg(b.az - a.az)} degrees for 160 px`;

  // Two fingers spreading: closer.
  a = b;
  await gesture(cdp, [{ x: cx - 40, y: cy }, { x: cx + 40, y: cy }], [{ x: cx - 140, y: cy }, { x: cx + 140, y: cy }], { page });
  b = await cam();
  if (!(b.dist < a.dist * 0.9)) throw new Error(`a pinch outward did not zoom in (distance ${a.dist.toFixed(0)} -> ${b.dist.toFixed(0)} m)`);
  out.pinch = `distance ${a.dist.toFixed(0)} -> ${b.dist.toFixed(0)} m`;

  // Two fingers twisting a quarter turn about their middle: the view turns.
  a = b;
  const r = 70;
  const ring = (t) => [{ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }, { x: cx - r * Math.cos(t), y: cy - r * Math.sin(t) }];
  await touch(cdp, 'touchStart', ring(0));
  for (let s = 1; s <= 12; s++) { await touch(cdp, 'touchMove', ring((Math.PI / 2) * s / 12)); await page.waitForTimeout(16); }
  await touch(cdp, 'touchEnd', []);
  b = await cam();
  if (Math.abs(b.twisted - a.twisted) < 0.5) throw new Error(`a twist did not turn the view (${deg(b.twisted - a.twisted)} degrees for 90)`);
  out.twist = `${deg(b.twisted - a.twisted)} degrees for a 90 degree twist`;

  // A tool: one finger shapes the ground, the view stays put.
  await page.evaluate(() => { window.watershed.setTool('raise'); window.watershed.setBrush({ radius: 300, strength: 1 }); });
  a = await cam();
  await gesture(cdp, [{ x: cx - 30, y: cy }], [{ x: cx + 30, y: cy }], { page, steps: 20 });
  b = await cam();
  const raised = await page.evaluate(async () => { const z = await window.watershed.terrain.readChange(); let m = 0; for (const v of z) m = Math.max(m, v); return m; });
  if (!(raised > 0.05)) throw new Error(`a one-finger stroke with "raise" raised nothing (${raised} m)`);
  if (Math.abs(b.az - a.az) > 0.01) throw new Error('the view turned during a brush stroke');
  out.brush = `raised up to ${raised.toFixed(2)} m, view still`;
  await page.evaluate(() => { window.watershed.undo(); window.watershed.setTool('look'); });

  // A long press: the value under the finger.
  await touch(cdp, 'touchStart', [{ x: cx, y: cy }]);
  await page.waitForTimeout(900);
  await touch(cdp, 'touchEnd', []);
  await page.waitForFunction(() => !document.getElementById('touch-value').hidden, null, { timeout: 5000 }).catch(() => {});
  const shown = await page.evaluate(() => ({ hidden: document.getElementById('touch-value').hidden, text: document.getElementById('touch-value').innerText.split(String.fromCharCode(10)).join(' / ') }));
  if (shown.hidden || !/ground \d+ m/.test(shown.text)) throw new Error(`a long press showed nothing (${shown.text || 'hidden'})`);
  out.longPress = shown.text;

  const page2 = await page.evaluate(() => ({ scrollX, scrollY, scale: visualViewport?.scale ?? 1 }));
  if (page2.scrollX || page2.scrollY || Math.abs(page2.scale - 1) > 1e-3) throw new Error(`the page moved: scroll ${page2.scrollX}, ${page2.scrollY}, zoom ${page2.scale}`);
  return out;
}
