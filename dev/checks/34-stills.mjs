// Stills for print: a saved image is 4096 pixels wide whatever the window, in 3D and in the map
// view (where the scale bar and north arrow are drawn into it).
export const name = 'stills are 4096 pixels wide';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    w.setView('orbit');
    const a = await w.saveImage({ save: false });
    w.setView('plan');
    const b = await w.saveImage({ save: false });
    w.setView('orbit');
    for (const [k, r] of [['3d', a], ['map', b]]) {
      if (r.width !== 4096) fail(`${k} still is ${r.width} px wide, expected 4096`);
      if (!(r.bytes > 100000)) fail(`${k} still is only ${r.bytes} bytes`);
    }
    return { still3d: `${a.width} x ${a.height}, ${(a.bytes / 1e6).toFixed(1)} MB`, stillMap: `${b.width} x ${b.height}, ${(b.bytes / 1e6).toFixed(1)} MB` };
  });
}
