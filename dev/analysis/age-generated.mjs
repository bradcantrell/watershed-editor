// Trying "age the generated terrain": noise hills, then N years of long-term mode with erosion
// sped up, baked into the heights and conditioned again. Pictures before and after for several
// settings. Not a check:
//   node dev/harness.mjs age --dir=dev/analysis --gpu=nvidia --logon-guard=external
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'age the generated terrain (trial)';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TRIALS = [{ steps: 0, k: 1, dt: 100 }, { steps: 200, k: 10, dt: 100 }];

export async function run(page) {
  const out = {};
  for (const tr of TRIALS) {
    const r = await page.evaluate(async (T) => {
      const w = window.watershed, C = w.constants, v = w.view;
      await w.newLandscape({ kind: 'generated', seed: 1 });
      const t = w.terrain, lt = w.longTerm, t0 = performance.now();
      if (T.steps) {
        lt.reset(); lt.setStepYears(T.dt); lt.setErodibility({ kBr: C.LT_K_BR * T.k, kSed: C.LT_K_SED * T.k });
        for (let s = 0; s < T.steps; s += 10) { lt.step(10); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
        const { conditionDem } = await import('/model/fill.js');
        const g = await t.readGround();
        conditionDem(g, t.size, t.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
        t.setHeights(g);
        lt.reset(); lt.setErodibility({ kBr: C.LT_K_BR, kSed: C.LT_K_SED });
      }
      const ms = performance.now() - t0;
      const shots = {};
      for (const [mode, ov] of [['orbit', 'water'], ['plan', 'water']]) {
        w.setView(mode); v.setOverlay(ov); v.setCursorVisible(false);
        const px = await v.renderToPixels(1600, 900);
        const c = document.createElement('canvas'); c.width = 1600; c.height = 900;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), 1600, 900), 0, 0);
        shots[mode] = c.toDataURL('image/png');
      }
      // Flat filled area (cells raised by conditioning, a proxy for the "lakes").
      const z = await t.readChange(); let mx = 0, mn = 0; for (const v of z) { mx = Math.max(mx, v); mn = Math.min(mn, v); }
      return { ms, shots, range: `${mn.toFixed(1)}..${mx.toFixed(1)}`, carve: JSON.stringify(t.lastCarve), filled: t.lastFill?.fillCells, gen: t.lastFill?.share };
    }, tr);
    const tag = `age-${tr.steps}x${tr.k}-dt${tr.dt}`;
    await fs.mkdir(path.join(ROOT, 'out', 'analysis'), { recursive: true });
    for (const [m, png] of Object.entries(r.shots)) await fs.writeFile(path.join(ROOT, 'out', 'analysis', `${tag}-${m}.png`), Buffer.from(png.split(',')[1], 'base64'));
    out[tag] = `${(r.ms / 1000).toFixed(1)} s; carve ${r.carve}; cells filled after ${r.filled}`;
  }
  return out;
}
