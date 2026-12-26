// A beaver pond traps sediment, and a dam's material is conserved when it goes (stage 3 part 2,
// decision 89). On the gentle test valley in a storm with erosion on (the default law, calibrated
// rates, the default morphological factor):
// 1. the pond traps sediment: with sediment coming down the valley (the critical shear at 0 and the
//    erosion sped up 100 x), the floor where the pond lies rises at least TRAP_MIN times as much with
//    the dam as without it (the two cells above the crest, where the water draws down to go over it,
//    are left out). At the normal critical shear nothing is worn away above the dam on this valley,
//    so there is nothing to trap, and what leaves the valley comes from below the dam: the check
//    compared that until decision 141, and what the dam kept was the law's own false cutting.
//    At the calibrated rates its rate in cm per year of the ground clock is reported against measured
//    beaver ponds (Rees et al. 2024: median 5.7, mean 11.6 cm/yr over 45 ponds; Puttock et al. 2018:
//    5.4 +/- 3.0 cm/yr over 13), not tuned to them;
// 2. the sediment balance closes with the dam standing and after it blows out, with the dam's
//    material counted as it goes into the water:
//      sum(bed change) + M x (sum(suspended) + sum(out through edges)) = sum(dam material washed out);
// 3. a big flood (stream power over BRAT's blowout level) leaves a dam standing with "floods breach
//    dams" off, and blows it out once it has lasted BEAVER_FLOOD_HOLD_S with it on.
export const name = 'beavers: ponds trap sediment, dams are conserved, floods can blow them out';

