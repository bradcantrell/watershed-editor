// Draws the generated landscape in 3D and as a map at 1920 x 1080 and saves
// both pictures to out/ so a person can look at them. Fails if a picture is
// blank or nearly one colour.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'pictures of the generated landscape';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');
const MIN_DISTINCT_COLOURS = 200;   // chosen; a blank or flat-shaded frame has a handful

export async function run(page) {
  const shots = await page.evaluate(async () => {
    const w = window.watershed, v = w.view, keep = v.mode;
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    v.setCursorVisible(false);
    const W = 1920, H = 1080, res = {};
    for (const mode of ['orbit', 'plan']) {
      w.setView(mode);
      const px = await v.renderToPixels(W, H);
      const colours = new Set();
      for (let k = 0; k < px.length; k += 4 * 7) colours.add((px[k] << 16) | (px[k + 1] << 8) | px[k + 2]);
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, W * H * 4), W, H), 0, 0);
      res[mode] = { png: c.toDataURL('image/png'), distinct: colours.size };
    }
    w.setView(keep);
    v.setCursorVisible(w.state.tool !== 'look');
    return res;
  });

  await fs.mkdir(OUT, { recursive: true });
  const out = {};
  for (const [mode, s] of Object.entries(shots)) {
    if (s.distinct < MIN_DISTINCT_COLOURS) throw new Error(`${mode} picture has only ${s.distinct} colours; it looks blank`);
    const file = path.join(OUT, `terrain-${mode === 'plan' ? 'map' : '3d'}.png`);
    await fs.writeFile(file, Buffer.from(s.png.split(',')[1], 'base64'));
    out[mode] = `${path.relative(path.dirname(OUT), file).split(path.sep).join('/')} (${s.distinct} colours sampled)`;
  }
  return out;
}
