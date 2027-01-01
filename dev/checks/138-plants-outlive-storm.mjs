// The plants' lasting wetness (open item 73; model/ecology.js, setLasting). The plants live 32.7 years in a
// default storm, so its six wet hours must not pass for wet decades. On the plant checks' test valley:
// 1. a default storm with the plants' years on their clock leaves the plants as the same years with no storm
//    would, off the ground the storm cut, buried or flooded; and with the lasting wetness off it does
//    not (so the check sees the fault it is about);
// 2. ground kept full for a season does change them: the mean has come 1 - exp(-days / ECO_LASTING_DAYS) of
//    the way, and the plants that follow are those that read the moment;
// 3. a forest under 1 m of water keeps its cover through 6 hours and loses exp(-rate x years of water)
//    in 30 days; under a beaver pond it drowns on the plants' own clock;
// 4. a saved scene brings its mean back bit for bit, also after the relaxed start it opens on has ended; one
//    saved without it starts from the ground's wetness.
export const name = "plants outlive a storm, and ground that stays wet still changes them";

const MAX_DIFF = 0.05;       // share of the cover that differs, and of cells whose leading community does (decision 150's margins)
const FAULT_MIN = 0.2;       // share that must differ with it off; chosen (45 % on Doyles River)
const SEASON_DAYS = 90, SEASON_MIN = 0.95;   // the plan's limit
const MM_PER_H = 30, HOURS = 6;              // the page's default storm (decision 144)

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js'), E = await import('/dev/lib/eco-helpers.js'), W2 = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, out = {}, N = E.SIZE, M = N * N;
    const cmp = (a, b, skip) => {
      let d = 0, f = 0, n = 0; const lead = (c, k) => { let v = c.w[k], i = 4; for (let j = 0; j < 4; j++) if (c.a[4 * k + j] > v) { v = c.a[4 * k + j]; i = j; } return i; };
      for (let k = 0; k < M; k++) { if (skip?.[k]) continue; n++; let s = Math.abs(a.w[k] - b.w[k]); for (let j = 0; j < 4; j++) s += Math.abs(a.a[4 * k + j] - b.a[4 * k + j]); d += s / 2; if (lead(a, k) !== lead(b, k)) f++; }
      return { diff: d / n, lead: f / n, n };
    };
    const pct = (r) => `${(100 * r.diff).toFixed(2)} % of the cover, ${(100 * r.lead).toFixed(2)} % of the leading communities`;
    const cells = (j0, j1, i0, i1) => { const o = []; for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) o.push(j * N + i); return o; };
    try {
      // 1. The storm, and the same years without it.
      const storm = async (on) => {
        await E.load(w); const { ecology: e, water, subsurface: sub, erosion: ero, terrain: t } = w, sec = 240 * water.dt;
        e.setLasting({ on }); if (e.lasting.on !== on) fail('the switch was not taken');
        const start = await e.readState(), z0 = await t.readChange(), deep = new Uint8Array(M); let years = 0;
        water.setRain({ on: true, mmPerH: P.MM_PER_H });
        const n = Math.round(P.HOURS * 3600 / sec);
        for (let b = 0; b < n; b++) { water.step(240); const y = ero.lifeYearsFor(sec); years += y; e.afterWater(sec, y); sub.afterWater(sec); if (b % 16 === 15) await q.onSubmittedWorkDone(); if (b % 90 === 89) { const d = await water.readDepth(); for (let k = 0; k < M; k++) if (d[k] > C.ECO_FLOOD_M) deep[k] = 1; } }
        water.setRain({ on: false });
        const after = await e.readCover(), z = await t.readChange(), df = await sub.readDeficit(); let full = 0;
        for (let k = 0; k < M; k++) { if (Math.abs(z[k] - z0[k]) > C.ECO_DISTURB_M) deep[k] = 1; if (df[k] < 0.005) full++; }
        await E.load(w); w.ecology.setLasting({ on }); w.ecology.setState(start); w.ecology.grow(years);
        return { years, full: full / M, touched: deep.reduce((p, v) => p + v, 0) / M, ...cmp(after, await w.ecology.readCover(), deep) };
      };
      const off = await storm(false), on = await storm(true);
      if (!(on.years > 30 && on.touched < 0.2)) fail(`the storm gave ${on.years} plant years and touched ${on.touched} of the cells`);
      if (!(off.diff > P.FAULT_MIN)) fail(`with the lasting wetness off the storm changes only ${pct(off)}: this ground does not show the fault`);
      if (!(on.diff <= P.MAX_DIFF && on.lead <= P.MAX_DIFF)) fail(`the storm changed ${pct(on)} over the same ${on.years.toFixed(1)} years without it`);
      out.storm = `${on.years.toFixed(1)} plant years in ${P.HOURS} h, ${(100 * on.full).toFixed(0)} % of the ground full: ${pct(on)} differ from the same years with no storm (off: ${pct(off)})`;

      // 2. A wet season: the ground full under the same plants, with no new start for the mean.
      await E.load(w); let e = w.ecology, sub = w.subsurface; e.setLasting({ on: true });
      const st = await e.readState(), dry = await e.readLasting(), hook = sub.afterStart;
      sub.afterStart = null; try { sub.reset(0); } finally { sub.afterStart = hook; }
      const pet = e.u.pet.value; e.u.pet.value = 0;   // the soil stays wet too: without rain it would dry on, and the mean would trail a moving mark
      try { for (let d = 0; d < P.SEASON_DAYS; d++) e.afterWater(86400, 0); } finally { e.u.pet.value = pet; }
      const wet = await e.readLasting(); e.grow(100, C.ECO_LT_STEP_YR); const mine = await e.readCover();
      e.settleWetness(); const moment = await e.readLasting();
      let gap0 = 0, gap = 0; for (let k = 0; k < M; k++) { gap0 += Math.abs(moment[2 * k] - dry[2 * k]); gap += Math.abs(moment[2 * k] - wet[2 * k]); }
      const way = 1 - gap / gap0, expect = 1 - Math.exp(-P.SEASON_DAYS / e.lasting.days);
      const bucket = await e.readBucket();
      const again = async (full) => { const b = new Float32Array(M); for (let k = 0; k < M; k++) b[k] = full ? bucket[2 * k] : st.bucket[2 * k]; if (!full) { await E.load(w); e = w.ecology; sub = w.subsurface; } e.setLasting({ on: false }); e.setState({ ...st, lasting: undefined, bucket: full ? bucket : st.bucket }); e.grow(100, C.ECO_LT_STEP_YR); return e.readCover(); };
      const reads = await again(true), never = await again(false), same = cmp(mine, reads), changed = cmp(mine, never);
      if (!(gap0 / M > 0.1)) fail(`filling the ground moves the wetness by only ${gap0 / M}`);
      if (!(way >= P.SEASON_MIN)) fail(`after ${P.SEASON_DAYS} days the mean has come ${(100 * way).toFixed(1)} % of the way (expected about ${(100 * expect).toFixed(1)} %)`);
      if (!(same.diff <= P.MAX_DIFF && same.lead <= P.MAX_DIFF)) fail(`after a wet season and 100 years the plants differ from those that read the moment: ${pct(same)}`);
      if (!(changed.diff > P.FAULT_MIN)) fail(`a wet season changed only ${pct(changed)}`);
      out.season = `after ${P.SEASON_DAYS} days of full ground the mean is ${(100 * way).toFixed(1)} % of the way; 100 years later ${pct(same)} differ from plants that read the moment, ${pct(changed)} from ground never wet`;

      // 3. Floods: hours are hours; behind a dam the plants' own clock.
      await E.load(w); e = w.ecology; e.setLasting({ on: true });
      const flood = cells(N / 2 + 35, N / 2 + 45, 200, 260), pond = cells(N / 2 + 35, N / 2 + 45, 300, 360), depth = new Float32Array(M); for (const k of [...flood, ...pond]) depth[k] = 1;
      w.water.setDepth(depth); const pa = w.beaver.pondAge.value; pa.array.fill(0); for (const k of pond) pa.array[2 * k] = 1; pa.needsUpdate = true;
      const trees = async (c) => { const v = await e.readCover(); return c.reduce((p, k) => p + v.a[4 * k] + v.a[4 * k + 1] + v.a[4 * k + 3], 0) / c.length; };
      const f0 = await trees(flood), p0 = await trees(pond), PLANT_YR = 0.2;
      e.afterWater(6 * 3600, PLANT_YR); const f6 = await trees(flood) / f0, p6 = await trees(pond) / p0;
      for (let h = 6; h < 720; h += 6) e.afterWater(6 * 3600, 1e-4); const f30 = await trees(flood) / f0;
      const e6 = Math.exp(-C.ECO_FLOOD_LOSS_PER_YR[0] * PLANT_YR), e30 = Math.exp(-C.ECO_FLOOD_LOSS_PER_YR[0] * 30 * 86400 / C.SECONDS_PER_YEAR);
      w.beaver.resetDams();
      if (!(f0 > 0.8 && p0 > 0.8)) fail(`the flooded patches should start as forest: ${f0}, ${p0}`);
      if (!(f6 > 0.99)) fail(`6 hours under 1 m took ${(100 * (1 - f6)).toFixed(1)} % of the forest`);
      if (!(f30 < 0.5 && Math.abs(f30 - e30) < 0.03)) fail(`30 days under 1 m left ${(100 * f30).toFixed(1)} % of the forest, expected ${(100 * e30).toFixed(1)}`);
      if (!(Math.abs(p6 - e6) < 0.03)) fail(`under a beaver pond ${PLANT_YR} plant years left ${(100 * p6).toFixed(1)} % of the forest, expected ${(100 * e6).toFixed(1)}`);
      out.flood = `under 1 m of water ${(100 * f6).toFixed(1)} % of the forest is left after 6 h and ${(100 * f30).toFixed(1)} % after 30 days (expected ${(100 * e30).toFixed(1)}); under a beaver pond ${(100 * p6).toFixed(1)} % after ${PLANT_YR} plant years (expected ${(100 * e6).toFixed(1)})`;

      // 4. The scene file. Opened where the switch is the page's own, so it is put on through the constructor's default.
      w.water.reset(); const keep = e.setLasting; e.constructor.prototype.setLasting = function (o = {}) { return keep.call(this, { on: true, ...o }); };
      try {
        await w.newLandscape({ kind: 'generated', seed: 4 }); e = w.ecology; e.setLasting({}); w.setRain(true);
        for (let b = 0; b < 40; b++) { w.water.step(240); e.afterWater(240 * w.water.dt, 0.01); w.subsurface.afterWater(240 * w.water.dt); } w.setRain(false); await q.onSubmittedWorkDone();
        const a = await e.readLasting(), files = await w.sceneFiles(), blob = await w.makeZip(files);
        if (!files.some((f) => f.name === 'plant-wetness.f32')) fail('the scene file has no lasting wetness');
        const open = async (b) => { await w.newLandscape({ kind: 'flat' }); await w.openScene(await b.arrayBuffer()); for (let k = 0; k < 1e5 && !w.subsurface.relaxTick(200); k++) await q.onSubmittedWorkDone(); return w.ecology.readLasting(); };
        const b = await open(blob); let d = 0; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) d++; if (d || a.length !== b.length) fail(`${d} values of the lasting wetness differ after saving and opening`);
        const old = files.filter((f) => f.name !== 'plant-wetness.f32').map((f) => ({ ...f })), j = old.find((f) => f.name === 'scene.json'), sc = JSON.parse(j.data); delete sc.plants.lasting; j.data = JSON.stringify(sc);
        const c = await open(await w.makeZip(old)); w.ecology.settleWetness(); const now = await w.ecology.readLasting(); let o = 0; for (let k = 0; k < c.length; k++) if (c[k] !== now[k]) o++; if (o) fail(`a scene saved without it does not start from the ground's wetness (${o} values)`);
        out.scene = `${a.length / 2} cells' mean back bit for bit; a scene without it starts from its ground`;
      } finally { e.constructor.prototype.setLasting = keep; }
    } finally {
      w.subsurface.relaxing = null; w.ecology.setLasting(); W2.restore(w); await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
    return out;
  }, { MAX_DIFF, FAULT_MIN, SEASON_DAYS, SEASON_MIN, MM_PER_H, HOURS });
}
