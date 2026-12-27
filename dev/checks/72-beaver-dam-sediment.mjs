// A beaver pond traps sediment, and a dam's material is conserved when it goes (stage 3 part 2,
// decision 89). On the gentle test valley in a storm with erosion on, at ground speed 1:
// 1. the pond traps sediment. Nothing is worn away above the dam on this valley, so sediment is put into the
//    water across the valley floor FEED_X, FEED_M_PER_STEP in all, once the pond has filled. The valley itself is
//    held (nothing loosens, no stream's bed) and the critical shear is 0, so the feed moves on wherever the
//    water runs and settles only where it slows. The share of the feed that stays between the feed and the dam is
//    at least TRAP_MIN times the share that stays there without the dam. Until decision 146 the check sped
//    the erosion up 100 times and let the valley's own floor supply the sediment. At the published rate (decision
//    143) that cuts the floor away, with the dam or without.
//    With the normal law and no feed its rate in cm per year of the ground clock is reported against measured
//    beaver ponds (Rees et al. 2024: median 5.7, mean 11.6 cm/yr over 45 ponds; Puttock et al. 2018:
//    5.4 +/- 3.0 cm/yr over 13), not tuned to them;
// 2. the sediment balance closes with the dam standing and after it blows out, with the dam's
//    material counted as it goes into the water:
//      sum(bed change) + M x (sum(suspended) + sum(out through edges) - fed) = sum(dam material washed out);
// 3. a big flood (stream power over BRAT's blowout level) leaves a dam standing with "floods breach
//    dams" off, and blows it out once it has lasted BEAVER_FLOOD_HOLD_S with it on.
export const name = 'beavers: ponds trap sediment, dams are conserved, floods can blow them out';

