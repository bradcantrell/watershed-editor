// Water is conserved: rain and springs in = stored + soaked in + evaporated
// + out through the edges. Every term must be measured (non-zero), so the
// balance cannot pass by leaving one out.
export const name = 'water is conserved';

const TOLERANCE = 1e-6;   // fraction of the water put in; chosen (measured 1.6e-7 with the compensated depth, decision 79; was 1e-4)

export async function run(page) {
  return await page.evaluate(async ({ TOLERANCE }) => {
    const { fail, pickDown } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, t = w.terrain, water = w.water;
    await t.generate(1);
    W.quiet(water);
    water.setRain({ on: true, mmPerH: 50 });
    water.setInfiltration(6.8);
    water.setEvaporation(200);          // far above normal so it is clearly measured
    water.setSpringDischarge(5);
    const p = await pickDown(t, 5000, 5000);
    if (!p.hit) fail('could not place the spring');
    water.addSpringAtPick(p.x, p.z);

    const steps = 4000;
    await W.run(water, steps);
    const s = await W.totals(water);
    const expectedRainAndSpring = (50e-3 / 3600) * t.extent ** 2 * steps * water.dt + 5 * steps * water.dt;
    for (const [k, v] of Object.entries(s)) if (!(v > 0)) fail(`${k} is ${v}; every term must be measured`);
    const residual = s.rainIn - (s.stored + s.infiltrated + s.evaporated + s.out);
    const rel = Math.abs(residual) / s.rainIn;
    if (rel > TOLERANCE) fail(`water balance off by ${(rel * 100).toFixed(4)} % of the water put in (${residual.toFixed(1)} m3)`);
    const inRel = Math.abs(s.rainIn - expectedRainAndSpring) / expectedRainAndSpring;
    if (inRel > 1e-4) fail(`rain and spring in ${s.rainIn.toFixed(0)} m3, expected ${expectedRainAndSpring.toFixed(0)} m3`);

    W.restore(w);
    await t.generate(w.constants.DEFAULT_SEED);
    const r = (v) => Math.round(v).toLocaleString('en');
    return {
      waterTime_s: steps * water.dt,
      in_m3: r(s.rainIn), stored_m3: r(s.stored), infiltrated_m3: r(s.infiltrated), evaporated_m3: r(s.evaporated), out_m3: r(s.out),
      residualFraction: +rel.toExponential(2),
    };
  }, { TOLERANCE });
}
