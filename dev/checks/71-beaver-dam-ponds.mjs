// A beaver dam ponds water to its crest (stage 3 part 2, decision 89). On a gentle test valley
// (1 % fall, a 100 m floor), a primary dam (Hafen et al. 2020's mean height, 1.33 m):
// 1. spans the valley floor and stops at its sides, every cell of it at its crest;
// 2. with no leakage and a spring upstream, ponds water to its crest and passes the spring's flow
//    over it (the surface just upstream at the crest plus a small weir head), and the pond reaches
//    about height / slope up the valley;
// 3. with leakage and a smaller spring, the pond falls below the crest and the stream still runs on
//    below the dam, through it;
// 4. the water balance closes throughout (leakage moves water, it neither makes nor loses any).
export const name = 'beavers: a dam ponds water to its crest';

const DAM_X = 150, SPRING_X = 40;
const SPRING_FULL_M3_PER_S = 0.5, SPRING_LOW_M3_PER_S = 0.05;
const FILL_STEPS = 60000, LEAK_STEPS = 40000, BATCH = 500;
const WEIR_MAX_M = 0.1;        // m, surface above the crest when the spring's flow goes over it (a weir head over ~100 m of crest is ~2 cm); chosen
const CREST_TOL_M = 0.01;      // m; chosen
const BALANCE_TOL = 1e-4;      // share of the water put in; chosen (float32 depths over 10^5 steps)
const LEAK_MULT = 10;          // leakage x this for part 3, so it shows within the run; chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js'), B = await import('/dev/lib/beaver-helpers.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue;
    await B.load(w);
    const water = w.water, beaver = w.beaver, N = B.SIZE, dt = water.dt, at = (i) => B.MID * N + i;
    W.quiet(water);
    // 1. The dam.
    const g0 = await w.terrain.readGround();
    const { dam, why } = await beaver.buildDam({ x: P.DAM_X, y: B.MID, leak: 0 });
    if (!dam) fail(`no dam at the test site: ${why}`);
    if (Math.abs(dam.fx - 1) > 1e-6) fail(`the dam does not face down the valley (flow direction ${dam.fx}, ${dam.fz})`);
    const cells = await beaver.readDamCells(), g1 = await w.terrain.readGround();
    const rows = [];
    let off = 0;
    for (let k = 0; k < N * N; k++) {
      if (cells[4 * k + 2] < 0) continue;
      rows.push(Math.floor(k / N));
      if (Math.abs(g1[k] - dam.crest) > 1e-3 || Math.abs(g1[k] - g0[k] - cells[4 * k]) > 1e-3) off++;
    }
    const lo = Math.min(...rows), hi = Math.max(...rows);
    if (rows.length < 2 * B.FLOOR_HALF + 1) fail(`the dam takes ${rows.length} cells, the floor is ${2 * B.FLOOR_HALF + 1} wide`);
    if (lo < B.MID - B.FLOOR_HALF - 1 || hi > B.MID + B.FLOOR_HALF + 1) fail(`the dam reaches rows ${lo}-${hi}, past the valley floor (${B.MID - B.FLOOR_HALF}-${B.MID + B.FLOOR_HALF})`);
    if (off) fail(`${off} dam cells are not at the crest or their material is not the ground they added`);
    // 2. Fill from a spring, no leakage.
    const spring = new Float32Array(N * N); spring[at(P.SPRING_X)] = P.SPRING_FULL_M3_PER_S;
    water.setSpringField(spring);
    const runSteps = async (n) => { for (let s = 0; s < n; s += P.BATCH) { water.step(P.BATCH); beaver.afterWater(P.BATCH * dt); await q.onSubmittedWorkDone(); } };
    await runSteps(P.FILL_STEPS - 4000);
    const t1 = await W.totals(water); await runSteps(4000); const t2 = await W.totals(water);
    const outRate = (t2.out - t1.out) / (4000 * dt);
    const { g, d } = await B.surface(w);
    const etaUp = g[at(P.DAM_X - 2)] + d[at(P.DAM_X - 2)];
    let pond = 0; for (let i = P.DAM_X - 1; i > P.SPRING_X; i--) { if (Math.abs(g[at(i)] + d[at(i)] - etaUp) < 0.03) pond++; else break; }   // flat water: within 3 cm of the surface just above the dam
    const pondExpect = dam.height / B.FALL / B.DX;
    if (etaUp < dam.crest - P.CREST_TOL_M || etaUp > dam.crest + P.WEIR_MAX_M) fail(`with no leakage the pond stands ${(etaUp - dam.crest).toFixed(3)} m from the crest`);
    if (Math.abs(outRate / P.SPRING_FULL_M3_PER_S - 1) > 0.05) fail(`the pond is not passing the spring's flow: ${outRate.toFixed(3)} m^3/s out for ${P.SPRING_FULL_M3_PER_S} in`);
    if (Math.abs(pond - pondExpect) > 3) fail(`the pond reaches ${pond} cells up the valley; height / slope is ${pondExpect.toFixed(1)}`);
    const bal = (t) => Math.abs(t.stored + t.out + t.infiltrated + t.evaporated - t.rainIn) / t.rainIn;
    if (bal(t2) > P.BALANCE_TOL) fail(`water balance off by ${bal(t2).toExponential(2)} of the water in, with the pond full`);
    // 3. Leakage on, a smaller spring.
    dam.leak = P.LEAK_MULT; beaver._writeSlots();
    spring[at(P.SPRING_X)] = P.SPRING_LOW_M3_PER_S; water.setSpringField(spring);
    await runSteps(P.LEAK_STEPS);
    const t3 = await W.totals(water); await runSteps(4000); const t4 = await W.totals(water);
    const leakOut = (t4.out - t3.out) / (4000 * dt);
    const s2 = await B.surface(w);
    const etaUp2 = s2.g[at(P.DAM_X - 2)] + s2.d[at(P.DAM_X - 2)], overCrest = s2.d[at(P.DAM_X)], below = s2.d[at(P.DAM_X + 2)];
    if (etaUp2 > dam.crest - 0.02) fail(`with leakage the pond still stands ${(etaUp2 - dam.crest).toFixed(3)} m from the crest`);
    if (overCrest > 1e-3) fail(`with leakage and the pond below its crest, ${overCrest.toFixed(4)} m of water is on the crest`);
    if (!(below > 1e-4) || !(leakOut > 0.2 * P.SPRING_LOW_M3_PER_S)) fail(`below the dam the stream does not run: ${below} m deep, ${leakOut.toFixed(4)} m^3/s out`);
    if (bal(t4) > P.BALANCE_TOL) fail(`water balance off by ${bal(t4).toExponential(2)} of the water in, with leakage`);
    beaver.resetDams(); W.restore(w);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return {
      dam: `${rows.length} cells, rows ${lo}-${hi}, crest ${dam.height.toFixed(2)} m above the stream`,
      noLeak: `pond ${(etaUp - dam.crest).toFixed(3)} m over the crest, ${pond} cells long (height / slope ${pondExpect.toFixed(1)}), ${outRate.toFixed(3)} of ${P.SPRING_FULL_M3_PER_S} m^3/s out`,
      leak: `pond ${(dam.crest - etaUp2).toFixed(3)} m under the crest, ${overCrest.toExponential(1)} m on the crest, ${leakOut.toFixed(4)} m^3/s out for ${P.SPRING_LOW_M3_PER_S} in`,
      balance: [bal(t2), bal(t4)].map((v) => v.toExponential(2)),
    };
  }, { DAM_X, SPRING_X, SPRING_FULL_M3_PER_S, SPRING_LOW_M3_PER_S, FILL_STEPS, LEAK_STEPS, BATCH, WEIR_MAX_M, CREST_TOL_M, BALANCE_TOL, LEAK_MULT });
}
