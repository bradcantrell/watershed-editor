// Three hours of heavy rain on the generated landscape, drawn in 3D and as a
// map (water as it looks, and coloured by depth). Saves the pictures to out/.
// Fails if the water did not gather: too few cells deeper than 5 cm, or
// nearly all of them (a flood rather than streams).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'pictures of rain running off';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');
const HOURS = 3;

export async function run(page) {
  const r = await page.evaluate(async (HOURS) => {
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, v = w.view, water = w.water, keep = v.mode;
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    W.quiet(water);
    water.setRain({ on: true, mmPerH: 30 });
    water.setInfiltration(6.8);
    await W.run(water, Math.round(HOURS * 3600 / water.dt), 1000);
    const d = await water.readDepth();
    let deep = 0; for (const x of d) if (x > 0.05) deep++;
    const readout = await water.readout();
    v.setCursorVisible(false);
    const W_ = 1920, H = 1080, shots = {};
    const grab = async (mode, overlay, file, crop) => {
      w.setView(mode); v.setOverlay(overlay);
      const px = await v.renderToPixels(W_, H);
      const c = document.createElement('canvas'); c.width = W_; c.height = H;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, W_ * H * 4), W_, H), 0, 0);
      shots[file] = c.toDataURL('image/png');
      if (crop) {
        // A 3x close-up of the steep channel south of the centre (where stripes showed in part 2).
        const z = document.createElement('canvas'); z.width = crop.w * 3; z.height = crop.h * 3;
        const g = z.getContext('2d'); g.imageSmoothingEnabled = false;
        g.drawImage(c, crop.x, crop.y, crop.w, crop.h, 0, 0, z.width, z.height);
        shots[crop.file] = z.toDataURL('image/png');
      }
    };
    await grab('orbit', 'water', 'rain-3d.png');
    await grab('plan', 'water', 'rain-map.png');
    await grab('plan', 'depth', 'rain-depth-map.png', { x: 860, y: 820, w: 240, h: 240, file: 'rain-depth-crop.png' });
    await grab('plan', 'speed', 'rain-speed-map.png');
    v.setOverlay('water'); w.setView(keep);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    return { shots, deepFraction: deep / d.length, discharge: readout.discharge.total, stored: readout.stored };
  }, HOURS);

  if (r.deepFraction < 0.002) throw new Error(`only ${(r.deepFraction * 100).toFixed(2)} % of cells hold more than 5 cm; the water did not gather`);
  if (r.deepFraction > 0.5) throw new Error(`${(r.deepFraction * 100).toFixed(1)} % of cells hold more than 5 cm; that is a flood, not runoff`);
  await fs.mkdir(OUT, { recursive: true });
  const files = [];
  for (const [file, png] of Object.entries(r.shots)) {
    await fs.writeFile(path.join(OUT, file), Buffer.from(png.split(',')[1], 'base64'));
    files.push(`out/${file}`);
  }
  return { waterHours: HOURS, cellsDeeperThan5cm: `${(r.deepFraction * 100).toFixed(2)} %`, outflow_m3_per_s: +r.discharge.toFixed(1), stored_m3: Math.round(r.stored), pictures: files.join(', ') };
}
