// The long-term routing after the ground changes from outside the model (decision 68, open item 6):
// 20 m raised across the main river (as a brush, undo or the grow script's diffusion can do), then
// one long-term step. Restarting the routing fill a little above the last one (the old way) leaves
// river cells as pits with no way out, which keep the river's sediment (the needles); after
// groundChanged() the fill restarts from the top and no cell is a pit. The old way must still make
// pits here, or the check no longer tests anything.
export const name = 'long term: no pits after the ground changes';

const RAISE_M = 20, RADIUS_CELLS = 12, MARGIN_CELLS = 100;   // chosen

export async function run(page) {
  return await page.evaluate(async ({ RAISE_M, RADIUS_CELLS, MARGIN_CELLS }) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, t = w.terrain, lt = w.longTerm, C = w.constants, q = w.renderer.backend.device.queue;
    const read = async (node) => new Float32Array(await w.renderer.getArrayBufferAsync(node.value));
    const N = t.size;
    const trial = async (fixed) => {
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      lt.reset(); lt.setStepYears(C.LT_DT_YEARS); lt.setErodibility({ kBr: C.LT_K_BR, kSed: C.LT_K_SED });
      lt.step(2); await q.onSubmittedWorkDone();
      const Q = await read(lt.qA);
      let best = -1; for (let y = MARGIN_CELLS; y < N - MARGIN_CELLS; y++) for (let x = MARGIN_CELLS; x < N - MARGIN_CELLS; x++) { const c = y * N + x; if (best < 0 || Q[c] > Q[best]) best = c; }
      const h = await t.readGround(), bx = best % N, by = Math.floor(best / N);
      for (let y = by - RADIUS_CELLS; y <= by + RADIUS_CELLS; y++) for (let x = bx - RADIUS_CELLS; x <= bx + RADIUS_CELLS; x++) if ((x - bx) ** 2 + (y - by) ** 2 <= RADIUS_CELLS ** 2) h[y * N + x] += RAISE_M;
      const soil0 = await t.readSoil();
      t.setHeights(h); t.setSoil(soil0);
      if (fixed) lt.groundChanged(); else lt.cold = true;
      lt.step(1); await q.onSubmittedWorkDone();
      const Wt = await read(lt.weights), soil = await t.readSoil();
      let pits = 0, gain = 0;
      for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) { const c = y * N + x; let s = 0; for (let k = 0; k < 8; k++) s += Wt[8 * c + k]; if (s < 0.5) pits++; gain = Math.max(gain, soil[c] - soil0[c]); }
      return { pits, gain, river: `(${bx}, ${by}), ${Q[best].toExponential(2)} m^3/yr` };
    };
    const old = await trial(false), now = await trial(true);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });   // put back the checks' start
    lt.reset();
    if (old.pits === 0) fail(`the old fill restart made no pits here (most soil gained ${old.gain.toFixed(2)} m): the check no longer tests the needles' cause`);
    if (now.pits > 0) fail(`${now.pits} cells are pits after groundChanged() (most soil gained in a step ${now.gain.toFixed(2)} m)`);
    return { raised: `${RAISE_M} m over ${RADIUS_CELLS} cells round the river at ${now.river}`, oldWay: `${old.pits} pits, up to ${old.gain.toFixed(2)} m of soil in one step`, groundChanged: `${now.pits} pits, up to ${now.gain.toFixed(2)} m of soil in one step` };
  }, { RAISE_M, RADIUS_CELLS, MARGIN_CELLS });
}
