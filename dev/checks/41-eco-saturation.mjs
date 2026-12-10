// Saturation excess: where storm runoff comes from under forest. On the test valley under oak-pine
// and cove forest (soils that take all but rare storms through their surface), a long storm fills
// the soil; the ground that stops taking water first is the floodplain and the foot of the slopes,
// where the water under the ground is nearest the surface (its storage deficit, model/subsurface.js;
// TOPMODEL, Beven and Kirkby 1979), and the saturated area
// spreads up the slopes as the storm goes on (variable source areas, Hewlett and Hibbert 1967).
// The layer alone, without the groundwater zone under it (decision 127): with the zone the layer starts
// as perched water, mp - R / C wherever the zone has room, the same on the whole test valley, so the
// slope closes at once (open item 41; on Doyles River, dev/analysis/doyles-saturation.mjs).
export const name = 'plants: soil saturates first in the valley floor and spreads';

// The storm: long enough for the root zone to fill and the water under the ground to rise to the
// surface from the foot of the slopes up (decision 81: the soil buckets hold about 60 mm before
// they pass water down). Chosen.
const RAIN_MM_PER_H = 40, BATCHES = 24;   // 24 batches of 8 min 20 s: 200 min, 133 mm

export async function run(page) {
  try {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const E = await import('/dev/lib/eco-helpers.js');
    const w = window.watershed, C = w.constants;
    w.setGroundwater(false);
    await E.load(w);
    const water = w.water, eco = w.ecology;
    W.quiet(water);
    eco.setFeedbacks(true);
    eco.reset();   // buckets at field capacity
    await eco.refreshWetness();
    w.subsurface.startSteady(eco.env);   // the water under the ground at its steady state (decision 81)
    eco.start();
    water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H);
    water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
    const BATCH = 2000;   // steps of water.dt between bucket updates (8 min 20 s)
    // Closed: taking water slower than bare soil would (forest soils, open, take about 9 times
    // more; at saturation they flicker between closed and partly open).
    const closedShare = (sf, cells) => cells.filter((i) => sf[4 * i] < 1).length / cells.length;
    const band = (j0, j1) => { const out = []; for (let j = j0; j < j1; j++) for (let i = 100; i < 412; i++) out.push(j * E.SIZE + i); return out; };
    const M = E.SIZE / 2 + 15;   // first row of the north-facing side above the floor
    const lower = band(M + 2, M + 40), middle = band(M + 100, M + 140), upper = band(M + 190, M + 230);   // foot, middle, top of the 2.4 km slope
    // Each band's share closed after every batch, and the first time it is at least half closed.
    const series = [], onset = {};
    for (let k = 0; k <= P.BATCHES; k++) {
      if (k > 0) { water.step(BATCH); eco.afterWater(BATCH * water.dt, 0); w.subsurface.afterWater(BATCH * water.dt); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
      const sf = await water.readSurface(), minutes = Math.round(k * BATCH * water.dt / 60);
      const row = { minutes, floor: closedShare(sf, E.regions.floor), foot: closedShare(sf, lower), middle: closedShare(sf, middle), upper: closedShare(sf, upper) };
      for (const b of ['foot', 'middle', 'upper']) if (onset[b] === undefined && row[b] >= 0.5) onset[b] = minutes;
      series.push(row);
    }
    const s0 = series[0], never = Infinity, on = (b) => onset[b] ?? never;
    if (!(s0.floor > 0.5)) fail(`the floodplain should start saturated (the water under the ground at the surface): ${(s0.floor * 100).toFixed(0)} % closed`);
    if (!(s0.upper < 0.05)) fail(`the upper slopes should start with room in the soil: ${(s0.upper * 100).toFixed(0)} % closed`);
    if (!(on('foot') < never)) fail(`the saturated area should spread to the foot of the slopes during the storm (${(series.at(-1).foot * 100).toFixed(0)} % closed at the end)`);
    if (!(on('foot') <= on('middle') && on('middle') <= on('upper') && on('foot') < on('upper'))) fail(`the slope should saturate from its foot up: half closed at the foot ${on('foot')} min, middle ${on('middle')} min, top ${on('upper')} min`);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const at = (b) => (onset[b] === undefined ? 'not in the storm' : `${onset[b]} min`);
    return { halfClosed: `foot ${at('foot')}, middle ${at('middle')}, top ${at('upper')} (floor ${(s0.floor * 100).toFixed(0)} % closed from the start)`, rain: `${P.RAIN_MM_PER_H} mm/h for ${series.at(-1).minutes} min` };
  }, { BATCHES, RAIN_MM_PER_H });
  } finally {
    await page.evaluate(async () => { const w = window.watershed; if (w.state.groundwater !== w.constants.GROUNDWATER_ON) { w.setGroundwater(w.constants.GROUNDWATER_ON); await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED }); } });
  }
}
