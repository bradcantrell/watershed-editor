// Water under the ground is conserved (open item 13, part 1): on the generated hills, with recharge
// for a day and a half and then none for as long again, what the saturated layer holds equals
// the recharge less what came out of the ground (exfiltration), leaked to the bedrock and left
// through the open edges, to float rounding. No cell goes below empty or above its soil's room.
export const name = 'water under the ground is conserved';

const RECHARGE_MM_PER_H = 2;          // chosen: enough to fill hollows and come out at slope feet
const WET_S = 1.5 * 86400, DRY_S = 1.5 * 86400, CHUNK_S = 6 * 3600;   // chosen
const LEAK_MM_PER_DAY = 0.5;          // chosen, for the test only
const TOLERANCE = 1e-5;               // relative to the recharge; chosen (float32 stores, compensated ledger)

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const t = w.terrain, sub = w.subsurface, A = t.cellSize ** 2;
    if (!sub) fail('no subsurface model on the page');
    sub.reset(); sub.setLeak(P.LEAK_MM_PER_DAY);   // the model has none by default; on here so the path is tested
    sub.setRecharge(P.RECHARGE_MM_PER_H * 1e-3 / 3600);
    let steps = 0;
    for (let s = 0; s < P.WET_S; s += P.CHUNK_S) { sub.step(P.CHUNK_S); steps++; }
    sub.setRecharge(0);
    for (let s = 0; s < P.DRY_S; s += P.CHUNK_S) { sub.step(P.CHUNK_S); steps++; }
    const [S, lg, soil] = await Promise.all([sub.readStore(), sub.readLedger(), t.readSoil()]);
    sub.reset(); sub.setLeak();
    let stored = 0, rech = 0, exf = 0, leak = 0, out = 0, bad = 0, neg = 0, over = 0, full = 0;
    for (let k = 0; k < S.length; k++) {
      if (!Number.isFinite(S[k])) bad++;
      if (S[k] < 0) neg++;
      const room = Math.max(soil[k], 0) * C.SUB_DRAINABLE_POROSITY;
      if (S[k] > room * (1 + 1e-5) + 1e-9) over++;
      if (room > 0 && S[k] >= room * 0.999) full++;
      stored += S[k]; rech += lg[4 * k]; exf += lg[4 * k + 1]; leak += lg[4 * k + 2]; out += lg[4 * k + 3];
    }
    if (bad) fail(`${bad} cells have no number`);
    if (neg) fail(`${neg} cells hold less than nothing`);
    if (over) fail(`${over} cells hold more than their soil has room for`);
    const exact = P.RECHARGE_MM_PER_H * 1e-3 / 3600 * P.WET_S * S.length;
    if (!(exf > 0) || !(leak > 0) || !(out > 0)) fail(`a path did nothing (came out ${exf}, leaked ${leak}, left ${out})`);
    const led = (rech - exact) / exact, resid = (rech - stored - exf - leak - out) / rech;
    if (Math.abs(led) > P.TOLERANCE) fail(`the ledger's recharge is off by ${led.toExponential(2)} of the exact recharge`);
    if (Math.abs(resid) > P.TOLERANCE) fail(`the balance is off by ${resid.toExponential(2)} of the recharge`);
    const m3 = (v) => Math.round(v * A);
    return {
      steps: `${steps} steps of ${P.CHUNK_S / 3600} h (${Math.ceil(P.CHUNK_S / sub.maxStep)} sub-steps each)`,
      m3: `recharge ${m3(rech)}, held ${m3(stored)}, came out ${m3(exf)}, leaked ${m3(leak)}, left ${m3(out)}`,
      fullCells: `${(100 * full / S.length).toFixed(1)} % of cells saturated to the surface at the end`,
      residual: `${resid.toExponential(2)} of the recharge (ledger ${led.toExponential(2)})`,
    };
  }, { RECHARGE_MM_PER_H, LEAK_MM_PER_DAY, WET_S, DRY_S, CHUNK_S, TOLERANCE });
}
