// Pictures of the phone layout (decision 64), in Chromium's phone emulation (an iPhone-sized
// screen; the notch and home bar stood in by their insets, drawn as grey bands): the view after
// rain, the drawer open, the guide, a long press, and the page without WebGPU. Writes out/phone/.
//   node dev/harness.mjs phone --dir=dev/pictures --gpu=nvidia --logon-guard=external
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAsPhone, tap, touch, IPHONE } from '../lib/mobile.mjs';

export const name = 'phone pictures';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out', 'phone');

export async function run(page) {
  await fs.mkdir(OUT, { recursive: true });
  const cdp = await openAsPhone(page);
  await page.evaluate((s) => {
    for (const [k, h] of [['top', s.top], ['bottom', s.bottom]]) {
      const d = document.createElement('div');
      Object.assign(d.style, { position: 'fixed', left: 0, right: 0, [k]: 0, height: `${h}px`, background: 'rgba(120,120,120,0.55)', zIndex: 1000, pointerEvents: 'none' });
      document.body.append(d);
    }
  }, IPHONE.safe);
  // The protocol's own capture: Playwright's screenshot would put back its desktop viewport.
  const shot = async (n) => { const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }); await fs.writeFile(path.join(OUT, `${n}.png`), Buffer.from(data, 'base64')); };
  await tap(cdp, page, '#tb-rain');
  await page.waitForTimeout(6000);
  await shot('1-view-raining');
  await tap(cdp, page, '#tb-menu'); await page.waitForTimeout(500);
  await shot('2-drawer');
  await tap(cdp, page, '#drawer-close'); await page.waitForTimeout(500);
  const box = await page.locator('#view').boundingBox();
  await touch(cdp, 'touchStart', [{ x: box.x + box.width / 2, y: box.y + box.height * 0.62 }]);
  await page.waitForTimeout(900); await touch(cdp, 'touchEnd', []);
  await page.waitForTimeout(600);
  await shot('3-long-press');
  await tap(cdp, page, '#tb-guide'); await page.waitForTimeout(400);
  await tap(cdp, page, '#guide-card button[data-g="next"]'); await page.waitForTimeout(400);
  await shot('4-guide');
  await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }); });
  await page.goto(page.url().replace(/\?.*$/, ''));
  await page.waitForFunction(() => window.watershedNoGpu, null, { timeout: 30000 });
  await page.waitForTimeout(500);
  await shot('5-no-webgpu');
  return { pictures: 'out/phone/1-view-raining, 2-drawer, 3-long-press, 4-guide, 5-no-webgpu (.png)' };
}
