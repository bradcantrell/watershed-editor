// The shipped scenes' spun-up starts (open item 13, item 3; dev/analysis/spin-scenes.mjs).
// 1. Doyles River opens on its spun-up state for the page's grid: the water, the deficit under the
//    ground and the soil buckets as the file has them, and its key is the page's (spunKey). With the
//    groundwater zone on (decision 127) the file holds the zone's deficit and the zone opens on it.
// 2. A stale file is refused: with the scene's key changed (as if a water constant had changed since
//    it was made), the scene opens from the relaxed steady start instead, and says so in the console.
//    So is a state made with the zone when the page builds none, or without it when the page builds
//    one (a check's setGroundwater with the default turned round).
// 3. Where there is no spun-up state (Moormans at 2048, from the landscape menu as a person would),
//    the page does not rest while water is still arriving: if it rests within WATCH_WATER_S of
//    water, the water on the land must not have risen over the receding rule's span before it.
export const name = 'spun-up scenes: loaded when fresh, refused when stale, no early rest without one';

const WATCH_MS = 90000;          // ms of watching the 2048 opening; chosen
const WATCH_WATER_S = 3 * 3600;  // s of water time watched; chosen
const RISE_SHARE = 0.01;         // a rise of the water on the land over the last hour of readouts larger than this share is "still arriving"; chosen

