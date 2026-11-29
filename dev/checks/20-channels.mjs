// A tilted plane under rain cuts channels (the classic erosion law at its part 3 setting; under
// the default excess-shear law sheet flow on a 2 % plane stays below the critical shear stress). The plane gets a small random
// roughness from a seed (a perfectly smooth plane would wear down evenly);
// rain then gathers into rills that deepen into channels running downhill.
// The same seed gives the same channels, bit for bit; another seed gives
// other channels.
export const name = 'rain on a tilted plane cuts channels';

const SLOPE = 0.02;            // m/m; chosen
const ROUGHNESS_M = 0.05;      // m; chosen, +/- random bumps on the plane
const RAIN_MM_PER_H = 50;      // chosen
const MORPH = 200;             // the default; chosen
const STEPS = 40000;           // 10000 s of water: 139 mm of rain, 25 years of ground at MORPH 200 and 1,100 mm a year
const MIN_CHANNELS = 3;        // chosen
const CHANNEL_DEPTH_M = 0.3;   // m; a channel is a cut at least this deep below its banks; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail, rng, channelSteps } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water, e = w.erosion, N = t.size, dx = t.cellSize, L = t.extent;
    const once = async (seed) => {
      const r = rng(seed), bed = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) bed[j * N + i] = 100 + P.SLOPE * (L - (j + 0.5) * dx) + (r() - 0.5) * 2 * P.ROUGHNESS_M;
      t.setHeights(bed);
      W.quiet(water);
      e.reset(); e.setMorphFactor(P.MORPH); W.classicErosion(e); e.setEnabled(true);
      water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
      await W.run(water, P.STEPS, 500);
      const z = await t.readChange();
      last = { ground: await t.readGround(), z, years: e.years };
      return z;
    };
    let last = null;
    // Channels across a row: cuts at least CHANNEL_DEPTH_M below the higher of the banks 10 cells either side.
    const channels = (z, j) => {
      let n = 0, deepest = 0;
      for (let i = 10; i < N - 10; i++) {
        const k = j * N + i, c = z[k];
        let isMin = true;
        for (let o = -4; o <= 4 && isMin; o++) if (o && z[k + o] < c) isMin = false;
        if (!isMin) continue;
        const bank = Math.min(Math.max(...Array.from({ length: 10 }, (_, q) => z[k - 1 - q])), Math.max(...Array.from({ length: 10 }, (_, q) => z[k + 1 + q])));
        if (bank - c >= P.CHANNEL_DEPTH_M) { n++; deepest = Math.max(deepest, bank - c); }
      }
      return { n, deepest };
    };
    const t0 = performance.now();
    const a = await once(5);
    const ms = performance.now() - t0;
    const steps = channelSteps(last.ground, a, N, P.CHANNEL_DEPTH_M), years = last.years;
    const b = await once(5), c = await once(6);
    let nan = 0, cut = 0, fill = 0, minZ = 0;
    for (const v of a) { if (!Number.isFinite(v)) nan++; if (v < -0.01) cut++; if (v > 0.01) fill++; minZ = Math.min(minZ, v); }
    if (nan) fail(`${nan} cells have no number for their change`);
    const rows = [N - 60, N - 200, N / 2].map((j) => ({ j, ...channels(a, j) }));
    for (const r of rows.slice(0, 2)) if (r.n < P.MIN_CHANNELS) fail(`row ${r.j}: only ${r.n} channels at least ${P.CHANNEL_DEPTH_M} m deep`);
    let same = 0, other = 0;
    for (let k = 0; k < a.length; k++) { if (a[k] !== b[k]) same++; if (a[k] !== c[k]) other++; }
    if (same) fail(`same seed: ${same} cells differ`);
    if (other < 1000) fail(`seeds 5 and 6 cut nearly the same channels (${other} cells differ)`);
    // Channels run downhill: most channel positions in one row have a channel within 2 cells, 5 rows down.
    const where = (z, j) => { const s = []; for (let i = 10; i < N - 10; i++) { const k = j * N + i; let m = true; for (let o = -4; o <= 4 && m; o++) if (o && z[k + o] < z[k]) m = false; if (m && z[k] < -P.CHANNEL_DEPTH_M / 2) s.push(i); } return s; };
    const up = where(a, N - 205), down = where(a, N - 200);
    const continued = up.filter((i) => down.some((q) => Math.abs(q - i) <= 2)).length / Math.max(up.length, 1);
    if (up.length < P.MIN_CHANNELS || continued < 0.6) fail(`channels do not run downhill: ${up.length} found, ${(continued * 100).toFixed(0)} % continue 5 rows on`);
    // A picture of the cut and fill (map view).
    w.setView('plan'); w.view.setOverlay('cutfill'); w.view.setCursorVisible(false);
    const px = await w.view.renderToPixels(1024, 1024);
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 1024;
    cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), 1024, 1024), 0, 0);
    const png = cv.toDataURL('image/png');
    w.view.setOverlay('water'); w.setView('orbit');
    W.restore(w);
    await t.generate(w.constants.DEFAULT_SEED);
    return {
      groundYears: +years.toFixed(1), gpuWall_s: +(ms / 1000).toFixed(1),
      channels: rows.map((r) => `row ${r.j}: ${r.n} (deepest ${r.deepest.toFixed(2)} m)`).join('; '),
      channelSpacing_m: rows.map((r) => r.n ? Math.round((N - 20) * dx / r.n) : null).join(', '),
      channelCells: steps.cells, axisAlignedSteps: `${(100 * steps.axisShare).toFixed(1)} %`,
      cutCells: `${(100 * cut / a.length).toFixed(1)} %`, fillCells: `${(100 * fill / a.length).toFixed(1)} %`, deepestCut_m: +minZ.toFixed(2),
      sameSeedDifferences: same, otherSeedDifferences: other, channelsContinuing: `${(continued * 100).toFixed(0)} %`, png,
    };
  }, { SLOPE, ROUGHNESS_M, RAIN_MM_PER_H, MORPH, STEPS, MIN_CHANNELS, CHANNEL_DEPTH_M }).then(async (r) => {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');
    await fs.mkdir(out, { recursive: true });
    await fs.writeFile(path.join(out, 'channels-cutfill-map.png'), Buffer.from(r.png.split(',')[1], 'base64'));
    delete r.png;
    r.picture = 'out/channels-cutfill-map.png';
    return r;
  });
}