const DAM_X = 150, STORM_STEPS = 24000, AFTER_STEPS = 4000, BATCH = 500;
const FEED_X = 100, FEED_M_PER_STEP = 2e-5, FEED_FROM_STEP = 4000;   // the feed's column, 50 cells above the dam; m of sediment a step, summed over the floor's cells; the step it starts at, 1000 s in. All chosen
const HELD_KR = 1e-15;         // s/m, so little that the valley itself gives nothing; chosen
const TRAP_MIN = 2.5;          // times the share kept without the dam; chosen from a trial, 83 % with the dam and 21 % without (3.9 times), half way to no trapping at all (1)
const BALANCE_TOL = 2e-3;      // share of the sediment moved; chosen (check 18 uses 1e-3 on a million cells; the terms here are smaller)
const FLOOD_M3_PER_S = 40;     // m^3/s from a spring: about 3,900 W/m over the dam at the valley's 1 % slope, past BRAT's 2,400; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const { Fn, If, instanceIndex, int, uniform } = await import('three/tsl');
    const W = await import('/dev/lib/water-helpers.js'), B = await import('/dev/lib/beaver-helpers.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue;
    const N = B.SIZE, at = (i) => B.MID * N + i, area = B.DX * B.DX;
    let feedInto = null, fed = 0;   // the kernel that puts in a batch's feed, while there is one; m of sediment put in, summed over cells
    let water, beaver, e, t, dt;   // taken again after each load: a new grid size makes new model objects
    const runSteps = async (n) => { for (let s = 0; s < n; s += P.BATCH) { if (feedInto && s >= P.FEED_FROM_STEP) { w.renderer.compute(feedInto); fed += P.FEED_M_PER_STEP * P.BATCH; } water.step(P.BATCH); beaver.afterWater(P.BATCH * dt); await q.onSubmittedWorkDone(); } };
    const balance = async () => {
      e.creep(0, { flushAll: true });
      const [z, s, lg, dc] = await Promise.all([t.readChange(), e.readSuspended(), e.readLedger(), beaver.readDamCells()]);
      let bed = 0, susp = 0, gone = 0, washed = 0;
      for (let k = 0; k < z.length; k++) { bed += z[k]; susp += s[k]; gone += lg[k]; washed += dc[4 * k + 3]; }
      const M = e.morphFactor, moved = Math.abs(bed) + M * (susp + gone + fed) + washed;
      return { bed, susp: M * susp, gone: M * gone, washed, rel: Math.abs(bed + M * (susp + gone - fed) - washed) / moved };
    };
    // A storm on a fresh valley, with or without the dam and the feed: the pond floor's rise (cells
    // under the pond, leaving out the two above the crest where the water draws down to go over it)
    // and the share of the feed that stayed above the dam.
    const storm = async (withDam, feed) => {
      await B.load(w);
      water = w.water; beaver = w.beaver; e = w.erosion; t = w.terrain; dt = water.dt;
      W.quiet(water);
      e.reset(); e.setMorphFactor(1); e.setSpeedup(1); e.setCapacityLaw({ tauC: feed ? 0 : C.CRITICAL_SHEAR_PA });
      e.setDetachment(feed ? { rooted: P.HELD_KR, bare: P.HELD_KR } : { rooted: C.RILL_ERODIBILITY_ROOTED_S_PER_M, bare: C.RILL_ERODIBILITY_BARE_S_PER_M }); e.setEnabled(true);
      fed = 0; feedInto = null;
      if (feed) {
        const n = N * N, wide = 2 * B.FLOOR_HALF - 1, each = uniform(P.FEED_M_PER_STEP * P.BATCH / wide), each1 = (f) => Fn(() => { const i = int(instanceIndex); If(i.lessThan(n), () => f(i)); })().compute(n, [C.WORKGROUP_SIZE]);
        w.renderer.compute(each1((i) => { e.stream.element(i).x.assign(0); }));
        feedInto = each1((i) => { const y = i.div(N); If(i.mod(N).equal(P.FEED_X).and(y.greaterThan(B.MID - B.FLOOR_HALF)).and(y.lessThan(B.MID + B.FLOOR_HALF)), () => { e.sed.element(i).addAssign(each); }); });
      }
      let dam = null;
      if (withDam) { const r = await beaver.buildDam({ x: P.DAM_X, y: B.MID, leak: 1 }); dam = r.dam; if (!dam) fail(`no dam at the test site: ${r.why} ${JSON.stringify(r.probe)}`); }
      const z0 = await t.readChange();
      water.setRain({ on: true, mmPerH: C.RAIN_DEFAULT_MM_PER_H });
      const y0 = e.years;
      await runSteps(P.STORM_STEPS);
      feedInto = null;
      const years = e.years - y0, bal = await balance();
      const [z1, dep, g1] = await Promise.all([t.readChange(), water.readDepth(), t.readGround()]);
      let cells = 0, rise = 0, kept = 0;
      for (let j = B.MID - B.FLOOR_HALF + 1; j < B.MID + B.FLOOR_HALF; j++) for (let i = P.FEED_X - 5; i <= P.DAM_X - 3; i++) kept += z1[j * N + i] - z0[j * N + i];
      for (let j = B.MID - B.FLOOR_HALF + 1; j <= B.MID + B.FLOOR_HALF - 1; j++) for (let i = P.DAM_X - 12; i <= P.DAM_X - 3; i++) {
        const k = j * N + i;
        if (dam && g1[k] + dep[k] < dam.crest - 0.05) fail(`cell ${k} of the window is not under the pond`);
        cells++; rise += z1[k] - z0[k];
      }
      return { dam, years, bal, cells, riseCm: 100 * rise / Math.max(cells, 1), rateCm: 100 * rise / Math.max(cells, 1) / years, kept: kept / fed };
    };
    const calibrated = await storm(true, false);
    const without = await storm(false, true);
    const held = await storm(true, true);
    const dam = held.dam, b1 = held.bal, pc = (v) => `${(100 * v).toFixed(0)} %`;
    if (held.cells < 20) fail(`only ${held.cells} cells under the pond`);
    if (!(without.kept > 0 && without.bal.gone > 0.2 * fed)) fail(`without the dam ${pc(without.kept)} of the feed stays and ${pc(without.bal.gone / fed)} leaves the valley: it does not come down past the dam's place`);
    if (!(held.kept > P.TRAP_MIN * without.kept)) fail(`the dam does not trap: ${pc(held.kept)} of the feed stays above it, ${pc(without.kept)} without it (${(held.kept / without.kept).toFixed(2)} times, at least ${P.TRAP_MIN} wanted)`);
    if (without.bal.rel > P.BALANCE_TOL) fail(`sediment balance without the dam off by ${(without.bal.rel * 100).toFixed(3)} %`);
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
    beaver.setFloodsBreach(false); beaver.resetDams(); W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const m3 = (v) => Math.round(v * area).toLocaleString('en');
    return {
      pondCalibrated: `${calibrated.cells} cells, ${calibrated.rateCm.toFixed(2)} cm per year over ${calibrated.years.toFixed(2)} years of rain, with nothing fed in (measured ponds: median 5.7, mean 11.6 cm/yr, Rees et al. 2024; 5.4 +/- 3.0, Puttock et al. 2018)`,
      trapping: `of ${m3(fed)} m3 fed in, ${pc(held.kept)} stays above the dam, ${pc(without.kept)} without it (${(held.kept / without.kept).toFixed(2)} times, at least ${P.TRAP_MIN} wanted); the floor under the pond rises ${(10 * held.riseCm).toFixed(2)} mm, ${(10 * without.riseCm).toFixed(2)} without`,
      balanceStanding: `bed ${m3(b1.bed)} m3, still in the water ${m3(b1.susp)}, out ${m3(b1.gone)}, residual ${b1.rel.toExponential(2)}`,
      balanceAfterBlowout: `washed out ${m3(b2.washed)} m3 of ${m3(built)} built, residual ${b2.rel.toExponential(2)}`,
      flood: `${omega.toFixed(0)} W/m over the crest; off: standing; on: ${onEvents.map((v) => v.what).join(', ')}`,
    };
  }, { DAM_X, STORM_STEPS, AFTER_STEPS, BATCH, BALANCE_TOL, FLOOD_M3_PER_S, FEED_X, FEED_M_PER_STEP, FEED_FROM_STEP, HELD_KR, TRAP_MIN });
}
