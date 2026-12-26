// In-page helpers for the water checks: await import('/dev/lib/water-helpers.js').

// The classic erosion law at its part 3 setting (about 3,300 times faster than nature), for the
// checks of part 3's mechanisms: rills on a tilted plane, creep against rills, long-run pictures.
export function classicErosion(e) {
  const C = window.watershed.constants;
  e.setCapacityLaw({ law: 0 });
  e.setCapacityCoeff(C.CAPACITY_COEFF_S_PER_M);
}

// Put the water back to its defaults and switch everything off.
export function quiet(water) {
  const e = window.watershed?.erosion, eco = window.watershed?.ecology;
  if (e && e.water === water) { e.setEnabled(false); e.reset(); }
  if (eco && eco.water === water) eco.setFeedbacks(false);   // the bare stage 1 physics: plants do not act on the water
  const ch = window.watershed?.channel;
  if (ch && ch.water === water) { ch.clear(); ch.frozen = true; }   // and no channels inside the cells (decision 113): checks that set their own ground would keep the last ground's
  water.reset();
  water.clearSprings();
  water.setRain({ on: false, mmPerH: 0 });
  water.setRainWhere('everywhere');
  water.setInfiltration(0);
  water.setEvaporation(0);
}

// Run n water steps in batches (keeps each submit a reasonable size).
export async function run(water, n, batch = 500) {
  for (let done = 0; done < n; done += batch) {
    water.step(Math.min(batch, n - done));
    await water.renderer.backend.device.queue.onSubmittedWorkDone();
  }
}

// Totals in m^3, summed in double precision from full readbacks.
export async function totals(water) {
  const area = water.terrain.cellSize ** 2;
  const [d, lg] = await Promise.all([water.readDepthExact(), water.readLedger()]);
  let stored = 0, rainIn = 0, inf = 0, ev = 0, out = 0;
  for (let k = 0; k < d.length; k++) stored += d[k];
  for (let k = 0; k < lg.length; k += 4) { rainIn += lg[k]; inf += lg[k + 1]; ev += lg[k + 2]; out += lg[k + 3]; }
  return { stored: stored * area, rainIn: rainIn * area, infiltrated: inf * area, evaporated: ev * area, out: out * area };
}

// Restore the app's water settings after a check.
export function restore(w) {
  const C = w.constants, water = w.water;
  water.reset();
  w.ecology?.setFeedbacks(true);
  w.erosion.reset();
  w.erosion.setEnabled(true);
  w.erosion.setMorphFactor(C.MORPH_FACTOR_DEFAULT);
  w.erosion.setAnnualRainfall(C.ANNUAL_RAINFALL_DEFAULT_MM);
  w.erosion.setCreepDiffusivity(C.CREEP_DIFFUSIVITY_M2_PER_YR);
  w.erosion.setCapacityCoeff(C.CAPACITY_COEFF_S_PER_M);
  w.erosion.setCapacityLaw({ law: C.CAPACITY_LAW, tauC: C.CRITICAL_SHEAR_PA, kT: C.SHEAR_TRANSPORT_COEFF });
  w.erosion.setDetachment({ on: true, rooted: C.RILL_ERODIBILITY_ROOTED_S_PER_M, bare: C.RILL_ERODIBILITY_BARE_S_PER_M });
  w.erosion.setSpeedup(C.NATURE_SPEEDUP_DEFAULT);
  water.clearSprings();
  water.setRain({ on: false, mmPerH: C.RAIN_DEFAULT_MM_PER_H });
  water.setRainWhere('everywhere');
  water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H);
  water.setEvaporation(C.EVAPORATION_DEFAULT_MM_PER_DAY);
  water.setSpringDischarge(C.SPRING_DEFAULT_M3_PER_S);
}
