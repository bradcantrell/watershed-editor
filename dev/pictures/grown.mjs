// Pictures of the hills grown by erosion (decision 60): each shipped seed in 3D and as a map, as
// the hills button loads it (plants started as the app starts them). Writes out/grown-pictures/.
//   node dev/harness.mjs grown --dir=dev/pictures --gpu=nvidia --logon-guard=external
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'grown hills pictures';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out', 'grown-pictures');

export async function run(page) {
  const shots = await page.evaluate(async () => {
    const w = window.watershed, v = w.view, C = w.constants;
    const grab = async (mode, wpx = 1920, hpx = 1080) => {
      w.setView(mode); v.setOverlay('water'); v.setCursorVisible(false);
      const px = await v.renderToPixels(wpx, hpx);
      const c = document.createElement('canvas'); c.width = wpx; c.height = hpx;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), wpx, hpx), 0, 0);
      return c.toDataURL('image/png');
    };
    const out = {};
    for (const seed of [1, 2, 3, 4]) {
      await w.newLandscape({ kind: 'grown', seed });
      out[`seed-${seed}-3d`] = await grab('orbit');
      out[`seed-${seed}-map`] = await grab('plan');
    }
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    w.setView('orbit');
    return out;
  });
  await fs.mkdir(OUT, { recursive: true });
  for (const [k, png] of Object.entries(shots)) await fs.writeFile(path.join(OUT, `${k}.png`), Buffer.from(png.split(',')[1], 'base64'));
  return { pictures: Object.keys(shots).map((k) => `out/grown-pictures/${k}.png`).join(', ') };
}
