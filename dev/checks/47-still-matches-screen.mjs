// A saved still has the colours of the screen (decision 56). The same frame of Doyles River is
// read from the screen (a screenshot of the canvas, as the browser shows it) and drawn as a still
// (the render-target path saved images, pictures and the look reviews use). They must match within
// a few levels: the mean of each colour channel, and the 95th percentile of the per-pixel
// difference (edges differ a little: the canvas is antialiased). Before decision 56 the screen
// was converted to sRGB and the stills were not, and nothing caught it.
export const name = 'a saved still has the colours of the screen';
export const viewport = { width: 1600, height: 1000 };

const MEAN_LIMIT = 3;   // levels (0-255), any channel; chosen
const P95_LIMIT = 12;   // levels, summed over the channels, 95th percentile of pixels; chosen

export async function run(page) {
  const box = await page.evaluate(async () => {
    const w = window.watershed, v = w.view;
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
    w.setView('orbit'); w.setTool('look'); v.setCursorVisible(false);
    v.render();
    await w.renderer.backend.device.queue.onSubmittedWorkDone();
    const c = w.renderer.domElement, r = c.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height, pw: c.width, ph: c.height, dpr: window.devicePixelRatio };
  });
  if (box.dpr !== 1) throw new Error(`the check needs a device pixel ratio of 1 (it is ${box.dpr})`);
  const shot = await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
  return await page.evaluate(async ({ b64, box, MEAN_LIMIT, P95_LIMIT }) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, v = w.view, C = w.constants;
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = document.createElement('canvas'); c.width = box.pw; c.height = box.ph;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, box.pw, box.ph);
    const screen = g.getImageData(0, 0, box.pw, box.ph).data;
    const still = await v.renderToPixels(box.pw, box.ph);
    const n = box.pw * box.ph, mean = [0, 0, 0, 0, 0, 0], diffs = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let d = 0;
      for (let ch = 0; ch < 3; ch++) { mean[ch] += screen[4 * k + ch]; mean[3 + ch] += still[4 * k + ch]; d += Math.abs(screen[4 * k + ch] - still[4 * k + ch]); }
      diffs[k] = d;
    }
    const ms = mean.slice(0, 3).map((x) => x / n), mt = mean.slice(3).map((x) => x / n);
    const meanDiff = Math.max(...ms.map((x, ch) => Math.abs(x - mt[ch])));
    diffs.sort();
    const p95 = diffs[Math.floor(n * 0.95)];
    let lit = 0; for (const x of ms) lit += x;
    if (lit < 30) fail(`the screen is nearly black (mean ${ms.map((x) => x.toFixed(0))}); nothing to compare`);
    if (meanDiff > MEAN_LIMIT) fail(`the still's colours differ from the screen's by ${meanDiff.toFixed(1)} levels on average (screen ${ms.map((x) => x.toFixed(0))}, still ${mt.map((x) => x.toFixed(0))})`);
    if (p95 > P95_LIMIT) fail(`95 % of pixels are within ${p95.toFixed(0)} levels of the screen; limit ${P95_LIMIT}`);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { size: `${box.pw} x ${box.ph}`, screenMean: ms.map((x) => x.toFixed(1)).join(', '), stillMean: mt.map((x) => x.toFixed(1)).join(', '), largestMeanDifference: meanDiff.toFixed(2), p95Difference: p95.toFixed(0) };
  }, { b64: shot.toString('base64'), box, MEAN_LIMIT, P95_LIMIT });
}
