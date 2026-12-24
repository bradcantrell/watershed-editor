// No cell beside a channel is pumped dry against the water's level (decision 133; model/water.js's
// flux kernel). On Doyles River at 1024, from its spun-up state, RAIN_S of steady heavy rain, then
// one more step: no cell with water in it may send out all it held in the step while its largest
// outflow goes to a cell whose water stands higher. Before the change a plain pipe beside a channel
// took in a fifth of the channel's flow a step by de Almeida's mean, ran on against the level and
// emptied its cell every step, which then read up to dx / dt, 40 m/s (8 cells before decision 133's
// first part, 22 after it, none now).
export const name = 'no cell beside a channel is emptied against the water\'s level';

const RAIN_S = 3 * 3600;       // s of water; chosen (by then the fault had 8-22 cells)
const RAIN_MM_PER_H = 30;      // chosen, the page's own storm
const EMPTIED_SHARE = 0.999;   // of the water it held sent out in the step; chosen (the kernel's own limit, float32's rounding let through)
const MIN_WET_CHANNEL = 10000; // channel cells with water needed for the check to mean anything; chosen (about 70,000 found)

export async function run(page) {
  const r = await page.evaluate(async ({ RAIN_S, RAIN_MM_PER_H, EMPTIED_SHARE }) => {
    const w = window.watershed, C = w.constants, q = w.renderer.backend.device.queue, { PIPES } = await import('/model/pipes.js');
    const keep = w.state.gridCap, erosion = w.erosion.enabled, rain = { on: w.water.settings.rainOn, mmPerH: w.water.settings.rainMmPerH };
    try {
      w.state.gridCap = 1024; w.pause();
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      if (!w.spun) return { error: 'did not open on its spun-up state' };
      w.erosion.setEnabled(false); w.water.setRain({ on: true, mmPerH: RAIN_MM_PER_H });
      const water = w.water, dt = water.dt, B = 240, steps = Math.round(RAIN_S / dt);
      for (let s = 0, b = 0; s < steps; s += B, b++) { const n = Math.min(B, steps - s); water.step(n); w.ecology.afterWater(n * dt, 0); w.subsurface.afterWater(n * dt); if (b % 16 === 15) await q.onSubmittedWorkDone(); }
      const N = w.terrain.size, dx = w.terrain.cellSize, g = await w.terrain.readGround(), ch = await w.channel.readField(), d0 = await water.readDepth();
      water.step(1);
      const f = await water.readFlux(), v = await water.readVelocity();
      // The water's surface, a channel cell's by its channel's width up to bankfull (as model/water.js).
      const eta = (k) => { if (!ch.on[k]) return g[k] + d0[k]; const full = ch.width[k] * ch.bedDepth[k] / dx; return g[k] - ch.bedDepth[k] + (d0[k] <= full ? d0[k] * dx / ch.width[k] : ch.bedDepth[k] + d0[k] - full); };
      let wetChannel = 0, emptied = 0, fastest = 0; const bad = [];
      for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
        const k = y * N + x; if (!(d0[k] > C.WATER_VELOCITY_MIN_DEPTH_M)) continue;
        if (ch.on[k]) wetChannel++;
        const speed = Math.hypot(v[2 * k], v[2 * k + 1]); fastest = Math.max(fastest, speed);
        let sum = 0, most = 0, to = -1;
        for (let p = 0; p < 8; p++) { const o = f[8 * k + (PIPES[p].buf === 'A' ? 0 : 4) + 'xyzw'.indexOf(PIPES[p].c)]; sum += o; if (o > most) { most = o; to = k + PIPES[p].oy * N + PIPES[p].ox; } }
        if (sum * dt / (dx * dx) < EMPTIED_SHARE * d0[k]) continue;
        emptied++;
        if (eta(to) > eta(k)) bad.push({ x, y, up: eta(to) - eta(k), speed });
      }
      bad.sort((a, b) => b.speed - a.speed);
      return { wetChannel, emptied, fastest, n: bad.length, worst: bad[0] };
    } finally { w.water.setRain(rain); w.erosion.setEnabled(erosion); w.state.gridCap = keep; }
  }, { RAIN_S, RAIN_MM_PER_H, EMPTIED_SHARE });
  if (r.error) throw new Error(r.error);
  if (!(r.wetChannel >= MIN_WET_CHANNEL)) throw new Error(`only ${r.wetChannel} channel cells hold water: nothing to judge`);
  if (r.n) throw new Error(`${r.n} cells emptied in one step towards higher water, the fastest at (${r.worst.x}, ${r.worst.y}), ${r.worst.speed.toFixed(1)} m/s, ${r.worst.up.toFixed(2)} m uphill`);
  return { doyles: `${r.wetChannel} channel cells with water after ${RAIN_S / 3600} h of ${RAIN_MM_PER_H} mm/h; ${r.emptied} cells emptied in a step, none towards higher water; the fastest water ${r.fastest.toFixed(1)} m/s` };
}
