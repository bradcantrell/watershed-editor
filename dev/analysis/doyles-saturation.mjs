// Where saturation starts on real ground, with the groundwater zone and without (decision 127, check
// 41's question on Doyles River). From Doyles River's start at 512 (with the zone its spun-up state;
// without, the relaxed steady start: the spun-up state is made with the zone and refused), a storm
// of RAIN_MM_PER_H for STORM_MIN, the plants acting on the water, erosion off. The cells split into
// five equal bands by topographic index, ln(a / tan b) (the plants' wetness index, ecology env.w);
// after each batch, the share of each band that is
//   closed: taking water slower than bare soil would (check 41's measure, water surface .x < 1), and
//   saturated: the water under the ground at the surface (the smaller of the stores' deficits, at
//   most SAT_M).
// Reports when each band is first half closed and half saturated, and both areas against time.
// Not a check. Run:
//   node dev/harness.mjs "doyles saturation" --dir=dev/analysis
export const name = 'doyles saturation';

const RAIN_MM_PER_H = 40;   // the storm of check 41; chosen there
const STORM_MIN = 600;      // min of storm: three times check 41's, as on its test valley the zone's slope closed at 242 min; chosen
const BATCH = 2000;         // water steps between the soil buckets' and the ground's updates (8 min 20 s, as check 41)
const SAT_M = 0.001;        // m; a deficit this small counts as saturated to the surface; chosen
const BANDS = 5;

export async function run(page) {
  const out = {};
  for (const zone of [true, false]) {
    const r = await page.evaluate(async (P) => {
      const w = window.watershed, C = w.constants, keepCap = w.state.gridCap, q = w.renderer.backend.device.queue;
      w.setGroundwater(P.zone); w.state.gridCap = 512;
      try {
        await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
        if (w.terrain.size !== 512) return { error: `Doyles opened at ${w.terrain.size}` };
        if (!!w.spun !== P.zone) return { error: `Doyles opened ${w.spun ? 'on' : 'without'} its spun-up state with the zone ${P.zone ? 'on' : 'off'}` };
        const water = w.water, eco = w.ecology, sub = w.subsurface, Z = sub.below, n = w.terrain.cellCount;
        w.erosion.setEnabled(false);
        water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
        const [, env] = await eco.readSuitability();
        const order = Array.from({ length: n }, (_, k) => k).sort((a, b) => env[4 * a + 3] - env[4 * b + 3]);
        const band = new Uint8Array(n), edges = [];
        for (let b = 0; b < P.BANDS; b++) { const lo = Math.floor(b * n / P.BANDS), hi = Math.floor((b + 1) * n / P.BANDS); for (let k = lo; k < hi; k++) band[order[k]] = b; edges.push(env[4 * order[lo] + 3]); }
        const per = n / P.BANDS, rows = [], firstClosed = Array(P.BANDS).fill(null), firstSat = Array(P.BANDS).fill(null);
        const batches = Math.round(P.STORM_MIN * 60 / (P.BATCH * water.dt));
        for (let k = 0; k <= batches; k++) {
          if (k > 0) { water.step(P.BATCH); eco.afterWater(P.BATCH * water.dt, 0); sub.afterWater(P.BATCH * water.dt); await q.onSubmittedWorkDone(); }
          const [sf, d1, d2] = await Promise.all([water.readSurface(), sub.readDeficit(), Z ? Z.readDeficit() : null]);
          const closed = Array(P.BANDS).fill(0), sat = Array(P.BANDS).fill(0);
          for (let i = 0; i < n; i++) {
            if (sf[4 * i] < 1) closed[band[i]]++;
            if (Math.min(d1[i], d2 ? d2[i] : Infinity) <= P.SAT_M) sat[band[i]]++;
          }
          const minutes = Math.round(k * P.BATCH * water.dt / 60);
          for (let b = 0; b < P.BANDS; b++) {
            if (firstClosed[b] === null && closed[b] >= per / 2) firstClosed[b] = minutes;
            if (firstSat[b] === null && sat[b] >= per / 2) firstSat[b] = minutes;
          }
          rows.push({ minutes, closed: closed.map((v) => v / per), sat: sat.map((v) => v / per) });
        }
        return { rows, firstClosed, firstSat, edges };
      } finally {
        w.water.setRain({ on: false });
        w.setGroundwater(C.GROUNDWATER_ON); w.state.gridCap = keepCap;
        await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
      }
    }, { zone, RAIN_MM_PER_H, STORM_MIN, BATCH, SAT_M, BANDS });
    if (r.error) throw new Error(r.error);
    const pc = (v) => `${Math.round(v * 100)}`;
    const t = (v) => (v === null ? 'not in the storm' : `${v} min`);
    out[zone ? 'zone' : 'no zone'] = {
      bands: `topographic index from ${r.edges.map((e) => e.toFixed(1)).join(' / ')} (lowest band first)`,
      halfClosed: r.firstClosed.map((v, b) => `band ${b + 1} ${t(v)}`).join(', '),
      halfSaturated: r.firstSat.map((v, b) => `band ${b + 1} ${t(v)}`).join(', '),
      closedPercent: r.rows.filter((_, k) => k % 6 === 0).map((x) => `${x.minutes}: ${x.closed.map(pc).join('/')}`).join('  '),
      saturatedPercent: r.rows.filter((_, k) => k % 6 === 0).map((x) => `${x.minutes}: ${x.sat.map(pc).join('/')}`).join('  '),
    };
  }
  return out;
}
