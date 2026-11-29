// Pictures for phase D (the look), before and after each change: Doyles River in 3D and map, dry
// and with water running, and the cut/fill image after a storm run. Writes out/look/<tag>-*.png;
// the tag comes from WATERSHED_TAG (default "now").
//   node dev/harness.mjs look --dir=dev/pictures --gpu=nvidia --logon-guard=external
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'look pictures';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out', 'look');

export async function run(page) {
  const tag = process.env.WATERSHED_TAG ?? 'now';
  const shots = await page.evaluate(async () => {
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, v = w.view;
    const grab = async (mode, overlay, wpx = 1920, hpx = 1080) => {
      w.setView(mode); v.setOverlay(overlay); v.setCursorVisible(false);
      v.render?.();
      const px = await v.renderToPixels(wpx, hpx);
      const c = document.createElement('canvas'); c.width = wpx; c.height = hpx;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), wpx, hpx), 0, 0);
      return c.toDataURL('image/png');
    };
    const out = {};
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
    W.quiet(w.water);
    out['doyles-3d-dry'] = await grab('orbit', 'water');
    out['doyles-map-dry'] = await grab('plan', 'water');
    w.water.setRain({ on: true, mmPerH: 30 });
    W.run && await W.run(w.water, 12000, 1000);
    out['doyles-3d-water'] = await grab('orbit', 'water');
    out['doyles-map-water'] = await grab('plan', 'water');
    // Cut and fill: Doyles River after 20,000 years of the long-term mode (measured rates).
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
    W.quiet(w.water);
    const lt = w.longTerm; lt.reset();
    for (let s = 0; s < 100; s += 10) { lt.step(10); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
    w.erosion.creep(0, { flushAll: true });
    out.cutFillScale_m = await w.updateCutFillScale();
    out['doyles-cutfill-3d'] = await grab('orbit', 'cutfill');
    out['doyles-cutfill-map'] = await grab('plan', 'cutfill');
    v.setContours(w.contourInterval());
    out['doyles-map-contours'] = await grab('plan', 'water');
    v.setContours(0);
    W.restore(w);
    w.setView('orbit');
    return out;
  });
  await fs.mkdir(OUT, { recursive: true });
  const scale = shots.cutFillScale_m; delete shots.cutFillScale_m;
  for (const [k, png] of Object.entries(shots)) await fs.writeFile(path.join(OUT, `${tag}-${k}.png`), Buffer.from(png.split(',')[1], 'base64'));
  return { cutFillFullColour_m: scale, pictures: Object.keys(shots).map((k) => `out/look/${tag}-${k}.png`).join(', ') };
}
