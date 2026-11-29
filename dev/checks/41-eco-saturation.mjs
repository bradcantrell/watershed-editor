// Saturation excess: where storm runoff comes from under forest. On the test valley under oak-pine
// and cove forest (soils that take all but rare storms through their surface), a long storm fills
// the soil; the ground that stops taking water first is the floodplain and the foot of the slopes,
// where the wetness index is high (TOPMODEL, Beven and Kirkby 1979), and the saturated area
// spreads up the slopes as the storm goes on (variable source areas, Hewlett and Hibbert 1967).
export const name = 'plants: soil saturates first in the valley floor and spreads';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const E = await import('/dev/lib/eco-helpers.js');
    const w = window.watershed, C = w.constants;
    await E.load(w);
    const water = w.water, eco = w.ecology;
    W.quiet(water);
    eco.setFeedbacks(true);
    eco.reset();   // buckets at field capacity
    await eco.refreshWetness();
    eco.start();
    water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H);
    water.setRain({ on: true, mmPerH: 40 });
    const BATCH = 2000;   // steps of water.dt between bucket updates (8 min 20 s)
    // Closed: taking water slower than bare soil would (forest soils, open, take about 9 times
    // more; at saturation they flicker between closed and partly open).
    const closedShare = (sf, cells) => cells.filter((i) => sf[4 * i] < 1).length / cells.length;
    const band = (j0, j1) => { const out = []; for (let j = j0; j < j1; j++) for (let i = 100; i < 412; i++) out.push(j * E.SIZE + i); return out; };
    const M = E.SIZE / 2 + 15;   // first row of the north-facing side above the floor
    const lower = band(M + 2, M + 40), middle = band(M + 100, M + 140), upper = band(M + 190, M + 230);   // foot, middle, top of the 2.4 km slope
    const series = [];
    for (let k = 0; k <= 12; k++) {
      if (k > 0) { water.step(BATCH); eco.afterWater(BATCH * water.dt, 0); await w.renderer.backend.device.queue.onSubmittedWorkDone(); }
      if (k % 4 === 0) {
        const sf = await water.readSurface();
        series.push({ minutes: Math.round(k * BATCH * water.dt / 60), floor: closedShare(sf, E.regions.floor), foot: closedShare(sf, lower), middle: closedShare(sf, middle), upper: closedShare(sf, upper) });
      }
    }
    const [s0, , , s3] = series;
    if (!(s0.floor > 0.5)) fail(`the floodplain should start saturated (wetness index well above the mean): ${(s0.floor * 100).toFixed(0)} % closed`);
    if (!(s0.upper < 0.05)) fail(`the upper slopes should start with room in the soil: ${(s0.upper * 100).toFixed(0)} % closed`);
    if (!(s3.foot > s0.foot + 0.1)) fail(`the saturated area should spread to the foot of the slopes during the storm: ${(s0.foot * 100).toFixed(0)} % -> ${(s3.foot * 100).toFixed(0)} % closed`);
    if (!(s3.foot >= s3.middle && s3.middle >= s3.upper && s3.foot > s3.upper)) fail(`the slope should saturate from its foot up: foot ${(s3.foot * 100).toFixed(0)} %, middle ${(s3.middle * 100).toFixed(0)} %, top ${(s3.upper * 100).toFixed(0)} %`);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { closedToRain: series.map((s) => `${s.minutes} min: floor ${(s.floor * 100).toFixed(0)} %, slope foot ${(s.foot * 100).toFixed(0)} %, middle ${(s.middle * 100).toFixed(0)} %, top ${(s.upper * 100).toFixed(0)} %`).join('; ') };
  });
}
