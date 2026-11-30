// Soil on the hills grown by erosion (decision 66, open item 21): they start with soil from a
// production steady state, h = h* ln(P0 / E), about 1.02 m, on every slope gentler than soil can
// stand. So their plants cover the slopes as on Doyles River: little bare ground. Loading Doyles
// after them puts back the usual soil rule (Doyles' soil and cover are as before).
export const name = 'grown hills: steady-state soil, slopes covered';

const MAX_BARE = 0.03;   // share of the ground with no plant cover on each grown seed; chosen (Doyles has about 0.01, seed 1, the steepest, about 0.027)

export async function run(page) {
  const r = await page.evaluate(async (MAX_BARE) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, t = w.terrain, C = w.constants;
    const look = async () => {
      const [soil, st] = await Promise.all([t.readSoil(), w.ecology.readState()]);
      const n = soil.length; let ms = 0, bare = 0;
      for (let i = 0; i < n; i++) { ms += soil[i]; let s = st.wetland[i]; for (let k = 0; k < 4; k++) s += st.cover[4 * i + k]; bare += Math.max(0, 1 - s); }
      return { soil: ms / n, bare: bare / n };
    };
    const out = {};
    if (Math.abs(C.SOIL_STEADY_THICKNESS_M - 1.02) > 0.01) fail(`the steady-state soil is ${C.SOIL_STEADY_THICKNESS_M} m`);
    for (const seed of [1, 2, 3, 4]) {
      await w.newLandscape({ kind: 'grown', seed });
      if (w.state.landscape.meta?.soilStart?.rule !== 'steady-state') fail(`grown seed ${seed} does not say its soil starts at steady state`);
      const g = await look();
      if (g.soil < 0.9) fail(`grown seed ${seed}: soil ${g.soil.toFixed(2)} m on average`);
      if (g.bare > MAX_BARE) fail(`grown seed ${seed}: ${(100 * g.bare).toFixed(1)} % bare`);
      out[`seed${seed}`] = `soil ${g.soil.toFixed(2)} m, ${(100 * g.bare).toFixed(1)} % bare`;
    }
    await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
    const d = await look();
    if (Math.abs(d.soil - 1.14) > 0.02) fail(`Doyles after the grown hills: soil ${d.soil.toFixed(3)} m, not the usual 1.14`);
    out.doyles = `soil ${d.soil.toFixed(2)} m, ${(100 * d.bare).toFixed(1)} % bare (the usual rule)`;
    return out;
  }, MAX_BARE);
  return r;
}
