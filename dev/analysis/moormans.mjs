// The new defaults on the 2048 Moormans River scene, with no new tuning (part 4 B, last step).
// Storm mode: the default storm (30 mm/h, infiltration 6.8 mm/h), ground speed 2000, 3 hours of water.
// Long-term mode: 20,000 years in 500-year steps, multiple-flow-direction routing.
// Reports basin rates, the largest cut and fill, step times; saves pictures. Not a check:
//   node dev/harness.mjs moormans --dir=dev/analysis --gpu=nvidia --logon-guard=external
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'Moormans River 2048 with the new defaults';
export const viewport = { width: 1600, height: 1000 };
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function run(page) {
  const r = await page.evaluate(async () => {
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants, v = w.view;
    const shot = async (mode, overlay) => {
      w.setView(mode); v.setOverlay(overlay); v.setCursorVisible(false);
      const px = await v.renderToPixels(1920, 1080);
      const c = document.createElement('canvas'); c.width = 1920; c.height = 1080;
      c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), 1920, 1080), 0, 0);
      return c.toDataURL('image/png');
    };
    const stats = (z, years) => { let s = 0, mn = 0, mx = 0, bad = 0; for (const x of z) { if (!Number.isFinite(x)) bad++; s += x; mn = Math.min(mn, x); mx = Math.max(mx, x); } return { rate: -s / z.length / years * 1e6, cut: mn, fill: mx, bad }; };
    const out = { shots: {} };
    // Storm mode.
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-moormans/scene.json' });
    const t = w.terrain, e = w.erosion, water = w.water;
    W.quiet(water);
    e.reset(); e.setMorphFactor(C.MORPH_FACTOR_MAX); e.setEnabled(true);
    water.setRain({ on: true, mmPerH: C.RAIN_DEFAULT_MM_PER_H }); water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H);
    let t0 = performance.now();
    await W.run(water, Math.round(3 * 3600 / water.dt), 500);
    e.creep(0, { flushAll: true });
    out.storm = { ...stats(await t.readChange(), e.years), years: e.years, ms: performance.now() - t0 };
    out.shots['moormans-storm-3d'] = await shot('orbit', 'water');
    out.shots['moormans-storm-cutfill'] = await shot('plan', 'cutfill');
    // Long-term mode.
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-moormans/scene.json' });
    W.quiet(water);
    const lt = w.longTerm;
    lt.reset(); lt.setStepYears(500);
    t0 = performance.now();
    lt.step(1); await w.renderer.backend.device.queue.onSubmittedWorkDone();
    const cold = performance.now() - t0; t0 = performance.now();
    for (let s = 1; s < 40; s += 3) { lt.step(Math.min(3, 40 - s)); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
    const warm = (performance.now() - t0) / 39;
    e.creep(0, { flushAll: true });
    const zl = await t.readChange();
    out.longterm = { ...stats(zl, 20000), coldMs: cold, warmMsPerStep: warm };
    const q = await lt.readDischarge();
    const enc = (a) => { const u = new Uint8Array(a.buffer); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
    out.ltChange = enc(zl); out.ltQ = enc(q);
    out.shots['moormans-longterm-3d'] = await shot('orbit', 'water');
    out.shots['moormans-longterm-cutfill'] = await shot('plan', 'cutfill');
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return out;
  });
  const dir = path.join(ROOT, 'out', 'analysis');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'moormans-lt-change.f32'), Buffer.from(r.ltChange, 'base64'));
  await fs.writeFile(path.join(dir, 'moormans-lt-discharge.f32'), Buffer.from(r.ltQ, 'base64'));
  for (const [k, png] of Object.entries(r.shots)) await fs.writeFile(path.join(dir, `${k}.png`), Buffer.from(png.split(',')[1], 'base64'));
  const f = (x) => `${x.rate.toFixed(2)} m/Myr, cut ${x.cut.toFixed(2)} m, fill ${x.fill.toFixed(2)} m, NaN ${x.bad}`;
  return { storm: `${r.storm.years.toFixed(0)} yr: ${f(r.storm)}, gpu ${(r.storm.ms / 1000).toFixed(0)} s`, longterm: `20000 yr: ${f(r.longterm)}, cold ${(r.longterm.coldMs / 1000).toFixed(1)} s, ${r.longterm.warmMsPerStep.toFixed(0)} ms/step` };
}
