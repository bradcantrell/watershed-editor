// Dams over the years (stage 3 part 2, decisions 87, 89):
// 1. The yearly chances of a breach and a blowout follow BRAT's classes of the 2-year flood's stream
//    power: none where dams persist (up to 1000 W/m), a breach a year in ten at the occasional
//    breach peak (1200), and blowouts rising through the occasional blowout peak (2000, 0.2 a
//    year) to every year from 2400.
// 2. The seeded random stream draws them at those rates over many years (within 4 standard errors).
// 3. Real dams on the test valley: the one at 2400 W/m blows out in its first year, the one at
//    900 W/m never goes, and the same seed gives the same events again.
// 4. An undo back to before a dam was built leaves no cell owned by it, and the ground and soil as
//    they were.
export const name = 'beavers: dams over the years';

const DRAWS = 200000;
const SIGMAS = 4;

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const B = await import('/dev/lib/beaver-helpers.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue;
    await B.load(w);
    const beaver = w.beaver, Beaver = beaver.constructor, N = B.SIZE;
    // 1. The odds.
    const want = [[900, 0, 0], [1000, 0, 0], [1200, 0.1, 0], [1600, 0.1, 0.2 / 3], [2000, 0.1, 0.2], [2400, 0.1, 1], [5000, 0.1, 1]];
    for (const [omega, br, bl] of want) {
      const o = Beaver.odds(omega);
      if (Math.abs(o.breach - br) > 1e-9 || Math.abs(o.blowout - bl) > 1e-9) fail(`at ${omega} W/m the odds are breach ${o.breach}, blowout ${o.blowout}; expected ${br}, ${bl}`);
    }
    // 2. The draws.
    beaver.seed(12345);
    const o = Beaver.odds(1600);
    let blow = 0, breach = 0;
    for (let k = 0; k < P.DRAWS; k++) { const r = beaver.random(); if (r < o.blowout) blow++; else if (r < o.blowout + o.breach) breach++; }
    const z = (n, p) => Math.abs(n / P.DRAWS - p) / Math.sqrt(p * (1 - p) / P.DRAWS);
    if (z(blow, o.blowout) > P.SIGMAS || z(breach, o.breach) > P.SIGMAS) fail(`the draws give blowouts ${(blow / P.DRAWS).toFixed(4)} (want ${o.blowout.toFixed(4)}), breaches ${(breach / P.DRAWS).toFixed(4)} (want ${o.breach})`);
    // 3. Real dams, two seeds the same.
    const story = async () => {
      await B.load(w);
      const b = w.beaver;
      const dams = [];
      for (const [x, omega] of [[100, 900], [150, 2400], [200, 1600]]) {
        const r = await b.buildDam({ x, y: B.MID });
        if (!r.dam) fail(`no dam at ${x}: ${r.why}`);
        r.dam.omega2 = omega; dams.push(r.dam);
      }
      b.seed(7);
      const events = await b.advance(30);
      return { events, standing: dams.map((d) => d.standing) };
    };
    const s1 = await story(), s2 = await story();
    if (JSON.stringify(s1) !== JSON.stringify(s2)) fail(`the same seed told two stories: ${JSON.stringify(s1)} and ${JSON.stringify(s2)}`);
    const ev = (id) => s1.events.filter((e) => e.id === id);
    if (ev(0).length || !s1.standing[0]) fail(`the dam at 900 W/m had events: ${JSON.stringify(ev(0))}`);
    if (!(ev(1).length === 1 && ev(1)[0].what === 'blowout' && ev(1)[0].year === 1)) fail(`the dam at 2400 W/m did not blow out in its first year: ${JSON.stringify(ev(1))}`);
    // 4. Undo back to before a dam.
    await B.load(w);
    const t = w.terrain, b = w.beaver;
    const [g0, soil0] = await Promise.all([t.readGround(), t.readSoil()]);
    t.saveUndo();
    const r = await b.buildDam({ x: 150, y: B.MID });
    if (!r.dam) fail(`no dam for the undo: ${r.why}`);
    t.undoLast(); b.afterGroundEdit();
    await q.onSubmittedWorkDone();
    const [g1, soil1, dc] = await Promise.all([t.readGround(), t.readSoil(), b.readDamCells()]);
    let owned = 0, gOff = 0, sOff = 0;
    for (let k = 0; k < N * N; k++) { if (dc[4 * k + 2] >= 0) owned++; if (Math.abs(g1[k] - g0[k]) > 1e-4) gOff++; if (Math.abs(soil1[k] - soil0[k]) > 1e-5) sOff++; }
    if (owned || gOff || sOff) fail(`after undo: ${owned} cells still the dam's, ${gOff} cells of ground and ${sOff} of soil not as before`);
    b.resetDams();
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return {
      draws: `at 1600 W/m, ${P.DRAWS} years: blowouts ${(blow / P.DRAWS).toFixed(4)} (odds ${o.blowout.toFixed(4)}), breaches ${(breach / P.DRAWS).toFixed(4)} (odds ${o.breach})`,
      story: s1.events.map((e) => `year ${e.year}: dam ${e.id} ${e.what}`).join('; '),
      standingAfter30Years: s1.standing,
    };
  }, { DRAWS, SIGMAS });
}