export async function run(page) {
  const out = {};
  const base = page.url().replace(/\/index\.html.*$/, '');
  // 1. Fresh.
  const a = await page.evaluate(async () => {
    const w = window.watershed, N = 512, keep = w.state.gridCap;
    w.state.gridCap = N;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      const meta = await (await fetch('/scenes/rivanna-doyles/scene.json')).json();
      const s = w.spun, d = await w.water.readDepth(), df = await w.subsurface.readDeficit(), Z = w.subsurface.below;
      let stored = 0; for (const v of d) stored += v;
      let mean = 0; for (const v of df) mean += v;
      let zMean = null; if (Z) { const zd = await Z.readDeficit(); zMean = 0; for (const v of zd) zMean += v; zMean = zMean / zd.length * 1000; }
      const e = meta.spun?.[String(N)];
      return { spun: s, key: w.spunKey(), fileKey: e?.key, size: w.terrain.size, storedM3: stored * w.terrain.cellSize ** 2, fileStored: e?.storedM3, deficitMm: mean / df.length * 1000, zoneOn: w.constants.GROUNDWATER_ON, zone: !!Z, zMean, fileZMean: e?.zoneDeficitMeanMm, fileZMax: e?.zoneDeficitMax_m };
    } finally { w.state.gridCap = keep; }
  });
  if (!a.fileKey) throw new Error('Doyles River has no spun-up state for 512 in scene.json');
  if (a.fileKey !== a.key) throw new Error(`Doyles River's spun-up state for 512 is stale (key ${a.fileKey}, the page's ${a.key}): regenerate it with dev/analysis/spin-scenes.mjs`);
  if (!a.spun || a.spun.size !== 512) throw new Error(`Doyles River at 512 did not open on its spun-up state (${JSON.stringify(a.spun)})`);
  if (Math.abs(a.storedM3 - a.fileStored) > 0.01 * a.fileStored) throw new Error(`the water on the land at the open is ${a.storedM3.toFixed(0)} m3, the file's ${a.fileStored}`);
  if (a.zone !== a.zoneOn) throw new Error(`the groundwater zone is ${a.zone ? '' : 'not '}built with GROUNDWATER_ON ${a.zoneOn}`);
  if (a.zoneOn) {
    if (a.fileZMax === undefined || a.fileZMean === undefined) throw new Error("the zone is on but Doyles River's spun-up state for 512 holds no zone deficit: regenerate it");
    if (!(Math.abs(a.zMean - a.fileZMean) <= Math.max(0.01 * a.fileZMean, a.fileZMax * 1000 / 65535))) throw new Error(`the zone's mean deficit at the open is ${a.zMean.toFixed(3)} mm, the file's ${a.fileZMean}`);
  }
  out.fresh = `Doyles River at 512 opened on ${a.spun.file} (${a.spun.days} days, key ${a.key}): ${a.storedM3.toFixed(0)} m3 on the land, mean deficit ${a.deficitMm.toFixed(1)} mm${a.zoneOn ? `, the zone's ${a.zMean.toFixed(2)} mm (the file's ${a.fileZMean})` : ''}`;

  // 2. Stale: the scene's key changed on the way in.
  const warned = [];
  const onConsole = (m) => { if (m.type() === 'warning' && /spun-up state/.test(m.text())) warned.push(m.text()); };
  page.on('console', onConsole);
  await page.route('**/scenes/rivanna-doyles/scene.json', async (route) => {
    const res = await route.fetch(), meta = await res.json();
    for (const e of Object.values(meta.spun ?? {})) e.key = 'stale000';
    await route.fulfill({ response: res, json: meta });
  });
  let b;
  try {
    b = await page.evaluate(async () => {
      const w = window.watershed, keep = w.state.gridCap;
      w.state.gridCap = 512;
      try {
        await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
        const d = await w.water.readDepth(); let stored = 0; for (const v of d) stored += v;
        return { spun: w.spun, storedM3: stored * w.terrain.cellSize ** 2 };
      } finally { w.state.gridCap = keep; }
    });
  } finally {
    await page.unroute('**/scenes/rivanna-doyles/scene.json');
    page.off('console', onConsole);
  }
  if (b.spun) throw new Error(`a stale spun-up state was loaded (${JSON.stringify(b.spun)})`);
  if (!warned.length) throw new Error('a stale spun-up state was refused without a word in the console');
  if (b.storedM3 > 0.1 * a.storedM3) throw new Error(`refused, but ${b.storedM3.toFixed(0)} m3 is on the land at the open (the spun-up state's was ${a.storedM3.toFixed(0)})`);
  // 2b. Made with the zone and opened by a page that builds none, or the other way round.
  {
    const zw = [];
    const onZ = (m) => { if (m.type() === 'warning' && /groundwater zone/.test(m.text())) zw.push(m.text()); };
    page.on('console', onZ);
    let z;
    try {
      z = await page.evaluate(async () => {
        const w = window.watershed, keep = w.state.gridCap;
        w.state.gridCap = 512; w.setGroundwater(!w.constants.GROUNDWATER_ON);
        try {
          await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
          return { spun: w.spun, zone: !!w.subsurface.below };
        } finally {
          w.setGroundwater(w.constants.GROUNDWATER_ON); w.state.gridCap = keep;
          await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
        }
      });
    } finally { page.off('console', onZ); }
    if (z.zone === a.zoneOn) throw new Error(`setGroundwater(${!a.zoneOn}) ${z.zone ? 'still built' : 'did not build'} the zone`);
    if (z.spun) throw new Error(`a state made ${a.zoneOn ? 'with' : 'without'} the zone was loaded by a page ${a.zoneOn ? 'without' : 'with'} one (${JSON.stringify(z.spun)})`);
    if (!zw.length) throw new Error(`a state made ${a.zoneOn ? 'with' : 'without'} the zone was refused without a word in the console`);
    out.otherZone = `${a.zoneOn ? 'without' : 'with'} the zone, the state made ${a.zoneOn ? 'with' : 'without'} it was refused: "${zw[0].slice(0, 120)}..."`;
  }
  out.stale = `refused with a changed key, opened from the relaxed start (${b.storedM3.toFixed(0)} m3 on the land); the console said "${warned[0].slice(0, 120)}..."`;

  // 3. Moormans at 2048, no spun-up state: from the landscape menu, the page's own loop.
  await page.goto(`${base}/index.html?power=full&grid=2048`);
  await page.waitForFunction(() => window.watershedReady || window.watershedError || window.watershedNoGpu, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.watershedError || (window.watershedNoGpu ? 'no WebGPU' : null));
  if (err) throw new Error(`the app did not start: ${err}`);
  const cap = await page.evaluate(() => window.watershed.state.gridCap);
  if (cap < 2048) return { ...out, at2048: `not judged: this graphics card's grid cap is ${cap}` };
  await page.evaluate(() => { const w = window.watershed; w.resume(); w.setRain(false); w.sidebar.choose('start', 'moormans'); });
  await page.waitForFunction(() => { const w = window.watershed; return w.terrain.size === 2048 && w.state.filled?.landscape === w.state.landscape && w.state.landscape?.scene?.includes('moormans'); }, null, { timeout: 120000 });
  const c0 = await page.evaluate(() => ({ spun: window.watershed.spun, t: window.watershed.water.time }));
  if (c0.spun) throw new Error(`Moormans at 2048 opened on a spun-up state (${JSON.stringify(c0.spun)}); this part is for the fallback`);
  const t0 = Date.now(), seen = [];
  let rest = null;
  while (Date.now() - t0 < WATCH_MS) {
    await page.waitForTimeout(1000);
    const s = await page.evaluate(() => { const w = window.watershed, S = w.state.sim; return { t: w.water.time, stored: w.state.readout?.stored ?? null, asleep: S.asleep, by: S.restedBy, recent: (S.recent ?? []).map((r) => [r.time, r.stored]) }; });
    if (s.stored !== null) seen.push([s.t, s.stored]);
    if (s.asleep) { rest = s; break; }
    if (s.t >= WATCH_WATER_S) break;
  }
  await page.evaluate(() => window.watershed.pause());
  if (rest) {
    const hour = seen.filter(([t]) => t >= rest.t - 3600), first = hour[0], last = hour.at(-1);
    const rise = first && last && first[1] > 0 ? (last[1] - first[1]) / first[1] : 0;
    if (rise > RISE_SHARE) throw new Error(`Moormans at 2048 rested ('${rest.by}') at ${rest.t.toFixed(0)} s of water while the water on the land was still rising (${(rise * 100).toFixed(1)} % over the last hour of readouts)`);
    out.at2048 = `rested ('${rest.by}') at ${rest.t.toFixed(0)} s of water, the water on the land steady (${(rise * 100).toFixed(2)} % over the hour before)`;
  } else out.at2048 = `no rest in ${((Date.now() - t0) / 1000).toFixed(0)} s (${seen.at(-1)?.[0].toFixed(0) ?? '?'} s of water)`;
  return out;
}
