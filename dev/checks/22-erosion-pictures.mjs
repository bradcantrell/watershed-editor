// A long eroding run on the generated landscape (classic erosion law, part 3 setting, about
// 3,300 times faster than nature): steady rain with erosion
// at a high morphological factor. Saves the 3D view, the cut/fill map and
// the soil map to out/. Fails if the ground barely changed, or if it
// changed beyond reason (a numerical blow-up).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'pictures of a long eroding run';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');
const WATER_HOURS = 12;   // chosen
const MORPH = 1000;       // chosen
const MAX_SANE_CHANGE_M = 60;   // m; chosen, a blow-up would cut far deeper

export async function run(page) {
  const r = await page.evaluate(async (P) => {
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, v = w.view, water = w.water, e = w.erosion, C = w.constants, keep = v.mode;
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    W.quiet(water);
    e.reset(); e.setMorphFactor(P.MORPH); W.classicErosion(e); e.setEnabled(true);
    water.setRain({ on: true, mmPerH: 30 });
    water.setInfiltration(6.8);
    const t0 = performance.now();
    await W.run(water, Math.round(P.WATER_HOURS * 3600 / water.dt), 1000);
    const ms = performance.now() - t0, years = e.years;
    const z = await w.terrain.readChange();
    const { channelSteps } = await import('/dev/lib/helpers.js');
    const steps = channelSteps(await w.terrain.readGround(), z, w.terrain.size, 0.3);
    let changed = 0, cut = 0, fill = 0;
    for (const x of z) { if (Math.abs(x) > 0.01) changed++; cut = Math.min(cut, x); fill = Math.max(fill, x); }
    v.setCursorVisible(false);
    const shots = {};
    const grab = async (mode, overlay, file) => {
      w.setView(mode); v.setOverlay(overlay);
      const px = await v.renderToPixels(1920, 1080);
      const c = document.createElement('canvas'); c.width = 1920; c.height = 1080;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), 1920, 1080), 0, 0);
      shots[file] = c.toDataURL('image/png');
    };
    await grab('orbit', 'water', 'erosion-3d.png');
    await grab('orbit', 'cutfill', 'erosion-cutfill-3d.png');
    await grab('plan', 'cutfill', 'erosion-cutfill-map.png');
    await grab('plan', 'soil', 'erosion-soil-map.png');
    v.setOverlay('water'); w.setView(keep);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { shots, steps, changed: changed / z.length, cut, fill, years, ms };
  }, { WATER_HOURS, MORPH });
  if (r.changed < 0.01) throw new Error(`only ${(r.changed * 100).toFixed(2)} % of cells changed by more than 1 cm`);
  if (-r.cut > MAX_SANE_CHANGE_M || r.fill > MAX_SANE_CHANGE_M) throw new Error(`ground changed beyond reason: cut ${r.cut} m, fill ${r.fill} m`);
  await fs.mkdir(OUT, { recursive: true });
  for (const [f, png] of Object.entries(r.shots)) await fs.writeFile(path.join(OUT, f), Buffer.from(png.split(',')[1], 'base64'));
  return {
    waterHours: WATER_HOURS, morphFactor: MORPH, groundYears: +r.years.toFixed(2), gpuWall_s: +(r.ms / 1000).toFixed(1),
    cellsChangedOver1cm: `${(r.changed * 100).toFixed(1)} %`, deepestCut_m: +r.cut.toFixed(2), thickestFill_m: +r.fill.toFixed(2),
    channelCells: r.steps.cells, axisAlignedSteps: `${(100 * r.steps.axisShare).toFixed(1)} %`,
    pictures: Object.keys(r.shots).map((f) => `out/${f}`).join(', '),
  };
}
