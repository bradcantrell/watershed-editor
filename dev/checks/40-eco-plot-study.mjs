// Plants change runoff and soil loss as plot studies find. One hillslope plot (1.28 km x 1.28 km
// of 5 m cells at 9 %, the USLE unit plot's slope, draining to its lower edge), the same storm
// (30 mm/h for an hour, then an hour to drain; chosen: a common Blue Ridge summer thunderstorm)
// on the same ground under three covers: oak-pine forest, meadow, bare. Compared, with no values
// tuned to pass:
// - Runoff. Price, Jackson and Parker 2010 (J. Hydrology 383, fig. 6): forest soils' infiltration
//   capacity exceeds the intensity of all but rare storms, pasture's is exceeded by common ones;
//   Maetens et al. 2012 (Prog. Phys. Geogr. 36, Table 7, all data; annual plots in Europe and the
//   Mediterranean): runoff coefficient mean / median forest 2.9 / 1.6 %, grassland 4.0 / 0.6 %, bare
//   5.0 / 2.5 %; Dils 1953 (USDA FS SE Station Paper 24, p. 39), Coweeta watershed 3 in the Blue
//   Ridge: storm runoff 2.66 % of the rain under forest, 4.50 % after clearing and farming. Annual
//   figures, not per storm. Expected: forest under 5 %, and forest < meadow < bare.
// - Soil loss, as the USLE cover factor C, the soil lost under a cover over that from bare
//   fallow (Wischmeier and Smith 1978, Agriculture Handbook 537): undisturbed forest with full
//   canopy and litter 0.0001-0.001 (table 11); pasture with 95-100 % grass cover 0.003, 80 %
//   0.013 (table 10). For scale, Dils 1953 (Table 1, p. 25) measured 0.17 t/ha/yr under forest and
//   2.17 after clearing and farming at Coweeta, and Maetens et al. 2012 forest 0.7 / 0.1 t/ha/yr
//   (mean / median) against bare 12.8 / 5.7. Expected: forest / bare at most 0.001, meadow / bare 0.003-0.013 (with rain
//   splash, decision 70; before it, a meadow whose flows stayed under its critical shear lost nothing).
// Also: the water and sediment balances close with the plants acting.
export const name = 'plants: forest, meadow and bare plots against plot studies';

