// Phone emulation for the mobile checks (decision 64), in the harness's own browser (no new
// launch, no new profile): Chromium's device metrics, touch and a coarse pointer through the
// DevTools protocol, then the app opened fresh as a phone would open it. Real WebKit on iOS is not
// tested by this; Brad's phone is the test.
export const IPHONE = { width: 390, height: 844, dpr: 3, safe: { top: 47, bottom: 34, left: 0, right: 0 } };   // an iPhone 14-sized screen and its notch / home-bar insets

export async function openAsPhone(page, { query = '', device = IPHONE } = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: device.width, height: device.height, deviceScaleFactor: device.dpr, mobile: true, screenWidth: device.width, screenHeight: device.height });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }, { name: 'any-pointer', value: 'coarse' }] });
  await page.evaluate(() => { try { localStorage.removeItem('watershed-power'); } catch { /* storage blocked */ } });
  const url = page.url().replace(/\?.*$/, '') + query;
  await page.goto(url);
  await page.waitForFunction(() => window.watershedReady || window.watershedError || window.watershedNoGpu, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.watershedError);
  if (err) throw new Error(`the app did not start as a phone: ${err}`);
  // Stand in for the phone's safe areas (Chromium reports none).
  await page.evaluate((s) => { const r = document.documentElement.style; r.setProperty('--sat', `${s.top}px`); r.setProperty('--sab', `${s.bottom}px`); r.setProperty('--sal', `${s.left}px`); r.setProperty('--sar', `${s.right}px`); }, device.safe);
  return cdp;
}

// Touches through the protocol (they arrive as touch events and touch pointer events).
export async function touch(cdp, type, points) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, k) => ({ x: p.x, y: p.y, id: p.id ?? k, radiusX: 2, radiusY: 2, force: 1 })) });
}

// One or more fingers moving from `from` to `to` (arrays of points) in `steps`.
export async function gesture(cdp, from, to, { steps = 12, holdMs = 0, page } = {}) {
  await touch(cdp, 'touchStart', from);
  if (holdMs && page) await page.waitForTimeout(holdMs);
  for (let s = 1; s <= steps; s++) {
    const f = s / steps;
    await touch(cdp, 'touchMove', from.map((p, k) => ({ id: k, x: p.x + (to[k].x - p.x) * f, y: p.y + (to[k].y - p.y) * f })));
    if (page) await page.waitForTimeout(16);
  }
  await touch(cdp, 'touchEnd', []);
}

// A tap on an element's centre (or at an offset from its top left).
export async function tap(cdp, page, selector, at = null) {
  const r = await page.locator(selector).boundingBox();
  if (!r) throw new Error(`nothing to tap: ${selector}`);
  const p = at ? { x: r.x + at.x, y: r.y + at.y } : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  await touch(cdp, 'touchStart', [p]);
  await touch(cdp, 'touchEnd', []);
}
