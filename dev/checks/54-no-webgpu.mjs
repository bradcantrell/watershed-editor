// Without WebGPU (decision 64): the page says plainly what it needs and shows a still of Doyles
// River, instead of a blank page. navigator.gpu is removed before the page loads.
export const name = 'without WebGPU: a plain message and a still';

export async function run(page) {
  await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }); });
  await page.goto(page.url().replace(/\?.*$/, ''));
  await page.waitForFunction(() => window.watershedNoGpu || window.watershedReady || window.watershedError, null, { timeout: 60000 });
  const r = await page.evaluate(async () => {
    const el = document.getElementById('nogpu'), img = el.querySelector('img');
    if (img && !img.complete) await new Promise((res) => { img.onload = img.onerror = res; });
    const shown = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; };
    return { reason: window.watershedNoGpu ?? null, ready: !!window.watershedReady, visible: shown('#nogpu'), text: el.innerText, imgW: img?.naturalWidth ?? 0, alt: img?.alt ?? '', sidebar: shown('#sidebar'), canvas: shown('#view') };
  });
  if (r.ready || r.reason === null) throw new Error('the page started without WebGPU, or said nothing');
  if (!r.visible) throw new Error('the message is not shown');
  if (!/needs WebGPU/.test(r.text) || !/Chrome or Edge/.test(r.text) || !/iOS 26/.test(r.text)) throw new Error(`the message does not say what is needed: ${r.text.slice(0, 200)}`);
  if (!(r.imgW > 0) || !r.alt) throw new Error('the still of Doyles River did not load (or has no description)');
  if (r.sidebar || r.canvas) throw new Error('the editor\'s controls still show');
  return { reason: r.reason, firstLines: r.text.split('\n').filter(Boolean).slice(0, 2).join(' / '), still: `${r.imgW} px wide` };
}