// Balance tolerance: the water ledgers are float32 per cell, and over this run's 28,800 steps each
// step adds about 5e-7 m to sums near 0.02 m; the same plot with plants off drifts by 2e-4 (chosen).
const BALANCE_TOL = 1e-3;          // sediment; chosen
const WATER_BALANCE_TOL = 1e-6;    // chosen: measured 5.5e-8 with the compensated depth (decision 79); was 1e-3 with the sediment's
const N = 256, DX = 5, SLOPE = 0.09, RAIN_MM_PER_H = 30, STORM_S = 3600, DRAIN_S = 3600;

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants;
    const h = new Float32Array(P.N * P.N);
    for (let j = 0; j < P.N; j++) for (let i = 0; i < P.N; i++) h[j * P.N + i] = 100 + P.SLOPE * (P.N - 1 - j) * P.DX;
    const covers = { forest: [0, 1, 0, 0, 0], meadow: [0, 0, 1, 0, 0], bare: [0, 0, 0, 0, 0] };
    const res = {};
    for (const [name, f] of Object.entries(covers)) {
      await w.newLandscape({ kind: 'heights', data: { heights: h, size: P.N, cellSize: P.DX, title: 'plot' } });
      w.setWalls({ north: true, west: true, east: true });   // drains through the lower (south) edge only
      const water = w.water, e = w.erosion, eco = w.ecology, t = w.terrain, area = P.DX * P.DX;
      W.quiet(water);
      eco.setFeedbacks(true);
      eco.setUniformCover(f);
      water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H);
      e.setEnabled(true);
      water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
      await W.run(water, Math.round(P.STORM_S / water.dt));
      water.setRain({ on: false, mmPerH: 0 });
      await W.run(water, Math.round(P.DRAIN_S / water.dt));
      e.creep(0, { flushAll: true });
      const tot = await W.totals(water);
      const [z, s, lg] = await Promise.all([t.readChange(), e.readSuspended(), e.readLedger()]);
      const M = e.u.morph.value;
      let bed = 0, susp = 0, gone = 0;
      for (let k = 0; k < z.length; k++) { bed += z[k]; susp += s[k]; gone += lg[k]; }
      const waterResidual = (tot.rainIn - tot.stored - tot.infiltrated - tot.evaporated - tot.out) / tot.rainIn;
      if (Math.abs(waterResidual) > P.WATER_BALANCE_TOL) fail(`${name}: water balance off by ${(waterResidual * 100).toFixed(4)} % of the rain`);
      const moved = M * (susp + gone);
      if (moved > 0 && Math.abs(bed + moved) / moved > P.BALANCE_TOL) fail(`${name}: sediment balance off by ${(Math.abs(bed + moved) / moved * 100).toFixed(3)} %`);
      res[name] = { rc: tot.out / tot.rainIn, lossM3: gone * area * M, waterResidual, sedResidual: moved > 0 ? (bed + moved) / moved : 0 };
    }
    w.setWalls({});
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const { forest: F, meadow: Me, bare: B } = res;
    if (!(B.lossM3 > 0)) fail(`the bare plot lost no soil (${B.lossM3} m3); nothing to compare`);
    if (!(F.rc < 0.05)) fail(`forest runoff coefficient ${(F.rc * 100).toFixed(1)} %; plot studies put natural vegetation under 5 % (Maetens et al. 2012) and forest infiltration above all but rare storms (Price et al. 2010)`);
    if (!(F.rc < Me.rc && Me.rc < B.rc)) fail(`runoff should rise from forest to meadow to bare: ${(F.rc * 100).toFixed(1)}, ${(Me.rc * 100).toFixed(1)}, ${(B.rc * 100).toFixed(1)} %`);
    const cF = F.lossM3 / B.lossM3, cM = Me.lossM3 / B.lossM3;
    if (!(cF <= 0.001)) fail(`forest / bare soil loss ${cF.toExponential(2)}; USLE C for undisturbed forest with full canopy and litter is 0.0001-0.001`);
    if (!(cM >= 0.003 && cM <= 0.013)) fail(`meadow / bare soil loss ${cM.toExponential(2)}; USLE C for pasture with 80-100 % grass cover is 0.003-0.013`);
    const pct = (v) => `${(v * 100).toFixed(1)} %`;
    return {
      runoffCoefficient: `forest ${pct(F.rc)}, meadow ${pct(Me.rc)}, bare ${pct(B.rc)} (annual plot means: Maetens et al. 2012 forest 2.9 %, grassland 4.0 %, bare 5.0 %; Dils 1953, Coweeta: forest 2.66 %, cleared 4.50 % of storm rain; Price et al. 2010: forest infiltration above all but rare storms, pasture's exceeded by common ones)`,
      soilLostM3: `forest ${F.lossM3.toFixed(2)}, meadow ${Me.lossM3.toFixed(2)}, bare ${B.lossM3.toFixed(1)}`,
      coverFactor: `forest / bare ${cF.toExponential(2)} (USLE 0.0001-0.001), meadow / bare ${cM.toExponential(2)} (USLE 0.003-0.013)`,
      balances: `water ${Math.max(...Object.values(res).map((r) => Math.abs(r.waterResidual))).toExponential(1)}, sediment ${Math.max(...Object.values(res).map((r) => Math.abs(r.sedResidual))).toExponential(1)} (largest residuals)`,
      note: 'rain splash detaches soil where water stands over the ground (decision 70); the forest soaks up this storm (runoff under 1 %), so what splashes there finds no water to carry it, below the USLE forest range',
    };
  }, { N, DX, SLOPE, RAIN_MM_PER_H, STORM_S, DRAIN_S, BALANCE_TOL, WATER_BALANCE_TOL });
}
