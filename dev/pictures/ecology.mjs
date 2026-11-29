// Pictures for stage 2 part 1 (plants): Doyles River and the generated hills with the ground
// coloured by plant cover, started from suitability, and Doyles after a long-term run from bare
// ground. Writes out/ecology/<tag>-*.png and reports each community's share of the land.
//   node dev/harness.mjs ecology --dir=dev/pictures --gpu=nvidia --logon-guard=external
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'ecology pictures';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out', 'ecology');

export async function run(page) {
  const tag = process.env.WATERSHED_TAG ?? 'now';
  const r = await page.evaluate(async () => {
    const w = window.watershed, v = w.view, C = w.constants;
    const grab = async (mode, wpx = 1920, hpx = 1080) => {
      w.setView(mode); v.setOverlay('water'); v.setCursorVisible(false);
      const px = await v.renderToPixels(wpx, hpx);
      const c = document.createElement('canvas'); c.width = wpx; c.height = hpx;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), wpx, hpx), 0, 0);
      return c.toDataURL('image/png');
    };
    const shares = async () => {
      const { a, w: wl } = await w.ecology.readCover(), n = wl.length, s = [0, 0, 0, 0, 0];
      for (let i = 0; i < n; i++) { for (let k = 0; k < 4; k++) s[k] += a[4 * i + k]; s[4] += wl[i]; }
      const names = ['cove', 'oak', 'meadow', 'riparian', 'wetland'];
      const tot = s.reduce((p, q) => p + q, 0);
      return names.map((m, k) => `${m} ${(100 * s[k] / n).toFixed(1)}`).join(', ') + `, bare ${(100 * (1 - tot / n)).toFixed(1)} (% of the land)`;
    };
    const out = { shots: {}, shares: {} };
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
    out.shares.doylesStart = await shares();
    out.shots['doyles-3d'] = await grab('orbit');
    out.shots['doyles-map'] = await grab('plan');
    // Long-term from bare ground: 1,000 years (5 long-term steps), plants on the ground clock.
    const e = w.ecology, lt = w.longTerm;
    lt.reset();
    e.start({ bare: true });
    for (let s = 0; s < 5; s++) {
      lt.step(1); w.renderer.compute(e.k.twi); e.grow(C.LT_DT_YEARS, C.ECO_LT_STEP_YR);
      await w.renderer.backend.device.queue.onSubmittedWorkDone();
      if (s === 0) out.shares.doylesBare200yr = await shares();
    }
    out.shares.doylesBare1000yr = await shares();
    out.shots['doyles-bare-1000yr-3d'] = await grab('orbit');
    out.shots['doyles-bare-1000yr-map'] = await grab('plan');
    await w.newLandscape({ kind: 'generated', seed: 7 });
    out.shares.hillsStart = await shares();
    out.shots['hills-3d'] = await grab('orbit');
    out.shots['hills-map'] = await grab('plan');
    return out;
  });
  await fs.mkdir(OUT, { recursive: true });
  for (const [k, png] of Object.entries(r.shots)) await fs.writeFile(path.join(OUT, `${tag}-${k}.png`), Buffer.from(png.split(',')[1], 'base64'));
  return { ...r.shares, pictures: Object.keys(r.shots).map((k) => `out/ecology/${tag}-${k}.png`).join(', ') };
}
