// Where beavers could build (stage 3 part 1, decision 87). On a test valley that falls east in four
// reaches, 3, 10, 18 and 25 % from upstream to downstream, with ridges 500 m either side (so the
// drainage area stays small and the floods do not hide the gradient rule):
// 1. The reach slope along the valley floor is each reach's gradient, and the drainage area grows
//    as the catchment does.
// 2. Every stream cell's code and suitability are what the rules give from its own slope, drainage
//    area and food (the gradient, BRAT's stream power classes from the USGS Blue Ridge equations,
//    the woody cover), recomputed here on the CPU.
// 3. The 3 % reach is a site, the 25 % reach too steep, and there is a reach whose floods would wash
//    a dam away.
// 4. With the trees cleared for 400 m either side of the floor along the 3 % reach's lower part,
//    no dam can be built there (no trees close by), and upstream still can.
// 5. The "beaver sites" overlay draws that map, with a legend.
export const name = 'beavers: where a dam could be built';

const SIZE = 512, DX = 10, MID = SIZE / 2;
const REACH_CELLS = 128, GRADIENTS = [0.03, 0.10, 0.18, 0.25];   // from the west (upstream) edge
const RIDGE_CELLS = 50, SIDE_SLOPE = 0.35;
const SLOPE_TOL = 0.002;     // m/m, reach slope in a reach's interior against its gradient; chosen
const AREA_TOL = 0.15;       // share, drainage area against the catchment upstream; chosen (the routing spreads flow over 8 neighbours)
const SUIT_TOL = 2e-3;       // suitability, kernel against the CPU (float32 powers and logs); chosen
const EDGE_TOL = 1e-3;       // share of a rule's threshold within which a code may differ (float32); chosen

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    const { SIZE, DX, MID, REACH_CELLS, GRADIENTS, RIDGE_CELLS, SIDE_SLOPE } = P;
    // Test ground: a V valley along row MID, its floor falling east by reach.
    const floor = new Float64Array(SIZE); floor[0] = 1000;
    for (let i = 1; i < SIZE; i++) floor[i] = floor[i - 1] - GRADIENTS[Math.min(3, Math.floor(i / REACH_CELLS))] * DX;
    const h = new Float32Array(SIZE * SIZE);
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
      const a = Math.abs(j - MID);
      h[j * SIZE + i] = floor[i] + SIDE_SLOPE * DX * (a <= RIDGE_CELLS ? a : 2 * RIDGE_CELLS - a);
    }
    await w.newLandscape({ kind: 'heights', data: { heights: h, size: SIZE, cellSize: DX, title: 'beaver test valley' } });
    const b = w.beaver;
    const { site, reach } = await b.readSiting();
    const at = (i) => MID * SIZE + i;

    // 1. Reach slope and drainage area along the floor.
    const reaches = [];
    for (let r = 0; r < 4; r++) {
      let worst = 0;
      for (let i = r * REACH_CELLS + 12; i < (r + 1) * REACH_CELLS - 12; i++) worst = Math.max(worst, Math.abs(reach[4 * at(i)] - GRADIENTS[r]));
      if (worst > P.SLOPE_TOL) fail(`reach ${r + 1} (${GRADIENTS[r] * 100} %): the reach slope is off its gradient by up to ${worst.toFixed(4)}`);
      reaches.push(worst);
    }
    const areaErr = [];
    for (const i of [100, 200, 300, 400]) {
      const expect = (2 * RIDGE_CELLS + 1) * (i + 1) * DX * DX, got = reach[4 * at(i) + 1];
      const e = Math.abs(got / expect - 1);
      if (e > P.AREA_TOL) fail(`drainage area at ${i * DX} m down the valley ${(got / 1e6).toFixed(3)} km^2, the catchment is ${(expect / 1e6).toFixed(3)} km^2`);
      areaErr.push(+e.toFixed(3));
    }

    // 2. Every stream cell against the rules, recomputed.
    const pl = (v, xs, ys) => { if (v <= xs[0]) return ys[0]; for (let k = 0; k < xs.length - 1; k++) if (v < xs[k + 1]) return ys[k] + (v - xs[k]) / (xs[k + 1] - xs[k]) * (ys[k + 1] - ys[k]); return ys[ys.length - 1]; };
    const usgs = (eq, a) => 10 ** (eq[0] + eq[1] * Math.log10(Math.max(a, 1) / C.M2_PER_MI2)) * C.M3S_PER_CFS;
    const rhoG = C.WATER_DENSITY_KG_PER_M3 * C.GRAVITY_M_PER_S2;
    const near = (v, t) => Math.abs(v - t) <= P.EDGE_TOL * Math.max(Math.abs(t), 1e-3);
    const counts = [0, 0, 0, 0, 0, 0];
    let checked = 0, codeOff = 0, suitOff = 0, firstOff = null;
    for (let k = 0; k < SIZE * SIZE; k++) {
      const s = Math.max(reach[4 * k], 0), a = reach[4 * k + 1], food = site[4 * k + 1];
      const code = Math.floor(site[4 * k]), suit = (site[4 * k] - code) / 0.99;
      counts[code]++;
      if (a < C.BEAVER_MIN_AREA_M2) { if (code !== 0 && !near(a, C.BEAVER_MIN_AREA_M2)) { codeOff++; firstOff ??= { k, why: 'not a stream', code }; } continue; }
      checked++;
      const w2 = usgs(C.BEAVER_Q2_EQ, a) * s * rhoG, wLow = usgs(C.BEAVER_LOWFLOW_EQ, a) * s * rhoG;
      const g0 = C.BEAVER_GRADIENT_OPTIMAL, g1 = C.BEAVER_GRADIENT_SPARSE, g2 = C.BEAVER_GRADIENT_MAX, gs = C.BEAVER_SUIT_AT_SPARSE;
      const grad = s <= g1 ? pl(s, [g0, g1], [1, gs]) : s <= g2 ? gs / 2 * (1 - (s - g1) / (g2 - g1)) : 0;
      const foodSuit = Math.min(1, Math.max(0, (food - C.BEAVER_FOOD_RANGE[0]) / (C.BEAVER_FOOD_RANGE[1] - C.BEAVER_FOOD_RANGE[0])));
      const build = pl(wLow, C.BEAVER_BASE_POWER_W, [1, 0.5, 0]), last = pl(w2, C.BEAVER_Q2_POWER_W, [1, 0.5, 0]);
      const want = grad <= 0 ? 2 : last <= 0 ? 4 : build <= 0 ? 5 : foodSuit <= 0 ? 3 : 1;
      const borderline = near(s, g2) || near(w2, C.BEAVER_Q2_POWER_W[2]) || near(wLow, C.BEAVER_BASE_POWER_W[2]) || near(food, C.BEAVER_FOOD_RANGE[0]);
      if (want !== code) { if (!borderline) { codeOff++; firstOff ??= { k, code, want, s, a, food, w2, wLow }; } continue; }
      if (code === 1 && Math.abs(suit - grad * foodSuit * build * last) > P.SUIT_TOL) { suitOff++; firstOff ??= { k, suit, want: grad * foodSuit * build * last }; }
    }
    if (checked < 300) fail(`only ${checked} stream cells: the valley tests nothing`);
    if (codeOff || suitOff) fail(`${codeOff} stream cells with the wrong code and ${suitOff} with the wrong suitability; first ${JSON.stringify(firstOff)}`);

    // 3. Each reach's verdict on the floor (interior cells, past the stream threshold).
    const floorCodes = GRADIENTS.map((g, r) => {
      const c = [0, 0, 0, 0, 0, 0];
      for (let i = r * REACH_CELLS + 12; i < (r + 1) * REACH_CELLS - 12; i++) c[Math.floor(site[4 * at(i)])]++;
      return c;
    });
    const SITE = 1, STEEP = 2, NO_FOOD = 3, FLOODS = 4;
    const reach1Sites = floorCodes[0][SITE], reach1Stream = floorCodes[0].reduce((x, y) => x + y) - floorCodes[0][0];
    if (reach1Stream < 20 || reach1Sites !== reach1Stream) fail(`the 3 % reach: ${reach1Sites} of ${reach1Stream} stream cells could take a dam, expected all (${floorCodes[0]})`);
    if (floorCodes[3][STEEP] !== REACH_CELLS - 24) fail(`the 25 % reach: ${floorCodes[3][STEEP]} of ${REACH_CELLS - 24} floor cells too steep (${floorCodes[3]})`);
    if (!floorCodes.some((c) => c[FLOODS] > 20)) fail(`no reach where floods would wash a dam away (${JSON.stringify(floorCodes)})`);

    // 4. Trees cleared on both banks of the 3 % reach's lower half: no food there, food upstream.
    const st = await w.ecology.readState();
    const i0 = 80, i1 = REACH_CELLS, half = 40;
    for (let j = MID - half; j <= MID + half; j++) for (let i = i0; i < i1 + 40; i++) {
      const k = j * SIZE + i; st.cover[4 * k] = 0; st.cover[4 * k + 1] = 0; st.cover[4 * k + 2] = 1; st.cover[4 * k + 3] = 0; st.wetland[k] = 0;
    }
    w.ecology.setState(st); b.refresh();
    const after = (await b.readSiting()).site;
    let cleared = 0, clearedNoFood = 0, upstreamSites = 0, upstream = 0;
    for (let i = i0 + 12; i < i1; i++) { cleared++; if (Math.floor(after[4 * at(i)]) === NO_FOOD) clearedNoFood++; }
    for (let i = 52; i < i0 - 12; i++) { if (reach[4 * at(i) + 1] < C.BEAVER_MIN_AREA_M2) continue; upstream++; if (Math.floor(after[4 * at(i)]) === SITE) upstreamSites++; }
    if (clearedNoFood !== cleared) fail(`trees cleared: ${clearedNoFood} of ${cleared} floor cells say no trees close by`);
    if (upstream < 1 || upstreamSites !== upstream) fail(`upstream of the clearing ${upstreamSites} of ${upstream} floor cells could still take a dam`);

    // 5. The overlay draws the siting map: the value the view reads is the code and suitability, cell
    // for cell, and the map has a legend.
    const v = w.view; w.setView('plan'); v.setOverlay('beavers'); v.render();
    await w.renderer.backend.device.queue.onSubmittedWorkDone();
    const od = new Float32Array(await w.renderer.getArrayBufferAsync(w.ecology.overlayData.value));
    let odOff = 0; for (let k = 0; k < SIZE * SIZE; k++) if (od[4 * k + 2] !== after[4 * k]) odOff++;
    const legend = v.mapLegend();
    v.setOverlay('water'); w.setView('orbit');
    if (odOff) fail(`the overlay's value differs from the siting map at ${odOff} cells`);
    if (!legend?.entries?.length || !/beaver/.test(legend.title)) fail(`the beaver overlay has no legend (${JSON.stringify(legend)})`);

    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const names = ['not a stream', 'site', 'too steep', 'no trees', 'floods', 'too much water'];
    return {
      reachSlopeWorst: reaches.map((v) => +v.toFixed(5)), areaError: areaErr, streamCellsChecked: checked,
      codes: Object.fromEntries(names.map((n, q) => [n, counts[q]])),
      floorByReach: floorCodes.map((c, r) => `${GRADIENTS[r] * 100} %: ${c.map((v, q) => v ? `${names[q]} ${v}` : null).filter(Boolean).join(', ')}`),
      floodPowerW: [100, 200, 300, 400].map((i) => Math.round(site[4 * at(i) + 2])),
      cleared: `${clearedNoFood} of ${cleared} no trees; upstream ${upstreamSites} of ${upstream} sites`,
    };
  }, { SIZE, DX, MID, REACH_CELLS, GRADIENTS, RIDGE_CELLS, SIDE_SLOPE, SLOPE_TOL, AREA_TOL, SUIT_TOL, EDGE_TOL });
}
