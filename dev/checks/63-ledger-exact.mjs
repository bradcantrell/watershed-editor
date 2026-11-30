// The water ledger keeps count over a long run (decision 75, open item 12): on a tilted plane with
// rain on every cell, the rain the ledger counted after 8,000 steps (2,000 s at 50 mm/h on 10 km)
// matches the rain that fell, worked out exactly, to within LEDGER_TOL; before the ledger was
// flushed into a compensated total it was 4.4e-5 short. The model's own balance (what the depth
// updates keep) is reported against the exact rain too, and held to its separate limit.
export const name = 'water ledger exact over a long run';

const LEDGER_TOL = 1e-6;    // relative; the ledger against the exact rain; chosen (measured 1.3e-7)
const BALANCE_TOL = 1e-6;   // relative; rain minus stored, soaked in, evaporated and out, against the exact rain; chosen (measured 1.2e-8 with the compensated depth, decision 79; was 1e-4 for the float32 depth's 4e-5)

export async function run(page) {
  return await page.evaluate(async ({ LEDGER_TOL, BALANCE_TOL }) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed; await w.newLandscape({ kind: 'flat' });
    const t = w.terrain, water = w.water, N = t.size, dx = t.cellSize, L = t.extent;
    const bed = new Float32Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) bed[j * N + i] = 100 + 0.02 * (L - (j + 0.5) * dx);
    t.setHeights(bed); W.quiet(water); w.setWalls({ south: true }); water.setRain({ on: true, mmPerH: 50 });
    await W.run(water, 8000, 1000);
    const s = await W.totals(water), r = await water.readout();
    const truth = water.u.rain.value * 8000 * water.dt * L * L;
    W.restore(w); w.setWalls({});
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    const led = (s.rainIn - truth) / truth, shown = (r.rainIn - truth) / truth, bal = (truth - s.stored - s.infiltrated - s.evaporated - s.out) / truth;
    if (Math.abs(led) > LEDGER_TOL) fail(`the ledger's rain is off by ${led.toExponential(2)} of the rain that fell`);
    if (Math.abs(shown) > LEDGER_TOL) fail(`the readout's rain is off by ${shown.toExponential(2)}`);
    if (Math.abs(bal) > BALANCE_TOL) fail(`the water balance against the exact rain is off by ${bal.toExponential(2)}`);
    return { ledger: `${led.toExponential(2)} of the exact rain (readout ${shown.toExponential(2)})`, balance: `${bal.toExponential(2)} of the exact rain lost in the depth updates` };
  }, { LEDGER_TOL, BALANCE_TOL });
}
