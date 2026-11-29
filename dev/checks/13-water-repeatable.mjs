// The same seed and the same rain give exactly the same water, bit for bit;
// a different seed gives different water.
export const name = 'water repeats exactly with the same seed';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed;
    const once = async (seed) => {
      await w.newLandscape({ kind: 'generated', seed });
      W.quiet(w.water);
      w.water.setRain({ on: true, mmPerH: 50 });
      w.water.setInfiltration(6.8);
      await W.run(w.water, 3000);
      const [d, v] = await Promise.all([w.water.readDepth(), w.water.readVelocity()]);
      return { d, v };
    };
    const a = await once(11), b = await once(11), c = await once(12);
    const diff = (x, y) => { let n = 0; for (let k = 0; k < x.length; k++) if (x[k] !== y[k] && !(Number.isNaN(x[k]) && Number.isNaN(y[k]))) n++; return n; };
    let nan = 0, wet = 0;
    for (const x of a.d) { if (Number.isNaN(x)) nan++; if (x > 0.001) wet++; }
    if (nan) fail(`${nan} cells have no number for their depth`);
    if (wet < 1000) fail(`only ${wet} wet cells after the rain; nothing to compare`);
    const same = diff(a.d, b.d) + diff(a.v, b.v);
    if (same) fail(`same seed: ${same} values differ`);
    const other = diff(a.d, c.d);
    if (other < 1000) fail(`seeds 11 and 12 give nearly the same water (${other} cells differ)`);
    W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    return { wetCells: wet, sameSeedDifferences: same, otherSeedDifferences: other };
  });
}
