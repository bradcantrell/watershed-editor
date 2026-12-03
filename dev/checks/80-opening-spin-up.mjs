// The opening landscape's streams are running at the first frame (2026-12-02): before it, the
// water runs undrawn on the ground's seepage alone for at most FILL_MS_GOVERNED (balanced), then
// the water clock starts at 0. Balanced power, 512 grid, Doyles River, no rain.
export const name = 'opening: the streams are filled before the first frame, the clock starts at 0';

const MIN_STORED_M3 = 5000;      // m^3 on the land at ready; chosen (about 15,000 after 1.5 s on the development workstation, 18,000 steady)
const MIN_WET_CELLS = 500;       // cells deeper than WET_M at ready; chosen (about 2,200; 3,100 steady)
const WET_M = 0.005;             // m; the water's shoreline fade starts at 5 mm (decision 79)
const MAX_FILL_MS = 2500;        // ms the spin-up may take; chosen (its cap is 1,500, and a chunk may run over)
const MAX_CLOCK_S = 120;         // s of water time on the clock at ready; chosen (it starts at 0 after the spin-up)

export async function run(page) {
  const base = page.url().replace(/\/index\.html.*$/, '');
  await page.goto(`${base}/index.html?power=balanced&grid=512`);
  await page.waitForFunction(() => window.watershedReady || window.watershedError || window.watershedNoGpu, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.watershedError || (window.watershedNoGpu ? 'no WebGPU' : null));
  if (err) throw new Error(`the app did not start: ${err}`);
  const r = await page.evaluate(async () => {
    const w = window.watershed, f = w.state.filled, clock = w.water.time;
    const d = await w.water.readDepth(); let s = 0, wet = 0;
    for (const v of d) { s += v; if (v > 0.005) wet++; }
    return { f: f && { ...f, landscape: undefined }, clock, stored: s * w.terrain.cellSize ** 2, wet, years: w.erosion.years, rain: w.water.settings.rainOn };
  });
  if (r.rain) throw new Error('the opening has rain on; this check is for the dry opening');
  if (!r.f) throw new Error('no spin-up ran (state.filled is not set)');
  if (!(r.f.ms <= MAX_FILL_MS)) throw new Error(`the spin-up took ${r.f.ms.toFixed(0)} ms (at most ${MAX_FILL_MS})`);
  if (!(r.clock <= MAX_CLOCK_S)) throw new Error(`the water clock read ${r.clock.toFixed(0)} s at ready (at most ${MAX_CLOCK_S}): the spin-up's time was not taken off`);
  if (!(r.stored >= MIN_STORED_M3)) throw new Error(`only ${r.stored.toFixed(0)} m3 on the land at ready (at least ${MIN_STORED_M3})`);
  if (!(r.wet >= MIN_WET_CELLS)) throw new Error(`only ${r.wet} cells deeper than ${WET_M * 1000} mm at ready (at least ${MIN_WET_CELLS})`);
  if (r.years !== 0) throw new Error(`the ground's clock read ${r.years} years after the spin-up (erosion should be off during it)`);
  return { spinUp: `${r.f.steps} steps, ${(r.f.waterS / 3600).toFixed(1)} h of water in ${r.f.ms.toFixed(0)} ms (${r.f.why})`, atReady: `${r.stored.toFixed(0)} m3 on the land, ${r.wet} cells over 5 mm, clock ${r.clock.toFixed(0)} s` };
}