const DAM_X = 150, STORM_STEPS = 24000, AFTER_STEPS = 4000, BATCH = 500;
const SPEEDUP = 100;           // faster than nature, so the trapping is measurable; chosen
const TRAP_MIN = 1.4;          // times the rise of the floor without the dam; chosen before the check was run, from 27.2 cm with the dam and 15.2 without (1.8 times) in a trial, half way to no trapping at all (1)
const BALANCE_TOL = 2e-3;      // share of the sediment moved; chosen (check 18 uses 1e-3 on a million cells; the terms here are smaller)
const FLOOD_M3_PER_S = 40;     // m^3/s from a spring: about 3,900 W/m over the dam at the valley's 1 % slope, past BRAT's 2,400; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js'), B = await import('/dev/lib/beaver-helpers.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue;
    const N = B.SIZE, at = (i) => B.MID * N + i, area = B.DX * B.DX;
    let water, beaver, e, t, dt;   // taken again after each load: a new grid size makes new model objects
    const runSteps = async (n) => { for (let s = 0; s < n; s += P.BATCH) { water.step(P.BATCH); beaver.afterWater(P.BATCH * dt); await q.onSubmittedWorkDone(); } };
    const balance = async () => {
      e.creep(0, { flushAll: true });
      const [z, s, lg, dc] = await Promise.all([t.readChange(), e.readSuspended(), e.readLedger(), beaver.readDamCells()]);
      let bed = 0, susp = 0, gone = 0, washed = 0;
      for (let k = 0; k < z.length; k++) { bed += z[k]; susp += s[k]; gone += lg[k]; washed += dc[4 * k + 3]; }
      const M = e.morphFactor, moved = Math.abs(bed) + M * (susp + gone) + washed;
      return { bed, susp, gone, washed, rel: Math.abs(bed + M * (susp + gone) - washed) / moved };
    };
    // A storm on a fresh valley, with or without the dam, at a speed-up: the pond floor's rise (cells
    // under the pond, leaving out the two above the crest where the water draws down to go over it)
    // and what left the valley.
    const storm = async (withDam, speedup, tauC = C.CRITICAL_SHEAR_PA) => {
      await B.load(w);
      water = w.water; beaver = w.beaver; e = w.erosion; t = w.terrain; dt = water.dt;
      W.quiet(water);
      e.reset(); e.setMorphFactor(C.MORPH_FACTOR_DEFAULT); e.setSpeedup(speedup); e.setCapacityLaw({ tauC }); e.setEnabled(true);
      let dam = null;
      if (withDam) { const r = await beaver.buildDam({ x: P.DAM_X, y: B.MID, leak: 1 }); dam = r.dam; if (!dam) fail(`no dam at the test site (speed-up ${speedup}): ${r.why} ${JSON.stringify(r.probe)}`); }
      const z0 = await t.readChange();
      water.setRain({ on: true, mmPerH: C.RAIN_DEFAULT_MM_PER_H });
      const y0 = e.years;
      await runSteps(P.STORM_STEPS);
      const years = e.years - y0, bal = await balance();
      const [z1, dep, g1] = await Promise.all([t.readChange(), water.readDepth(), t.readGround()]);
      let cells = 0, rise = 0;
      for (let j = B.MID - B.FLOOR_HALF + 1; j <= B.MID + B.FLOOR_HALF - 1; j++) for (let i = P.DAM_X - 12; i <= P.DAM_X - 3; i++) {
        const k = j * N + i;
        if (dam && g1[k] + dep[k] < dam.crest - 0.05) fail(`cell ${k} of the window is not under the pond`);
        cells++; rise += z1[k] - z0[k];
      }
      return { dam, years, bal, cells, riseCm: 100 * rise / Math.max(cells, 1), rateCm: 100 * rise / Math.max(cells, 1) / years, out: bal.gone * e.morphFactor };
    };
    const calibrated = await storm(true, 1);
    const fastNoDam = await storm(false, P.SPEEDUP, 0);
    const fast = await storm(true, P.SPEEDUP, 0);
    const dam = fast.dam, b1 = fast.bal;
    if (fast.cells < 20) fail(`only ${fast.cells} cells under the pond`);
    if (!(fastNoDam.riseCm > 1)) fail(`without the dam the floor rises only ${fastNoDam.riseCm.toFixed(2)} cm: no sediment comes down to trap`);
    if (!(fast.riseCm > P.TRAP_MIN * fastNoDam.riseCm)) fail(`the dam does not trap: the floor under the pond rises ${fast.riseCm.toFixed(1)} cm with it, ${fastNoDam.riseCm.toFixed(1)} without (${(fast.riseCm / fastNoDam.riseCm).toFixed(2)} times, at least ${P.TRAP_MIN} wanted)`);
    if (b1.rel > P.BALANCE_TOL) fail(`sediment balance with the dam standing off by ${(b1.rel * 100).toFixed(3)} %`);
    if (calibrated.bal.rel > P.BALANCE_TOL) fail(`sediment balance at the calibrated rates off by ${(calibrated.bal.rel * 100).toFixed(3)} %`);
    // The dam blows out: its material goes into the water.
    const dc0 = await beaver.readDamCells();
    let built = 0; for (let k = 0; k < N * N; k++) if (dc0[4 * k + 2] >= 0) built += dc0[4 * k];
    beaver.removeDam(dam);
    await runSteps(P.AFTER_STEPS);
    const b2 = await balance();
    if (Math.abs(b2.washed - built) > 1e-3 * built) fail(`the blowout washed out ${b2.washed.toFixed(3)} m of the dam's ${built.toFixed(3)} m (cell sums)`);
    if (b2.rel > P.BALANCE_TOL) fail(`sediment balance after the blowout off by ${(b2.rel * 100).toFixed(3)} %`);
    const dc1 = await beaver.readDamCells(); let left = 0; for (let k = 0; k < N * N; k++) if (dc1[4 * k + 2] >= 0) left++;
    if (left) fail(`${left} cells still belong to the blown-out dam`);
    // 3. A big flood: with "floods breach dams" off the dam stands; on, it blows out.
    water.setRain({ on: false }); e.setEnabled(false);
    const { dam: d2, why: why2 } = await beaver.buildDam({ x: P.DAM_X + 20, y: B.MID, leak: 1 });
    if (!d2) fail(`no second dam: ${why2}`);
    const spring = new Float32Array(N * N); spring[at(20)] = P.FLOOD_M3_PER_S; water.setSpringField(spring);
    beaver.setFloodsBreach(false);
    const holdSteps = Math.ceil(C.BEAVER_FLOOD_HOLD_S / dt);
    await runSteps(holdSteps + 8000);
    const offEvents = await beaver.floodEvents();
    if (!d2.standing || offEvents.length) fail(`with "floods breach dams" off the flood still took the dam (${JSON.stringify(offEvents)})`);
    beaver.setFloodsBreach(true);
    await runSteps(holdSteps + 2000);
    const st = await beaver.readDamState(), omega = st[4 * d2.id + 2];
    const onEvents = await beaver.floodEvents();
    if (omega < C.BEAVER_Q2_POWER_W[2]) fail(`the flood's stream power over the dam is ${omega.toFixed(0)} W/m, under BRAT's blowout level`);
    if (d2.standing || !onEvents.some((v) => v.what === 'blowout')) fail(`with "floods breach dams" on, ${omega.toFixed(0)} W/m for an hour did not blow the dam out (${JSON.stringify(onEvents)})`);
    beaver.setFloodsBreach(false); beaver.resetDams(); e.setCapacityLaw({ tauC: C.CRITICAL_SHEAR_PA }); W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const m3 = (v) => Math.round(v * area).toLocaleString('en');
    return {
      pondCalibrated: `${calibrated.cells} cells, ${calibrated.rateCm.toFixed(2)} cm per year over ${calibrated.years.toFixed(1)} years of the ground clock (measured ponds: median 5.7, mean 11.6 cm/yr, Rees et al. 2024; 5.4 +/- 3.0, Puttock et al. 2018)`,
      trapping: `with the critical shear at 0, sped up ${P.SPEEDUP} x: the floor under the pond rises ${fast.riseCm.toFixed(1)} cm with the dam, ${fastNoDam.riseCm.toFixed(1)} without (${(fast.riseCm / fastNoDam.riseCm).toFixed(2)} times, at least ${P.TRAP_MIN} wanted)`,
      balanceStanding: `bed ${m3(b1.bed)} m3, suspended x M ${m3(b1.susp * e.morphFactor)}, out x M ${m3(b1.gone * e.morphFactor)}, residual ${b1.rel.toExponential(2)}`,
      balanceAfterBlowout: `washed out ${m3(b2.washed)} m3 of ${m3(built)} built, residual ${b2.rel.toExponential(2)}`,
      flood: `${omega.toFixed(0)} W/m over the crest; off: standing; on: ${onEvents.map((v) => v.what).join(', ')}`,
    };
  }, { DAM_X, STORM_STEPS, AFTER_STEPS, BATCH, BALANCE_TOL, FLOOD_M3_PER_S, SPEEDUP, TRAP_MIN });
}
