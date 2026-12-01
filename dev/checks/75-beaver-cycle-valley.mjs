// The colony cycle on the gentle test valley, with the plants (stage 3 part 3, decisions 87, 91).
// Beavers are released on a forested floor fed by a spring, and the cycle runs a year at a time
// (2,600 water steps a year, about the app's pace at its defaults) for long enough to see them
// come, build, leave, and the pond drain:
// 1. a primary dam at the release; secondary dams, each below the last, no more than the complex
//    size drawn;
// 2. the colony leaves within 20 years; the dams it left that no colony took over lose height and
//    are gone within 1 / BEAVER_DECAY_PER_YR + 1 years;
// 3. the plants respond: the forest dies under the pond (tree cover there under 0.2 within two years
//    of flooding), and on the drained floor meadow and wetland plants come in before the trees;
// 4. how long the drained floor stays open (tree cover under half) is reported against Wright et
//    al. 2003's "over 70 years", not passed on it (decision 87: the source is qualitative), beside a
//    control: the same cells with no beavers;
// 5. the same seed tells the same story (a shorter run, twice);
// 6. a scene file keeps the beavers: colonies, dams and dam cells come back as saved.
export const name = 'beavers: a colony comes, builds, leaves, and the meadow follows';

const RELEASE_X = 150, SPRING_X = 30, SPRING_M3_PER_S = 5, STEPS_PER_YEAR = 2600, BATCH = 650;
const YEARS = 110, SEED = 11, SHORT_YEARS = 12;

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js'), Bh = await import('/dev/lib/beaver-helpers.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue;
    const N = Bh.SIZE, MID = Bh.MID, at = (i, j = MID) => j * N + i;
    // The valley under cove forest (food, and trees the pond can kill).
    const setup = async (seed) => {
      await Bh.load(w);
      const st = await w.ecology.readState();
      for (let k = 0; k < N * N; k++) { st.cover.set([1, 0, 0, 0], 4 * k); st.wetland[k] = 0; }
      w.ecology.setState(st); w.beaver.refresh();
      W.quiet(w.water);
      const spring = new Float32Array(N * N); spring[at(P.SPRING_X)] = P.SPRING_M3_PER_S; w.water.setSpringField(spring);
      w.beaver.seed(seed);
      return w.beaver;
    };
    const year = async (b) => {
      const dt = w.water.dt;
      for (let s = 0; s < P.STEPS_PER_YEAR; s += P.BATCH) { w.water.step(P.BATCH); b.afterWater(P.BATCH * dt); w.ecology.afterWater(P.BATCH * dt, P.BATCH / P.STEPS_PER_YEAR); await q.onSubmittedWorkDone(); }
      return b.advance(1);
    };
    const trees = (cov, cells) => { let t = 0; for (const k of cells) t += cov[4 * k] + cov[4 * k + 1] + cov[4 * k + 3]; return t / cells.length; };
    const open = (cov, wet, cells) => { let o = 0; for (const k of cells) o += cov[4 * k + 2] + wet[k]; return o / cells.length; };

    // The long run.
    let b = await setup(P.SEED);
    const rel = await b.release(P.RELEASE_X, MID);
    if (!rel.colony) fail(`no colony at the release: ${rel.why}`);
    const colony = rel.colony, primary = b.dams.find((d) => d.id === colony.dams[0]);
    if (!primary || primary.kind !== 'primary') fail('the released colony has no primary dam');
    const log = [], events = [];
    let pond = null, flooded = null, drained = null, openYears = null, treesUnderPond = null, firstOpen = null;
    for (let y = 1; y <= P.YEARS; y++) {
      const ev = await year(b); events.push(...ev);
      const [cov, d] = await Promise.all([w.ecology.readState(), w.water.readDepth()]);
      const standingAll = b.dams.filter((x) => x.standing);
      if (!pond && y >= 2) {
        // The pond: floor cells upstream of the primary dam under more than ECO_FLOOD_M of water.
        const cells = []; for (let j = MID - Bh.FLOOR_HALF; j <= MID + Bh.FLOOR_HALF; j++) for (let i = primary.x - 15; i < primary.x - 1; i++) if (d[at(i, j)] > C.ECO_FLOOD_M) cells.push(at(i, j));
        if (cells.length >= 10) { pond = cells; flooded = y; }
      }
      const tr = pond ? trees(cov.cover, pond) : null, op = pond ? open(cov.cover, cov.wetland, pond) : null;
      if (pond && y === flooded + 2) treesUnderPond = tr;
      const pondDammed = standingAll.some((x) => x.x >= primary.x - 1 && x.x <= primary.x + 1);
      if (pond && drained === null && !pondDammed && y > flooded) drained = y;
      if (drained !== null && firstOpen === null && y >= drained + 2) firstOpen = { trees: tr, open: op };
      if (drained !== null && openYears === null && tr > 0.5) openYears = y - drained;
      log.push({ y, colonies: b.colonies.filter((c) => c.active).length, dams: standingAll.length, trees: tr === null ? null : +tr.toFixed(2), open: op === null ? null : +op.toFixed(2) });
    }
    // 1. Dams.
    const mine = b.dams.filter((d) => d.colony === colony.id || colony.dams.includes(d.id));
    const secondaries = mine.filter((d) => d.kind === 'secondary');
    if (colony.dams.length > colony.target) fail(`the colony built ${colony.dams.length} dams, its complex was drawn as ${colony.target}`);
    for (const s of secondaries) if (!(s.x > primary.x)) fail(`secondary dam ${s.id} at x ${s.x} is not below the primary at ${primary.x}`);
    // 2. Leaving and decay.
    if (colony.active || !(colony.left - colony.arrived <= C.BEAVER_MAX_STAY_YR)) fail(`the colony is ${colony.active ? 'still there' : `gone after ${colony.left - colony.arrived} years`}`);
    const limit = Math.ceil(1 / C.BEAVER_DECAY_PER_YR) + 1;
    for (const d of b.dams.filter((x) => x.abandoned !== null && x.abandoned !== undefined && x.standing)) if (b.years - d.abandoned > limit) fail(`dam ${d.id} still stands ${b.years - d.abandoned} years untended`);
    const goneLate = events.filter((e) => e.what === 'gone').map((e) => e.year - (b.dams.find((x) => x.id === e.id)?.abandoned ?? e.year)).filter((v) => v > limit);
    if (goneLate.length) fail(`untended dams took ${goneLate.join(', ')} years to go (limit ${limit})`);
    // 3. Plants.
    if (!pond) fail('the dam never ponded water deeper than ECO_FLOOD_M');
    if (!(treesUnderPond < 0.2)) fail(`two years after flooding the trees under the pond still cover ${treesUnderPond}`);
    if (drained === null) fail(`the pond never drained in ${P.YEARS} years (${b.dams.filter((x) => x.standing).length} dams standing)`);
    if (firstOpen && !(firstOpen.open > firstOpen.trees)) fail(`two years after draining, trees (${firstOpen.trees.toFixed(2)}) cover more of the old pond than meadow and wetland (${firstOpen.open.toFixed(2)})`);
    const summary = {
      colony: `released at x ${colony.x}, stayed ${colony.left - colony.arrived} years, complex drawn ${colony.target}, built ${colony.dams.length} (${secondaries.length} secondary)`,
      colonies: `${b.colonies.length} in all (${b.colonies.filter((c) => c.how === 'dispersed').length} dispersed, ${b.colonies.filter((c) => c.reused).length} took over an old dam)`,
    };
    // The control: the same valley and cells with no beavers, as long as the pond stood plus ten years.
    const control = await (async () => {
      const bb = await setup(P.SEED);
      const span = Math.min(P.YEARS, drained - flooded + 10);
      for (let y = 1; y <= span; y++) await year(bb);
      const st = await w.ecology.readState();
      return { years: span, trees: trees(st.cover, pond), open: open(st.cover, st.wetland, pond) };
    })();
    // 5. Same seed, same story (shorter).
    const story = async () => { const bb = await setup(P.SEED + 1); await bb.release(P.RELEASE_X, MID); const ev = []; for (let y = 1; y <= P.SHORT_YEARS; y++) ev.push(...await year(bb)); return JSON.stringify({ ev, colonies: bb.colonies, dams: bb.dams.map((d) => [d.id, d.x, d.y, d.standing, +d.height.toFixed(4)]) }); };
    const s1 = await story(), s2 = await story();
    if (s1 !== s2) fail('the same seed told two different stories');
    // 6. A scene file keeps the beavers.
    const before = { colonies: JSON.stringify(w.beaver.colonies), dams: JSON.stringify(w.beaver.dams), cells: await w.beaver.readDamCells() };
    const zip = await w.makeZip(await w.sceneFiles());
    await w.openScene(zip instanceof Blob ? await zip.arrayBuffer() : zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength));
    const after = { colonies: JSON.stringify(w.beaver.colonies), dams: JSON.stringify(w.beaver.dams), cells: await w.beaver.readDamCells() };
    let cellsOff = 0; const offs = []; for (let k = 0; k < before.cells.length; k++) if (before.cells[k] !== after.cells[k]) { cellsOff++; if (offs.length < 6) offs.push([k >> 2, k & 3, before.cells[k], after.cells[k]]); }
    if (before.colonies !== after.colonies || before.dams !== after.dams || cellsOff) fail(`the scene file did not keep the beavers (${cellsOff} dam cell values differ: ${JSON.stringify(offs)}; colonies ${before.colonies === after.colonies}, dams ${before.dams === after.dams})`);
    w.beaver.resetDams(); W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const every = (k) => log.filter((r) => r.y % k === 0 || r.y <= 3).map((r) => `${r.y}: ${r.colonies} col, ${r.dams} dams, trees ${r.trees}, open ${r.open}`);
    return {
      ...summary,
      control: `no beavers, the same cells after ${control.years} years: trees ${control.trees.toFixed(2)}, meadow and wetland ${control.open.toFixed(2)}`,
      pond: `${pond.length} cells flooded in year ${flooded}; trees there ${treesUnderPond.toFixed(2)} two years on; drained in year ${drained}`,
      meadow: openYears === null ? `the old pond is still open after ${P.YEARS - drained} years (trees under half): Wright et al. 2003 say "over 70 years"` : `open ${openYears} years before trees took back half of it; Wright et al. 2003 say beaver meadows "can persist for over 70 years"`,
      firstOpen: firstOpen ? `two years after draining: trees ${firstOpen.trees.toFixed(2)}, meadow and wetland ${firstOpen.open.toFixed(2)}` : null,
      events: events.filter((e) => ['left', 'settled', 'gone', 'blowout', 'breach'].includes(e.what)).map((e) => `y${e.year} ${e.what} ${e.colony ?? e.id}`).join('; '),
      byYear: every(10),
    };
  }, { RELEASE_X, SPRING_X, SPRING_M3_PER_S, STEPS_PER_YEAR, BATCH, YEARS, SEED, SHORT_YEARS });
}
