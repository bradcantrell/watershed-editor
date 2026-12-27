// The plants, the soil's creep and the beavers' storm years run on their own clock (decision 144): the same
// rain gives them the same years at any ground speed. On the generated hills, with nothing worn away by the
// water (transport coefficient 0, no splash), one spell of rain at each of SPEEDS:
// 1. the ground moved by creep is the same bit for bit, and is not nothing;
// 2. the plants' cover is the same bit for bit, and has changed;
// 3. the years are LIFE_YEARS_PER_YEAR_OF_RAIN times the rain over the annual rainfall, while the ground's own
//    years go with the ground speed;
// 4. the readout gives the rain that fell, and no years.
export const name = 'plants and creep keep their own clock at any ground speed';

const SPEEDS = [1, 10, 200, 2000];   // ground speeds; chosen
const BATCHES = 20, STEPS = 240;     // batches of water steps, steps a batch: 20 min of rain; chosen
const MM_PER_H = 90;                 // rain; chosen, enough for creep to be moved into the ground
const TOLERANCE = 1e-6;              // share; the years' arithmetic

export async function run(page) {
  return page.evaluate(async ({ SPEEDS, BATCHES, STEPS, MM_PER_H, TOLERANCE }) => {
    const { fail } = await import('/dev/lib/helpers.js'), H = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue;
    const same = (a, b) => a.length === b.length && a.every((v, k) => v === b[k]), moved = (a) => a.reduce((s, v) => s + Math.abs(v), 0);
    const seen = []; let W, e, T;
    try {
      for (const [speed, creeps] of [...SPEEDS.map((v) => [v, true]), [SPEEDS[0], false]]) {   // the last without creep, to tell it from slumping
        await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
        W = w.water; e = w.erosion; T = w.terrain;
        H.quiet(W); e.reset(); e.setMorphFactor(speed); e.setCreepDiffusivity(creeps ? C.CREEP_DIFFUSIVITY_M2_PER_YR : 0); e.setCapacityLaw({ law: 1, tauC: C.CRITICAL_SHEAR_PA, kT: 0 }); e.setEnabled(true); w.ecology.setFeedbacks(false);   // no splash
        const cover0 = (await w.ecology.readCover()).a;
        W.setRain({ on: true, mmPerH: MM_PER_H }); let years = 0;
        for (let b = 0; b < BATCHES; b++) {
          W.step(STEPS); const y = e.lifeYearsFor(STEPS * W.dt); years += y; w.ecology.afterWater(STEPS * W.dt, y);
          await q.onSubmittedWorkDone();
        }
        e.creep(0, { flushAll: true });
        const rainM = MM_PER_H / 3.6e6 * BATCHES * STEPS * W.dt;
        seen.push({ speed, years, ground: e.years, rainM: e.rainM, want: rainM, change: await T.readChange(), cover: (await w.ecology.readCover()).a, cover0 });
        w.hud(); seen.at(-1).hud = document.getElementById('stats-box').textContent;
      }
      const still = seen.pop(), a = seen[0], crept = moved(a.change.map((v, k) => v - still.change[k]));
      if (!(crept > 0)) fail('no soil crept: the test shows nothing');
      if (same(a.cover, a.cover0)) fail('the plants did not change: the test shows nothing');
      for (const s of seen) {
        const life = s.want * C.LIFE_YEARS_PER_YEAR_OF_RAIN / (e.annualRainfallMm * 1e-3), ground = s.want * s.speed / (e.annualRainfallMm * 1e-3);
        if (!same(s.change, a.change)) fail(`creep moved the ground differently at ground speed ${s.speed} and ${a.speed}`);
        if (!same(s.cover, a.cover)) fail(`the plants grew differently at ground speed ${s.speed} and ${a.speed}`);
        for (const [k, got, want] of [['plants\' years', s.years, life], ['ground\'s years', s.ground, ground], ['rain', s.rainM, s.want]]) if (!(Math.abs(got / want - 1) < TOLERANCE)) fail(`ground speed ${s.speed}: ${k} ${got}, expected ${want}`);
        if (!s.hud.includes(`rain fallen ${Math.round(s.want * 1000)} mm`) || /years of rain/.test(s.hud)) fail(`the readout does not give the rain that fell: "${s.hud}"`);
      }
      return { clock: `${(a.want * 1000).toFixed(0)} mm of rain: ${a.years.toFixed(2)} years for plants and creep at ground speeds ${SPEEDS.join(', ')}; ${seen.map((s) => s.ground.toPrecision(3)).join(', ')} for the ground`, creep: `${(crept / a.change.length * 1e6).toPrecision(3)} micrometres moved a cell, the same bit for bit`, readout: `rain fallen ${Math.round(a.want * 1000)} mm` };
    } finally { H.restore(w); await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED }); }
  }, { SPEEDS, BATCHES, STEPS, MM_PER_H, TOLERANCE });
}
