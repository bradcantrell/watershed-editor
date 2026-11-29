// The soil-moisture bucket keeps its books: over a rain, in each cell, the water it took in from
// the water model's infiltration, less what plants and soil gave back to the air
// (evapotranspiration) and what drained below the roots, equals the change in the bucket. Its
// intake equals what the water model says soaked in.
export const name = 'plants: soil-moisture water balance';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, e = w.ecology, water = w.water;
    await w.newLandscape({ kind: 'generated', seed: 5 });
    W.quiet(water);
    water.setRain({ on: true, mmPerH: 60 });
    water.setInfiltration(20);
    e.reset();
    const b0 = await e.readBucket();
    const BATCH = 500, BATCHES = 12;
    for (let k = 0; k < BATCHES; k++) {
      water.step(BATCH);
      e.afterWater(BATCH * water.dt, 0);
      await w.renderer.backend.device.queue.onSubmittedWorkDone();
    }
    const [b1, lg, wl] = await Promise.all([e.readBucket(), e.readLedger(), water.readLedger()]);
    const n = b0.length / 2, area = water.terrain.cellSize ** 2;
    let inSum = 0, et = 0, drain = 0, dW = 0, waterInf = 0, worst = 0, nan = 0;
    for (let i = 0; i < n; i++) {
      const d = b1[2 * i] - b0[2 * i], bal = lg[4 * i] - lg[4 * i + 1] - lg[4 * i + 2];
      if (!Number.isFinite(d) || !Number.isFinite(bal)) { nan++; continue; }
      inSum += lg[4 * i]; et += lg[4 * i + 1]; drain += lg[4 * i + 2]; dW += d; waterInf += wl[4 * i + 1];
      worst = Math.max(worst, Math.abs(d - bal));
    }
    if (nan) fail(`${nan} cells have no number in the bucket or its ledger`);
    if (!(inSum > 0 && et > 0 && drain > 0)) fail(`nothing to balance: in ${inSum}, evapotranspiration ${et}, drainage ${drain} (m summed over cells)`);
    const residual = (dW - (inSum - et - drain)) / inSum;
    const intake = (inSum - waterInf) / waterInf;
    if (Math.abs(residual) > 1e-4) fail(`bucket change differs from in - out by ${(residual * 100).toFixed(4)} % of the intake`);
    if (worst > 1e-5) fail(`worst cell is out of balance by ${(worst * 1000).toFixed(4)} mm`);
    if (Math.abs(intake) > 1e-4) fail(`bucket intake differs from the water model's infiltration by ${(intake * 100).toFixed(4)} %`);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    const mm = (v) => (v / n * 1000).toFixed(3);
    return {
      waterSeconds: BATCH * BATCHES * water.dt,
      meanMm: `in ${mm(inSum)}, evapotranspiration ${mm(et)}, drained ${mm(drain)}, bucket change ${mm(dW)}`,
      intakeM3: (inSum * area).toFixed(0), residualOfIntake: residual.toExponential(2), worstCellMm: (worst * 1000).toExponential(2), intakeVsWaterModel: intake.toExponential(2),
    };
  });
}
