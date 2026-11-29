// Disturbance removes cover and the ground grows back. On the test valley with settled cover:
// a patch of the south-facing slope is cut 1 m (as by a gully), a patch of the north-facing
// slope and a patch of the floodplain go under 1 m of water. Expected: the cut patch loses its
// ECO_LOSS share at once; the flooded forest dies back at its flood rate while the floodplain's
// wetland plants keep theirs; untouched ground does not change; then the cut patch fills in again
// (the surviving trees and meadow in the gaps first, the full stand within a century).
export const name = 'plants: disturbance removes cover and it grows back';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const E = await import('/dev/lib/eco-helpers.js');
    const w = window.watershed, C = w.constants;
    await E.load(w);
    const e = w.ecology, t = w.terrain, N = E.SIZE, MID = N / 2;
    const block = (j0, j1, i0, i1) => { const out = []; for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) out.push(j * N + i); return out; };
    const cut = block(MID - 45, MID - 35, 200, 260), drowned = block(MID + 35, MID + 45, 200, 260), wetFloor = block(MID - 5, MID + 5, 300, 360);
    const untouched = block(MID - 45, MID - 35, 330, 390);
    const before = await e.readCover();
    const total = (cv, cells) => E.means(cv.a, cv.w, cells);
    const change = new Float32Array(N * N); for (const i of cut) change[i] = -1;
    t.setChange(change);
    const depth = new Float32Array(N * N); for (const i of [...drowned, ...wetFloor]) depth[i] = 1;
    w.water.setDepth(depth);
    const FLOOD_YR = 0.2;
    e.grow(FLOOD_YR);
    const after = await e.readCover();
    const b = { cut: total(before, cut), drowned: total(before, drowned), wetFloor: total(before, wetFloor), untouched: total(before, untouched) };
    const a = { cut: total(after, cut), drowned: total(after, drowned), wetFloor: total(after, wetFloor), untouched: total(after, untouched) };
    const OAK = 1, COVE = 0, WET = 4;
    // Cut: the oak loses ECO_LOSS (90 %) once; in 0.2 years it barely regrows.
    const cutKept = a.cut[OAK] / b.cut[OAK];
    if (!(b.cut[OAK] > 0.8)) fail(`the cut patch should start as oak-pine: ${E.fmt(b.cut)}`);
    if (!(Math.abs(cutKept - (1 - C.ECO_LOSS[OAK])) < 0.03)) fail(`cut patch kept ${(cutKept * 100).toFixed(1)} % of its oak; expected ${((1 - C.ECO_LOSS[OAK]) * 100).toFixed(0)} %`);
    // Drowned forest: exp(-rate x years) of its cove left.
    const drownedKept = a.drowned[COVE] / b.drowned[COVE], expectKept = Math.exp(-C.ECO_FLOOD_LOSS_PER_YR[COVE] * FLOOD_YR);
    if (!(b.drowned[COVE] > 0.8)) fail(`the drowned patch should start as cove forest: ${E.fmt(b.drowned)}`);
    if (!(Math.abs(drownedKept - expectKept) < 0.03)) fail(`drowned forest kept ${(drownedKept * 100).toFixed(1)} % of its cover; expected ${(expectKept * 100).toFixed(1)} %`);
    // Wetland under water keeps its cover.
    if (!(b.wetFloor[WET] > 0.8 && a.wetFloor[WET] > 0.98 * b.wetFloor[WET])) fail(`flooded wetland should keep its cover: before ${E.fmt(b.wetFloor)}, after ${E.fmt(a.wetFloor)}`);
    // Untouched slope: no change.
    const drift = Math.max(...a.untouched.map((v, k) => Math.abs(v - b.untouched[k])));
    if (drift > 0.01) fail(`untouched slope changed by ${drift.toFixed(3)}`);
    // Recovery of the cut patch, water drained: meadow first, then forest.
    w.water.setDepth(new Float32Array(N * N));
    e.grow(5);
    const r5 = total(await e.readCover(), cut);
    e.grow(95);
    const r100 = total(await e.readCover(), cut);
    // The surviving tenth of the stand regrows and meadow fills the gaps (from bare ground meadow
    // leads instead: check 37).
    const tot5 = r5.reduce((p, q) => p + q, 0);
    if (!(r5[2] > 0.1 && tot5 > 0.4)) fail(`5 years after the cut, meadow should fill the gaps and the cover be coming back: ${E.fmt(r5)}`);
    if (!(r100[OAK] > 0.8 * b.cut[OAK])) fail(`100 years after the cut, the oak should be back: ${E.fmt(r100)}`);
    w.water.reset();
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return {
      cutPatch: `oak ${b.cut[OAK].toFixed(2)} -> ${a.cut[OAK].toFixed(2)} (kept ${(cutKept * 100).toFixed(1)} %, expected ${((1 - C.ECO_LOSS[OAK]) * 100).toFixed(0)} %)`,
      drownedForest: `cove ${b.drowned[COVE].toFixed(2)} -> ${a.drowned[COVE].toFixed(2)} after ${FLOOD_YR} yr under 1 m (expected ${(expectKept * 100).toFixed(1)} % kept)`,
      floodedWetland: `${b.wetFloor[WET].toFixed(3)} -> ${a.wetFloor[WET].toFixed(3)}`,
      untouchedDrift: drift.toExponential(1),
      cutPatchYear5: E.fmt(r5), cutPatchYear100: E.fmt(r100),
    };
  });
}
