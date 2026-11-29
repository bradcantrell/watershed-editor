// Hills grown by erosion (decision 60): the seeds with a grown landscape load through the hills
// button's path, with relief in the 600-1,000 m range over 10 km, and they drain as shipped
// (conditioning them again changes nothing: they were conditioned when grown, and grown valleys
// need almost none). Other seeds still get the noise generator. And the app, opened without
// ?start=noise, opens on Doyles River with its plants from NLCD in July, offering grown seed
// START_GROWN_SEED under hills (decision 61; a second tab, so this page is untouched).
export const name = 'grown hills load, have their relief and drain';

const RELIEF_M = [600, 1000];

export async function run(page) {
  const opened = await page.context().newPage();
  let start;
  try {
    await opened.goto(page.url().replace(/\?.*$/, ''));
    await opened.waitForFunction(() => window.watershedReady || window.watershedError, null, { timeout: 120000 });
    start = await opened.evaluate(() => { const w = window.watershed; return { error: window.watershedError ? String(window.watershedError) : null, kind: w?.state.landscape.kind, title: w?.state.landscape.title, plantStart: w?.state.plantStart, season: w?.state.seasonDay, seed: w?.sidebar?.param?.('seed'), want: w?.constants.START_GROWN_SEED }; });
  } finally { await opened.close(); }
  if (start.error) throw new Error(`the app did not open: ${start.error}`);
  if (start.kind !== 'scene' || !/doyles/i.test(start.title)) throw new Error(`the app opened on ${start.kind} "${start.title}", not Doyles River`);
  if (start.plantStart !== 'nlcd') throw new Error(`the app's plants started "${start.plantStart}", not from NLCD`);
  if (start.season < 181 || start.season > 212) throw new Error(`the app opened on day ${start.season}, not in July`);
  if (start.seed !== start.want) throw new Error(`the sidebar's seed is ${start.seed}, not ${start.want} (the first grown single watershed)`);
  const result = await page.evaluate(async (RELIEF_M) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    const { conditionDem } = await import('/model/fill.js');
    const out = {};
    for (const seed of [1, 2, 3, 4]) {
      await w.newLandscape({ kind: 'grown', seed });
      if (w.state.landscape.kind !== 'grown' || !/grown by erosion/.test(w.state.landscape.title)) fail(`seed ${seed}: did not load as a grown landscape (${w.state.landscape.title})`);
      const t = w.terrain, h = await t.readHeights();
      let lo = Infinity, hi = -Infinity, bad = 0;
      for (const x of h) { if (!Number.isFinite(x)) bad++; lo = Math.min(lo, x); hi = Math.max(hi, x); }
      if (bad) fail(`seed ${seed}: ${bad} heights are not numbers`);
      const relief = hi - lo;
      if (relief < RELIEF_M[0] || relief > RELIEF_M[1]) fail(`seed ${seed}: relief ${relief.toFixed(0)} m, outside ${RELIEF_M[0]}-${RELIEF_M[1]} m`);
      const again = conditionDem(h.slice(), t.size, t.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
      if (again.changed) fail(`seed ${seed}: conditioning again changes ${again.changed} cells; it should drain as shipped`);
      out[`seed${seed}`] = `relief ${relief.toFixed(0)} m, drains as shipped`;
    }
    await w.newLandscape({ kind: 'generated', seed: 5 });
    if (w.state.landscape.kind !== 'generated') fail('seed 5 should fall back to the noise generator');
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return out;
  }, RELIEF_M);
  return { opensOn: `${start.title}, plants ${start.plantStart}, day ${start.season}; hills seed ${start.seed}`, ...result };
}
