// The sidebar's "Long term" switch runs the landscape-evolution step from the page: frames advance
// the long-term clock and change the ground, the water stays still, and "Storms" goes back.
export const name = 'long-term mode runs from the page';

export async function run(page) {
  await page.click('[data-group="groundMode"] [data-value="longterm"]');
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, lt = w.longTerm, C = w.constants;
    if (w.state.groundMode !== 'longterm') fail('the switch did not select long term');
    const z0 = await w.terrain.readChange();
    for (let k = 0; k < 5; k++) w.frame(1 / 60);
    await w.renderer.backend.device.queue.onSubmittedWorkDone();
    const z1 = await w.terrain.readChange(), d = await w.water.readDepth();
    let changed = 0; for (let k = 0; k < z1.length; k++) if (z1[k] !== z0[k]) changed++;
    let wet = 0; for (const v of d) if (v > 0) wet++;
    if (!(lt.years === 5 * C.LT_DT_YEARS)) fail(`long-term clock ${lt.years} years after 5 frames, expected ${5 * C.LT_DT_YEARS}`);
    if (!(changed > 1000)) fail(`the ground changed in only ${changed} cells`);
    if (wet) fail(`${wet} cells have water in long-term mode`);
    document.querySelector('[data-group="groundMode"] [data-value="storm"]').click();
    if (w.state.groundMode !== 'storm') fail('could not switch back to storms');
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { years: 5 * C.LT_DT_YEARS, cellsChanged: changed };
  });
}
