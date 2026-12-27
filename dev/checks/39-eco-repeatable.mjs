// The same landscape and the same storm give exactly the same plants, bit for bit; a different
// landscape gives different plants. Storm mode with erosion on, so the plants grow, are disturbed
// by the moving ground and floods, and fill their soil-moisture buckets.
export const name = 'plants: same seed, same result';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed;
    const once = async (seed) => {
      await w.newLandscape({ kind: 'generated', seed });
      W.quiet(w.water);
      const e = w.ecology, water = w.water;
      w.erosion.setEnabled(true);
      water.setRain({ on: true, mmPerH: 50 });
      water.setInfiltration(6.8);
      const start = await e.readCover();
      const BATCH = 500;
      let years = 0;
      for (let k = 0; k < 8; k++) {
        water.step(BATCH);
        const y = w.erosion.lifeYearsFor(BATCH * water.dt); years += y;
        e.afterWater(BATCH * water.dt, y);
        await w.renderer.backend.device.queue.onSubmittedWorkDone();
      }
      const [cv, b] = await Promise.all([e.readCover(), e.readBucket()]);
      return { start, a: cv.a, wl: cv.w, b, years };
    };
    const x = await once(11), y = await once(11), z = await once(12);
    const diff = (p, q) => { let n = 0; for (let k = 0; k < p.length; k++) if (p[k] !== q[k]) n++; return n; };
    let nan = 0; for (const v of x.a) if (!Number.isFinite(v)) nan++;
    if (nan) fail(`${nan} cover values are not numbers`);
    const changed = diff(x.start.a, x.a) + diff(x.start.w, x.wl);
    if (changed < 1000) fail(`the storm hardly changed the plants (${changed} values); nothing to compare`);
    const same = diff(x.a, y.a) + diff(x.wl, y.wl) + diff(x.b, y.b);
    if (same) fail(`same seed: ${same} values differ`);
    const other = diff(x.a, z.a);
    if (other < 1000) fail(`seeds 11 and 12 give nearly the same plants (${other} values differ)`);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    return { plantYears: x.years.toFixed(2), valuesChangedByTheStorm: changed, sameSeedDifferences: same, otherSeedDifferences: other };
  });
}
