// 3D pictures of the Rivanna headwater candidates (scenes made by tools/rivanna_candidates.py,
// listed in out/candidates.json), for Brad to choose from. Not a check: run with
//   node dev/harness.mjs --dir=dev/pictures --gpu=nvidia --logon-guard=external
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'pictures of the Rivanna headwater candidates';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'out', 'candidates');

export async function run(page) {
  const list = JSON.parse(await fs.readFile(path.join(ROOT, 'out', 'candidates.json'), 'utf8'));
  if (!list.length) throw new Error('out/candidates.json lists no candidates');
  await fs.mkdir(OUT, { recursive: true });
  const made = [];
  for (const c of list) {
    const png = await page.evaluate(async (scene) => {
      const w = window.watershed, v = w.view;
      await w.newLandscape({ kind: 'scene', scene });
      w.setView('orbit'); v.setOverlay('water'); v.setCursorVisible(false);
      const px = await v.renderToPixels(1920, 1080);
      const cv = document.createElement('canvas'); cv.width = 1920; cv.height = 1080;
      cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), 1920, 1080), 0, 0);
      return cv.toDataURL('image/png');
    }, `/scenes/${c.name}/scene.json`);
    const file = path.join(OUT, `${c.name}-3d.png`);
    await fs.writeFile(file, Buffer.from(png.split(',')[1], 'base64'));
    made.push(path.relative(ROOT, file).replaceAll('\\', '/'));
  }
  await page.evaluate(async () => { const w = window.watershed; await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED }); });
  return { pictures: made.join(', ') };
}
