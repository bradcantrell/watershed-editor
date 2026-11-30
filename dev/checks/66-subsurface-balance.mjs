// Water under the ground is conserved (open item 13): on the generated hills, from a deficit of
// START_M everywhere, with recharge for half a day and then none for two and a half, the change
// in what the ground holds (the fall in its deficits) equals the recharge less what came out of
// the ground (exfiltration), leaked to deeper rock and left through the open edges, to float
// rounding. No deficit goes below 0 (wetter than saturated).
export const name = 'water under the ground is conserved';

const START_M = 0.02;                 // m of deficit to start; chosen
const RECHARGE_MM_PER_H = 2;          // chosen: enough to saturate hollows and come out at slope feet
const WET_S = 0.5 * 86400, DRY_S = 2.5 * 86400, CHUNK_S = 6 * 3600;   // chosen
const LEAK_MM_PER_DAY = 0.5;          // chosen, for the test only (the model has none by default)
const TOLERANCE = 1e-5;               // relative to the recharge; chosen (float32 deficits, compensated ledger)

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const t = w.terrain, sub = w.subsurface, A = t.cellSize ** 2, dev = w.renderer.backend.device;
    if (!sub) fail('no subsurface model on the page');
    sub.reset(P.START_M); sub.setLeak(P.LEAK_MM_PER_DAY);
    sub.setRecharge(P.RECHARGE_MM_PER_H * 1e-3 / 3600);
    let chunks = 0;
    for (let s = 0; s < P.WET_S; s += P.CHUNK_S) { sub.step(P.CHUNK_S); chunks++; await dev.queue.onSubmittedWorkDone(); }
    sub.setRecharge(0);
    for (let s = 0; s < P.DRY_S; s += P.CHUNK_S) { sub.step(P.CHUNK_S); chunks++; await dev.queue.onSubmittedWorkDone(); }
    const [d, lg] = await Promise.all([sub.readDeficit(), sub.readLedger()]);
    sub.setLeak(); sub.reset();
    let gained = 0, rech = 0, exf = 0, leak = 0, out = 0, bad = 0, neg = 0, sat = 0;
    for (let k = 0; k < d.length; k++) {
      if (!Number.isFinite(d[k])) bad++;
      if (d[k] < 0) neg++;
      if (d[k] === 0) sat++;   // exactly saturated (the kernel sets 0)
      gained += P.START_M - d[k]; rech += lg[4 * k]; exf += lg[4 * k + 1]; leak += lg[4 * k + 2]; out += lg[4 * k + 3];
    }
    if (bad) fail(`${bad} cells have no number`);
    if (neg) fail(`${neg} cells are wetter than saturated`);
    if (!(exf > 0) || !(leak > 0) || !(out > 0)) fail(`a path did nothing (came out ${exf}, leaked ${leak}, left ${out})`);
    const exact = P.RECHARGE_MM_PER_H * 1e-3 / 3600 * P.WET_S * d.length;
    const led = (rech - exact) / exact, resid = (rech - gained - exf - leak - out) / rech;
    if (Math.abs(led) > P.TOLERANCE) fail(`the ledger's recharge is off by ${led.toExponential(2)} of the exact recharge`);
    if (Math.abs(resid) > P.TOLERANCE) fail(`the balance is off by ${resid.toExponential(2)} of the recharge`);
    const m3 = (v) => Math.round(v * A);
    return {
      steps: `${chunks} steps of ${P.CHUNK_S / 3600} h (${Math.ceil(P.CHUNK_S / sub.maxStep)} sub-steps each)`,
      m3: `recharge ${m3(rech)}, held ${m3(gained)}, came out ${m3(exf)}, leaked ${m3(leak)}, left ${m3(out)}`,
      saturated: `${(100 * sat / d.length).toFixed(1)} % of cells saturated to the surface at the end`,
      residual: `${resid.toExponential(2)} of the recharge (ledger ${led.toExponential(2)})`,
    };
  }, { START_M, RECHARGE_MM_PER_H, WET_S, DRY_S, CHUNK_S, LEAK_MM_PER_DAY, TOLERANCE });
}
