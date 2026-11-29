// Hills grown by erosion (decision 60): the seeds with a grown landscape load through the hills
// button's path, with relief in the 600-1,000 m range over 10 km, and they drain as shipped
// (conditioning them again changes nothing: they were conditioned when grown, and grown valleys
// need almost none). Other seeds still get the noise generator. And the app, opened without
// ?start=noise, opens on grown seed START_GROWN_SEED (a second tab, so this page is untouched).
export const name = 'grown hills load, have their relief and drain';

const RELIEF_M = [600, 1000];

export async function run(page) {
  const opened = await page.context().newPage();
  let start;
  try {
    await opened.goto(page.url().replace(/\?.*$/, ''));
    await opened.waitForFunction(() => window.watershedReady || window.watershedError, null, { timeout: 120000 });
    start = await opened.evaluate(() => ({ error: window.watershedError ? String(window.watershedError) : null, kind: window.watershed?.state.landscape.kind, title: window.watershed?.state.landscape.title, seed: window.watershed?.sidebar?.param?.('seed'), want: window.watershed?.constants.START_GROWN_SEED }));
  } finally { await opened.close(); }
  if (start.error) throw new Error(`the app did not open: ${start.error}`);
  if (start.kind !== 'grown' || !start.title.includes(`seed ${start.want}`) || start.seed !== start.want) throw new Error(`the app opened on ${start.kind} "${start.title}", not grown seed ${start.want}`);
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
  return { opensOn: start.title, ...result };
}
