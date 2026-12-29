// The water under the ground against USGS gauges (open item 13, part 3; decisions 80, 81). On a
// gauge's cut scene (dev/analysis/gauge-basins.mjs), with plants from NLCD acting, from the
// ground's steady state: a design rain sequence, the annual rainfall in storms of STORM_MM every
// STORM_EVERY_DAYS days, then a dry spell. The discharge is recorded as hourly means: everything the pipes
// carry over the basin's edge, out less in (the gauge's cell alone missed what passed beside it: 23 %
// of White Oak Run's storm flow with the channels of before decision 133); the cell's own is kept too, and the wetted stream network inside the basin every WET_EVERY_H hours. Reports the daily
// hydrograph, the final recession (daily k, the shape b of -dq/dt ~ q^b, TOPMODEL's m from 1/q
// against t), Eckhardt's base-flow index with two alphas, and how the wetted network contracts.
// With `rain`, a file of out/gauge-rain/ (tools/gauge_rain.py), the design storms are replaced by one winter's real
// rain, mm in each hour from local midnight, and the potential evapotranspiration of each day; the days are then
// the gauge's own calendar days, and tools/gauge_score.py scores the run and the gauge the same way.
// Three harmless changes measure the model's own noise: batch (water steps between the bucket's and the layer's
// updates, default BATCH), rainShiftH (the real rain that many hours later) and startLateH (the run starts that many
// hours into the spin-up).
// Not a check. The run plan comes from GAUGE_RUN, JSON: { site, label, form, m, n, mp, tdScale,
// petMmPerDay, spinDays, seqDays, dryDays, channel (default true), groundwater (the zone under the layer,
// decision 123; default the page's GROUNDWATER_ON), gwM (its mgw, m) and gwCPerH (C, 1/h; decision 127's fit),
// gwPattern (the layer's drainage pattern, G3; default the page's GROUNDWATER_PATTERN), grid (the scene drawn on
// a coarser grid, cells), interception, soilLaw (decision 150; default the page's; the leaves' values follow the
// month, winter from November to April), bucketMm (the soil's water at the start, mm; default field capacity) }, e.g.
//   GAUGE_RUN='{"site":"01628060","label":"exp"}' node dev/harness.mjs "gauge run" --dir=dev/analysis --gpu=nvidia --logon-guard=external
// Writes out/gauge-runs/<site>-<label>.json (git-ignored).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'gauge run';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STORM_MM = 18;            // mm a storm; chosen: with STORM_EVERY_DAYS, the annual rainfall (ANNUAL_RAINFALL_DEFAULT_MM, 1,100 mm) as 3 mm a day
const STORM_EVERY_DAYS = 6;     // days between storms; chosen
const STORM_MM_PER_H = 4.5;     // mm/h, so a storm lasts 4 h; chosen (a soaking dormant-season rain)
const WET_DEPTH_M = 0.01;       // m of water for a cell to count as wetted stream; chosen
const WET_EVERY_H = 6;          // hours between counts of the wetted network; chosen
const BATCH = 400;              // water steps between the bucket's and the layer's updates (100 s), as check 68
const SAMPLES = 10;             // samples of the flow at the basin's edge in a batch, one every 10 s; chosen (BATCH must be a multiple)

