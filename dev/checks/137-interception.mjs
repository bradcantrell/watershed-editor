// Rain held by the leaves and the litter, and FAO-56's soil law (decision 150; model/ecology.js, setWaterUse).
// On Doyles River with its real plants, light rain, a storm and dry days, for each choice of the two switches:
// 1. every cell's books close: what soaked in went to the leaves, the litter or the bucket; what was caught
//    dried off or is still held; no store is below nothing or over its room;
// 2. rain light enough to be caught whole reaches no bucket under full forest (a rounding there once passed for
//    a ledger's reset and gave the bucket all the water of the run again);
//    and what seeps out of the ground is never caught: no cell catches more than the rain that fell on it;
// 3. leaves, litter and soil together never evaporate more than the plants' demand;
// 4. at field capacity the soil gives all of the demand by FAO-56 and ECO_FIELD_CAPACITY of it by the first law;
// 5. switched on and off again, the run is today's bit for bit.
export const name = 'rain held by leaves and litter keeps its books, within the plants\' demand';

const SCENE = 'scenes/rivanna-doyles/scene.json';
const BATCH = 400;                       // water steps between the bucket's updates (100 s), as check 68
const PHASES = [[0.2, 1], [15, 2], [0, 12]];   // mm/h and hours: a drizzle, a storm, dry; chosen
const CELL_TOL_M = 2e-6;                 // m a cell: float32 books of up to 0.2 m added up in 540 batches; chosen before the first run
const DEMAND_TOL = 1e-4;                 // relative; as CELL_TOL_M

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants, dev = w.renderer.backend.device, out = {};
    await w.newLandscape({ kind: 'scene', scene: P.SCENE, spun: false });
    const eco = w.ecology, water = w.water, sub = w.subsurface, n = w.terrain.cellCount;
    try {
      const { a: cov, w: covW } = await eco.readCover();
      const KC = [C.ECO_KC_FOREST, C.ECO_KC_FOREST, C.ECO_KC_MEADOW, C.ECO_KC_RIPARIAN, C.ECO_KC_WETLAND];
      const share = (k) => [cov[4 * k], cov[4 * k + 1], cov[4 * k + 2], cov[4 * k + 3], covW[k]];
      const petMPerS = eco.u.pet.value;
      const one = async (use) => {
        W.quiet(water); eco.setFeedbacks(true);
        water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H); water.setEvaporation(C.EVAPORATION_DEFAULT_MM_PER_DAY);
        const st0 = { cover: cov, wetland: covW, landuse: land, bucket: start, env };
        eco.setWaterUse(use); eco.reset(); eco.setState(st0);
        sub.startSteady(eco.env); water.reset(); eco.setState(st0);   // again: what plants do to the water follows the ground's new start, not the last run's end
        const b0 = await eco.readBucket(); let seconds = 0, drizzle = null;
        for (const [mmPerH, hours] of P.PHASES) {
          water.setRain({ on: mmPerH > 0, mmPerH });
          for (let s = 0; s < hours * 3600; s += P.BATCH * water.dt) { water.step(P.BATCH); eco.afterWater(P.BATCH * water.dt, 0); sub.afterWater(P.BATCH * water.dt); seconds += P.BATCH * water.dt; await dev.queue.onSubmittedWorkDone(); }
          if (!drizzle) { const [l, g, c, s] = await Promise.all([eco.readLedger(), sub.readLedger(), eco.readCaught(), water.readLedger()]); drizzle = { l, g, c, s }; }
        }
        const [b, l, wl, ct] = await Promise.all([eco.readBucket(), eco.readLedger(), water.readLedger(), eco.readCaught()]);
        return { b0, b, l, wl, ct, seconds, drizzle };
      };
      const st = await eco.readState(), land = st.landuse, env = st.env;
      const start = new Float32Array(2 * n); for (let k = 0; k < n; k++) start[2 * k] = C.ECO_BUCKET_M * C.ECO_FIELD_CAPACITY;
      const today = await one({ interception: false, soilLaw: 'bucket' });
      const mean = {};
      for (const [label, use] of [['interception', { interception: true, soilLaw: 'bucket' }], ['both', { interception: true, soilLaw: 'fao' }], ['fao', { interception: false, soilLaw: 'fao' }]]) {
        const r = await one(use);
        if (!!r.ct !== use.interception) fail(`${label}: the stores are ${r.ct ? 'there' : 'missing'}`);
        let worstIn = 0, worstHeld = 0, overRoom = 0, overDemand = 0, leaked = 0, forest = 0, seeping = 0, greedy = 0, caught = 0, dried = 0, soil = 0, demandSum = 0, soaked = 0;
        for (let k = 0; k < n; k++) {
          const c = share(k), h = r.ct?.held, d = r.ct?.dried, got = h ? h[4 * k + 3] : 0, off = d ? d[2 * k] + d[2 * k + 1] : 0;
          const demand = petMPerS * r.seconds * (c.reduce((a, v, q) => a + v * KC[q], 0) + Math.max(1 - c.reduce((a, v) => a + v, 0), 0) * C.ECO_KC_BARE);
          if (![got, off, r.l[4 * k], r.l[4 * k + 1]].every(Number.isFinite)) fail(`${label}: cell ${k} has no number in its books`);
          worstIn = Math.max(worstIn, Math.abs(r.l[4 * k] + got - r.wl[4 * k + 1]));
          if (h) {
            worstHeld = Math.max(worstHeld, Math.abs(got - off - h[4 * k] - h[4 * k + 1]), -h[4 * k], -h[4 * k + 1]);
            const leaf = c.reduce((a, v, q) => a + v * C.ECO_CANOPY_MM.summer[q], 0) * 1e-3, litter = (c[0] + c[1] + c[3]) * C.ECO_LITTER_MM.summer * 1e-3;
            overRoom = Math.max(overRoom, h[4 * k] - leaf, h[4 * k + 1] - litter);
            if (r.drizzle.g[4 * k + 1] > 0) seeping++;
            greedy = Math.max(greedy, r.drizzle.c.held[4 * k + 3]);
            if (c[0] + c[1] > 0.999 && r.drizzle.s[4 * k + 1] < 0.2e-3 * 1.001) { forest++; leaked = Math.max(leaked, r.drizzle.l[4 * k]); }   // only the rain soaked in there, no water run on from a seep
          }
          overDemand = Math.max(overDemand, (off + r.l[4 * k + 1]) / demand - 1);
          caught += got; dried += off; soil += r.l[4 * k + 1]; demandSum += demand; soaked += r.wl[4 * k + 1];
        }
        if (worstIn > P.CELL_TOL_M) fail(`${label}: a cell's soaked-in water and what took it differ by ${(worstIn * 1000).toExponential(2)} mm`);
        if (worstHeld > P.CELL_TOL_M) fail(`${label}: a cell's caught water does not add up, by ${(worstHeld * 1000).toExponential(2)} mm`);
        if (overRoom > P.CELL_TOL_M) fail(`${label}: a store holds ${(overRoom * 1000).toExponential(2)} mm more than its room`);
        if (overDemand > P.DEMAND_TOL) fail(`${label}: a cell evaporates ${(100 * overDemand).toFixed(3)} % over its demand`);
        if (use.interception) {
          if (forest < 1000) fail(`only ${forest} cells of full forest: nothing to see the drizzle on`);
          if (seeping < 1000) fail(`only ${seeping} cells seep: nothing to see that the leaves leave it alone`);
          if (greedy > 0.2e-3 + P.CELL_TOL_M) fail(`${label}: a cell caught ${(greedy * 1000).toFixed(3)} mm of a 0.2 mm drizzle: it caught seepage`);
          if (leaked > 0.2e-3 * 0.2) fail(`${label}: of a 0.2 mm drizzle ${(leaked * 1000).toFixed(4)} mm reached a bucket under full forest`);
          if (!(caught > 0 && dried > 0)) fail(`${label}: nothing was caught or nothing dried`);
        }
        mean[label] = soil / demandSum;
        const mm = (v) => (v / n * 1000).toFixed(3);
        out[label] = `mm over the map: soaked in ${mm(soaked)}, caught ${mm(caught)}, dried off ${mm(dried)}, from the soil ${mm(soil)}, demand ${mm(demandSum)}; worst cell ${(worstIn * 1000).toExponential(1)}, ${(worstHeld * 1000).toExponential(1)} mm${use.interception ? `; most of the drizzle in a forest bucket ${(leaked * 1000).toFixed(4)} mm of 0.2` : ''}`;
      }
      if (!(mean.fao > 0.97)) fail(`FAO-56's law gives ${(100 * mean.fao).toFixed(1)} % of the demand from a soil at field capacity`);
      let s0 = 0, d0 = 0; for (let k = 0; k < n; k++) { const c = share(k); s0 += today.l[4 * k + 1]; d0 += petMPerS * today.seconds * (c.reduce((a, v, q) => a + v * KC[q], 0) + Math.max(1 - c.reduce((a, v) => a + v, 0), 0) * C.ECO_KC_BARE); }
      if (!(s0 / d0 > 0.6 && s0 / d0 < 0.85)) fail(`today's law gives ${(100 * s0 / d0).toFixed(1)} % of the demand near field capacity, not about ${100 * C.ECO_FIELD_CAPACITY} %`);
      const again = await one({ interception: false, soilLaw: 'bucket' });
      for (const key of ['b', 'l', 'wl']) { let diff = 0; for (let k = 0; k < today[key].length; k++) if (!Object.is(today[key][k], again[key][k]) && today[key][k] !== again[key][k]) diff++; if (diff) fail(`switched off again, ${diff} numbers of ${key} are not as before`); }
      out.share = `from the soil, of the demand: today ${(100 * s0 / d0).toFixed(1)} %, FAO-56 ${(100 * mean.fao).toFixed(1)} %; off again: bit for bit`;
      return out;
    } finally {
      eco.setWaterUse(); W.restore(w);
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { SCENE, BATCH, PHASES, CELL_TOL_M, DEMAND_TOL });
}