export async function run(page) {
  const plan = { label: 'run', spinDays: 12, seqDays: 24, dryDays: 14, tdScale: 1, ...JSON.parse(process.env.GAUGE_RUN || '{}') };
  if (!plan.site) throw new Error('GAUGE_RUN needs a site');
  // Real rain: { firstDay, spinDays, mm: [one an hour], petMmPerDay: [one a day] }.
  const real = plan.rain ? JSON.parse(fs.readFileSync(path.join(ROOT, 'out', 'gauge-rain', plan.rain), 'utf8')) : null;
  if (real) {
    if (real.site !== plan.site) throw new Error(`${plan.rain} is the rain of ${real.site}, not ${plan.site}`);
    if (real.mm.length !== 24 * real.petMmPerDay.length || ![...real.mm, ...real.petMmPerDay].every((v) => v >= 0)) throw new Error(`${plan.rain}: an hour of rain or a day of evapotranspiration is missing`);
    const h = plan.rainShiftH ?? 0;
    if (!Number.isInteger(h)) throw new Error('rainShiftH is a whole number of hours');
    real.mm = real.mm.map((_, i) => real.mm[i - h] ?? 0);
    plan.spinDays = real.spinDays; plan.seqDays = real.petMmPerDay.length - real.spinDays; plan.dryDays = 0;
  }
  const batch = plan.batch ?? BATCH;
  if (batch % SAMPLES || (plan.startLateH ?? 0) >= 24 * plan.spinDays) throw new Error('batch is a multiple of SAMPLES, startLateH within the spin-up');
  const r = await page.evaluate(async (P) => {
    const W = await import('/dev/lib/water-helpers.js');
    const { Fn, instancedArray, float } = await import('three/tsl');
    const w = window.watershed, C = w.constants, dev = w.renderer.backend.device;
    const url = `/out/gauge-scenes/${P.site}/scene.json`;
    if (P.groundwater !== undefined) w.setGroundwater(P.groundwater, { m: P.gwM ?? C.GROUNDWATER_M_M, cPerH: P.gwCPerH ?? C.GROUNDWATER_C_PER_H, pattern: P.gwPattern ?? C.GROUNDWATER_PATTERN });
    const cap0 = w.state.gridCap; if (P.grid) w.state.gridCap = P.grid;
    await w.newLandscape({ kind: 'scene', scene: url });
    w.state.gridCap = cap0;
    const meta = w.state.landscape.meta, N = w.terrain.size, dx = w.terrain.cellSize;
    const own = new Uint8Array(await (await fetch(new URL(meta.gauge.mask, new URL(url, location.href)))).arrayBuffer()); let mask = own;
    if (P.grid && P.grid !== N) throw new Error(`asked for a grid of ${P.grid}, drawn at ${N}`);
    const f = Math.round(Math.sqrt(mask.length)) / N;   // the basin's outline is on the scene's own grid
    if (f > 1) { const { downsampleClasses } = await import('/model/resample.js'); mask = downsampleClasses(mask, N * f, f); }
    if (mask.length !== N * N) throw new Error(`the basin's outline has ${mask.length} cells for a grid of ${N}`);
    let g = Math.floor(meta.gauge.cell[1] / f) * N + Math.floor(meta.gauge.cell[0] / f);
    let basinCells = 0; for (const v of mask) basinCells += v;
    const areaM2 = basinCells * dx * dx;
    // On a coarser grid than the scene's own, the gauge's cell can fall outside a basin whose outline has a corner
    // there: a coarse cell is what most of its fine cells are. Then the basin's cell that touches it (one of eight)
    // and lies nearest the gauge's own fine cell stands for it. With none, or on the scene's own grid, the guard
    // below stops the run. The flow over the basin's edge does not use this cell.
    const xy = (k) => [k % N, Math.floor(k / N)], gaugeCell = { onGrid: xy(g), used: xy(g), moved: false, basinKm2: areaM2 / 1e6, basinKm2OwnGrid: own.reduce((a, v) => a + v, 0) * (dx / f) ** 2 / 1e6, ownGrid: N * f };
    if (f > 1 && !mask[g]) {
      const [x, y] = xy(g), gx = (meta.gauge.cell[0] + 0.5) / f, gy = (meta.gauge.cell[1] + 0.5) / f; let best = Infinity;
      for (let j = Math.max(y - 1, 0); j <= Math.min(y + 1, N - 1); j++) for (let i = Math.max(x - 1, 0); i <= Math.min(x + 1, N - 1); i++) {
        const far = Math.hypot(i + 0.5 - gx, j + 0.5 - gy); if (mask[j * N + i] && far < best) { best = far; g = j * N + i; }
      }
      gaugeCell.used = xy(g); gaugeCell.moved = best < Infinity;
    }
    const water = w.water, eco = w.ecology, sub = w.subsurface;
    W.quiet(water); eco.setFeedbacks(true);
    water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H); water.setEvaporation(C.EVAPORATION_DEFAULT_MM_PER_DAY);
    if (P.petMmPerDay !== undefined) eco.u.pet.value = P.petMmPerDay * 1e-3 / 86400;
    sub.setTransmissivity({ form: P.form ?? 'exponential', m: P.m, n: P.n, mp: P.mp });
    eco.u.td.value = C.SUB_TD_S_PER_M * P.tdScale;
    eco.setWaterUse({ interception: P.interception, soilLaw: P.soilLaw });
    const use = { ...eco.waterUse };
    if ((P.interception !== undefined && use.interception !== P.interception) || (P.soilLaw !== undefined && use.soilLaw !== P.soilLaw)) throw new Error('the page did not take the water use asked for');
    eco.reset(); await eco.refreshWetness();
    if (P.bucketMm !== undefined) eco.setBucket(new Float32Array(N * N).fill(P.bucketMm * 1e-3));
    sub.startSteady(eco.env); water.reset();
    // W.quiet clears and freezes the channel inside the cell (for checks of the bare physics); the
    // gauge runs keep it, seeded from the steady start's base flow as a new landscape is (decision 112).
    // `channel: false` runs without it, as before part 5 of docs/PLAN-SUBGRID-CHANNEL.md.
    const live = P.channel !== false && !!w.channel;
    if (live) { w.channel.frozen = false; w.channel.seed(); }
    // The pipes over the basin's edge, both ways: each is a slot of the flow buffer with a weight a
    // component (+1 leaving the basin, -1 coming in), copied each hour by a small kernel and summed
    // here in double precision. The gauge cell's own eight outflows go first, for comparison.
    const { PIPES } = await import('/model/pipes.js'), { instanceIndex, dot } = await import('three/tsl');
    const at = (k, p) => 2 * k + (p.buf === 'A' ? 0 : 1), slots = new Map();
    const weigh = (k, p, v) => { const s = at(k, p); if (!slots.has(s)) slots.set(s, [0, 0, 0, 0]); slots.get(s)['xyzw'.indexOf(p.c)] += v; };
    for (let k = 0; k < N * N; k++) {
      if (!mask[k]) continue;
      const x = k % N, y = (k - x) / N;
      for (const p of PIPES) {
        const nx = x + p.ox, ny = y + p.oy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) throw new Error(`the basin of ${P.site} touches the map's edge at (${x}, ${y}): the water leaving there would not be counted`);
        const m = ny * N + nx; if (mask[m]) continue;
        weigh(k, p, 1); weigh(m, PIPES[p.opp], -1);
      }
    }
    if (!mask[g] || !slots.size) throw new Error(`the gauge's cell is not in its basin (${P.site}), or the basin has no edge`);
    const rows = [[2 * g, [1, 1, 1, 1]], [2 * g + 1, [1, 1, 1, 1]], ...slots];
    const slotOf = instancedArray(new Int32Array(rows.map((r) => r[0])), 'int'), weightOf = instancedArray(new Float32Array(rows.flatMap((r) => r[1])), 'vec4'), probe = instancedArray(rows.length, 'float');
    const copy = [water.flux, water.flux2].map((F) => Fn(() => { probe.element(instanceIndex).addAssign(dot(F.element(slotOf.element(instanceIndex)), weightOf.element(instanceIndex))); })().compute(rows.length));
    const clear = Fn(() => { probe.element(instanceIndex).assign(0); })().compute(rows.length);
    // The flow over the hour is the mean of SAMPLES a batch (spread through it, so not all just after the
    // ground's update), summed on the GPU, not one snapshot: the
    // flow at the edge swings by about a tenth from one moment to the next, and 24 snapshots a day left
    // about 1 % on the daily flows, enough to move the recession's b by 0.1.
    const hourlyCell = []; let samples = 0;
    const sample = () => { w.renderer.compute(copy[water.cur]); samples++; };
    const readQ = async () => {
      if (samples !== stepsPerHour * P.SAMPLES) throw new Error(`${samples} samples of the flow in the hour, not ${stepsPerHour * P.SAMPLES}`);
      const a = new Float32Array(await w.renderer.getArrayBufferAsync(probe.value));
      const n = samples; samples = 0; w.renderer.compute(clear);
      hourlyCell.push((a[0] + a[1]) / n);
      let s = 0; for (let r = 2; r < a.length; r++) s += a[r]; return s / n;   // m^3/s over the basin's edge, out less in
    };
    const hourly = [], wetted = [];
    // Where the water leaves the ground (G3), summed over the basin (m^3) at the end of the spin-up,
    // of the storm sequence and of the dry spell: the layer's exfiltration and the zone's own (its
    // seepage up through the layer).
    const sources = [];
    const snapSources = async (hour) => {
      const A = dx * dx, L = await sub.readLedger(), Z = sub.below ? await sub.below.readLedger() : null;
      let layer = 0, zone = 0;
      for (let k = 0; k < mask.length; k++) if (mask[k]) { layer += L[4 * k + 1]; if (Z) zone += Z[4 * k + 1]; }
      sources.push({ hour, layerM3: layer * A, zoneM3: zone * A });
    };
    // The basin's water, mm over it, since the start: for the balance of the scored days.
    const books = [];
    const snapBooks = async (day) => {
      const [surf, wl, b, el, d, ct] = await Promise.all([water.readDepthExact(), water.readLedger(), eco.readBucket(), eco.readLedger(), sub.readDeficit(), eco.readCaught()]);
      const s = { day, rain: 0, evaporated: 0, onLand: 0, bucket: 0, soilEt: 0, ground: 0, leafDried: 0, litterDried: 0, held: 0 };
      for (let k = 0; k < mask.length; k++) if (mask[k]) {
        s.rain += wl[4 * k]; s.evaporated += wl[4 * k + 2]; s.onLand += surf[k]; s.bucket += b[2 * k]; s.soilEt += el[4 * k + 1]; s.ground -= d[k];
        if (ct) { s.leafDried += ct.dried[2 * k]; s.litterDried += ct.dried[2 * k + 1]; s.held += ct.held[4 * k] + ct.held[4 * k + 1]; }
      }
      const rl = await sub.readLedger(); let back = 0; for (let k = 0; k < mask.length; k++) if (mask[k]) back += rl[4 * k + 1];
      s.rain -= back;   // the water's ledger counts what came out of the ground as it counts rain
      for (const k of Object.keys(s)) if (k !== 'day') s[k] *= 1000 / basinCells;
      books.push(s);
    };
    let kcMean = 0;   // the basin's mean crop coefficient: its demand over the bare Hamon
    { const { a, w: aw } = await eco.readCover(); for (let k = 0; k < mask.length; k++) if (mask[k]) { const c = [a[4 * k], a[4 * k + 1], a[4 * k + 2], a[4 * k + 3], aw[k]], bare = Math.max(1 - c.reduce((x, v) => x + v, 0), 0); kcMean += ((c[0] + c[1]) * C.ECO_KC_FOREST + c[2] * C.ECO_KC_MEADOW + c[3] * C.ECO_KC_RIPARIAN + c[4] * C.ECO_KC_WETLAND + bare * C.ECO_KC_BARE) / basinCells; } }
    const totalDays = P.spinDays + P.seqDays + P.dryDays, stepsPerHour = Math.round(3600 / water.dt / P.BATCH);
    const raining = (hour) => { const day = hour / 24; if (day >= P.spinDays + P.seqDays) return false; const inCycle = hour % (P.STORM_EVERY_DAYS * 24); return inCycle < P.STORM_MM / P.STORM_MM_PER_H; };
    const t0 = performance.now(); w.renderer.compute(clear);
    for (let hour = 0; hour < totalDays * 24; hour++) {
      if (P.real && hour < (P.startLateH ?? 0)) { hourly.push(NaN); hourlyCell.push(NaN); continue; }
      if (P.real && hour % 24 === 0) eco.setLeafOn(P.leafOn[hour / 24]);
      if (P.real) { water.setRain({ on: P.real.mm[hour] > 0, mmPerH: P.real.mm[hour] }); eco.u.pet.value = P.real.petMmPerDay[Math.floor(hour / 24)] * 1e-3 / 86400; }
      else water.setRain({ on: raining(hour), mmPerH: P.STORM_MM_PER_H });
      for (let b = 0; b < stepsPerHour; b++) { for (let s = 0; s < P.SAMPLES; s++) { water.step(P.BATCH / P.SAMPLES); sample(); } eco.afterWater(P.BATCH * water.dt, 0); sub.afterWater(P.BATCH * water.dt); }
      hourly.push(await readQ());
      if (hour % P.WET_EVERY_H === 0) {
        // In a channel cell the water stands in the channel first (model/water.js): its depth there is
        // d dx / w below bankfull and the bed's depth plus the rest above, not the cell's mean d.
        const d = await water.readDepth(), f = live ? await w.channel.readField() : null; let n = 0, n1 = 0;
        for (let k = 0; k < d.length; k++) if (mask[k]) {
          let h = d[k];
          if (f && f.on[k] && f.width[k] > 0) { const full = f.width[k] * f.bedDepth[k] / dx; h = h <= full ? h * dx / f.width[k] : f.bedDepth[k] + h - full; }
          if (h > P.WET_DEPTH_M) n++; if (h > 0.001) n1++;
        }
        wetted.push({ hour, cells: n, cells1mm: n1 });
      }
      if (hour % 24 === 23) await dev.queue.onSubmittedWorkDone();
      if (hour + 1 === P.spinDays * 24 || hour + 1 === (P.spinDays + P.seqDays) * 24 || hour + 1 === totalDays * 24) { await snapSources(hour + 1); if (P.real) await snapBooks((hour + 1) / 24); }
    }
    const u = await sub.readout();
    const zoneBuilt = !!sub.below;
    let chanCells = 0; if (w.channel) { const f = await w.channel.readField(); for (let k = 0; k < mask.length; k++) if (mask[k] && f.on[k]) chanCells++; }
    for (const b of [slotOf, weightOf, probe]) b.value.dispose?.();
    eco.setWaterUse(); W.restore(w);
    w.setGroundwater(C.GROUNDWATER_ON);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { zoneBuilt, hourly, hourlyCell, wetted, areaM2, basinCells, wallS: (performance.now() - t0) / 1000, under: u, N, chanCells, sources, books, use, cellM: dx, kcMean, gaugeCell };
  }, { ...plan, real, leafOn: real ? real.petMmPerDay.map((_, d) => { const m = new Date(Date.parse(`${real.firstDay}T00:00Z`) + d * 864e5).getUTCMonth() + 1; return m >= 5 && m <= 10; }) : null, STORM_MM, STORM_EVERY_DAYS, STORM_MM_PER_H, WET_DEPTH_M, WET_EVERY_H, BATCH: batch, SAMPLES });

  // Daily means, as the gauges report, in m^3/s and mm/day over the basin.
  const days = [];
  for (let d = 0; d * 24 < r.hourly.length; d++) { const h = r.hourly.slice(d * 24, d * 24 + 24); days.push(h.reduce((a, b) => a + b, 0) / h.length); }
  const mmDay = (q) => q * 86400 / r.areaM2 * 1000;
  if (real) {   // the days and the hours only: tools/gauge_score.py scores them as it scores the gauge
    const result = { plan, rain: { file: plan.rain, firstDay: real.firstDay, totalMm: +real.mm.slice(24 * real.spinDays).reduce((a, v) => a + v, 0).toFixed(1) }, groundwaterZone: r.zoneBuilt, basinKm2: +(r.areaM2 / 1e6).toFixed(3), grid: r.N, cellM: r.cellM, gaugeCell: r.gaugeCell, waterUse: r.use, kcMean: r.kcMean, hamonMm: +real.petMmPerDay.slice(real.spinDays).reduce((a, v) => a + v, 0).toFixed(1), books: r.books, wallMinutes: +(r.wallS / 60).toFixed(1), dailyMmPerDay: days.map((q) => +mmDay(q).toFixed(5)) };
    const out = path.join(ROOT, 'out', 'gauge-runs'); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, `${plan.site}-${plan.label}.json`), JSON.stringify({ ...result, hourly: r.hourly }, null, 1));
    return { file: `${plan.site}-${plan.label}.json`, wallMinutes: result.wallMinutes };   // no score and no flow in the log
  }
  const an = days.slice(plan.spinDays);                 // the sequence and the dry spell
  const dry = days.slice(plan.spinDays + plan.seqDays);   // the final recession
  // Daily k on the final recession, skipping the 2 days after the storm (as the gauges' analysis).
  const ks = []; for (let i = 2; i < dry.length - 1; i++) if (dry[i + 1] < dry[i] && dry[i + 1] > 0) ks.push(dry[i + 1] / dry[i]);
  const med = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };
  // b: -dq/dt ~ q^b, and m: 1/q against t, on the same days.
  const lsq = (x, y) => { const mx = x.reduce((a, b) => a + b, 0) / x.length, my = y.reduce((a, b) => a + b, 0) / y.length; let sxy = 0, sxx = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; } return sxy / sxx; };
  const X = [], Y = [], T = [], IQ = [];
  for (let i = 2; i < dry.length - 1; i++) if (dry[i + 1] < dry[i] && dry[i + 1] > 0) { const q0 = mmDay(dry[i]) / 1000, q1 = mmDay(dry[i + 1]) / 1000; X.push(Math.log((q0 + q1) / 2)); Y.push(Math.log(q0 - q1)); }
  for (let i = 2; i < dry.length; i++) if (dry[i] > 0) { T.push(i); IQ.push(1 / (mmDay(dry[i]) / 1000)); }
  const b = X.length > 2 ? lsq(X, Y) : NaN, mFit = IQ.length > 2 ? 1 / lsq(T, IQ) : NaN;
  // Eckhardt 2005, BFImax 0.80 (perennial streams, porous aquifers), alpha the model's own k and 0.98.
  const bfi = (q, a, B = 0.8) => { let bf = q[0] * B, sb = bf, sq = q[0]; for (let t = 1; t < q.length; t++) { bf = Math.min(((1 - B) * a * bf + (1 - a) * B * q[t]) / (1 - a * B), q[t]); sb += bf; sq += q[t]; } return sb / sq; };
  const kMed = med(ks);
  // The wetted network against discharge on the dry spell: length ~ Q^beta (Godsey and Kirchner 2014's form).
  const wd = r.wetted.filter((x) => x.hour >= (plan.spinDays + plan.seqDays + 2) * 24 && x.cells > 0);
  const wq = wd.map((x) => r.hourly[Math.min(x.hour, r.hourly.length - 1)]);
  const beta = wd.length > 2 && wq.every((q) => q > 0) ? lsq(wq.map(Math.log), wd.map((x) => Math.log(x.cells))) : NaN;
  const total = (v) => v.slice(plan.spinDays * 24).reduce((a, c) => a + c, 0);
  const result = {
    plan, gaugeCell: r.gaugeCell, gaugeCellShare: +(total(r.hourlyCell) / total(r.hourly)).toFixed(4),   // of the basin's flow after the spin-up, what the gauge's cell alone carries
    groundwaterZone: r.zoneBuilt, basinKm2: +(r.areaM2 / 1e6).toFixed(3), grid: r.N, wallMinutes: +(r.wallS / 60).toFixed(1),
    dailyMmPerDay: days.map((q) => +mmDay(q).toFixed(3)),
    meanMmPerDaySequence: +mmDay(an.slice(0, plan.seqDays).reduce((a, c) => a + c, 0) / plan.seqDays).toFixed(3),
    recession: { kMedian: +kMed.toFixed(3), kDays: ks.length, b: +b.toFixed(2), mFitMm: +(mFit * 1000).toFixed(2) },
    bfi: { alphaK: +bfi(an, kMed).toFixed(3), alpha098: +bfi(an, 0.98).toFixed(3) },
    wettedNetwork: { beta: +beta.toFixed(2), cellsAtDryStart: wd[0]?.cells, cellsAtEnd: wd.at(-1)?.cells, basinCells: r.basinCells, channelCellsAtEnd: r.chanCells },
    under: r.under,
    // Where the water left the ground in each period (mm over the basin): the layer's exfiltration,
    // the zone's own, and what passed the gauge.
    sources: r.sources.slice(1).map((e, n) => {
      const s0 = r.sources[n], mm = (v) => +(v / r.areaM2 * 1000).toFixed(2);
      const gauge = r.hourly.slice(s0.hour, e.hour).reduce((a, q) => a + q * 3600, 0);
      return { fromDay: s0.hour / 24, toDay: e.hour / 24, layerMm: mm(e.layerM3 - s0.layerM3), zoneMm: mm(e.zoneM3 - s0.zoneM3), gaugeMm: mm(gauge) };
    }),
  };
  const out = path.join(ROOT, 'out', 'gauge-runs'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${plan.site}-${plan.label}.json`), JSON.stringify({ ...result, hourly: r.hourly, hourlyCell: r.hourlyCell, wetted: r.wetted }, null, 1));
  return { ...result, dailyMmPerDay: result.dailyMmPerDay.slice(plan.spinDays).join(' ') };
}
