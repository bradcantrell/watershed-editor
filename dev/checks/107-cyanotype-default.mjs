// The cyanotype is the page's look (Brad's pick, decision 125 stage C2):
// - opened plain (a second tab, as check 48), the page is in the cyanotype, its look toggle on
//   "cyanotype", the streams inked and drawn (on its own ground: put on before the landscape's
//   heights, the ink lay under them); ?look=colour opens it in the editor's own colours;
// - the toggle: "colour" puts the editor's colours on, "cyanotype" back;
// - under the look the other overlays keep their own colours: the soil overlay has hued pixels
//   (at least HUED_SHARE of the frame), where the cyanotype's water view has none to speak of;
// - the chrome's accent is the cyanotype's magenta (the sidebar's title).
export const name = 'the page opens in the cyanotype; colour by the toggle or ?look=colour; overlays keep their colours';
const W = 640, H = 360;          // px; chosen
const HUED_SHARE = 0.2;          // chosen
const INK_SHARE = 0.005;         // of the frame, the opened page's inked streams in 3D; chosen (as check 104)
const HUE_MIN = 40;              // of 255: a pixel's channels this far apart has a hue; chosen

export async function run(page) {
  const base = page.url().replace(/\?.*$/, '');
  const open = async (query) => {
    const tab = await page.context().newPage();
    try {
      await tab.goto(base + query);
      await tab.waitForFunction(() => window.watershedReady || window.watershedError, null, { timeout: 120000 });
      return await tab.evaluate(async ({ W, H, HUE_MIN, full }) => {
        if (window.watershedError) return { error: String(window.watershedError) };
        const w = window.watershed, v = w.view;
        const btn = (val) => document.querySelector(`.ctrl-toggles[data-group="look"] button[data-value="${val}"]`);
        const out = { look: w.state.mapLook, on: [...document.querySelectorAll('.ctrl-toggles[data-group="look"] button.tg-on')].map((b) => b.dataset.value), ink: !!v.inkMesh?.visible,
          accent: getComputedStyle(document.querySelector('#sidebar .title')).color };
        if (!full) return out;
        w.pause();
        // The ink drawn on the opened page's own ground (put on before the heights, it lay under them).
        { const a = await v.renderToPixels(W, H); v.inkMesh.visible = false; const b = await v.renderToPixels(W, H); v.inkMesh.visible = true;
          let n = 0; for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 30) n++; out.inkPx = n / (W * H); }
        const hued = async () => { const px = await v.renderToPixels(W, H); let n = 0; for (let k = 0; k < px.length; k += 4) if (Math.max(px[k], px[k + 1], px[k + 2]) - Math.min(px[k], px[k + 1], px[k + 2]) >= HUE_MIN) n++; return n / (W * H); };
        w.setView('plan');
        out.huedWater = await hued();
        v.setOverlay('soil');
        out.huedSoil = await hued();
        v.setOverlay('water');
        const settle = async (want) => { for (let t = 0; t < 100 && w.state.mapLook !== want; t++) await new Promise((r) => setTimeout(r, 50)); return w.state.mapLook; };
        btn('colour').click(); out.afterColour = await settle('');
        btn('cyanotype').click(); out.afterCyan = await settle('cyanotype');
        return out;
      }, { W, H, HUE_MIN, full: query === '' });
    } finally { await tab.close(); }
  };
  const plain = await open('');
  if (plain.error) throw new Error(`the page did not open: ${plain.error}`);
  const colour = await open('?look=colour');
  const problems = [];
  if (plain.look !== 'cyanotype' || plain.on.join() !== 'cyanotype') problems.push(`opened plain the look is "${plain.look}", the toggle on ${JSON.stringify(plain.on)}`);
  if (!plain.ink) problems.push('opened plain the streams are not inked');
  else if (!(plain.inkPx >= INK_SHARE)) problems.push(`opened plain the inked streams draw ${(100 * plain.inkPx).toFixed(2)} % of the frame (under the ground?)`);
  if (colour.look !== '' || colour.on.join() !== 'colour' || colour.ink) problems.push(`?look=colour opened in "${colour.look}" (toggle ${JSON.stringify(colour.on)}, ink ${colour.ink})`);
  if (plain.afterColour !== '' || plain.afterCyan !== 'cyanotype') problems.push(`the toggle went to "${plain.afterColour}" then "${plain.afterCyan}"`);
  if (!(plain.huedSoil >= HUED_SHARE)) problems.push(`under the cyanotype the soil overlay has ${(100 * plain.huedSoil).toFixed(0)} % hued pixels (its own colours wanted)`);
  if (!/232,\s*62,\s*160/.test(plain.accent)) problems.push(`the chrome's accent is ${plain.accent}, not the cyanotype's magenta`);
  if (problems.length) throw new Error(problems.join('; '));
  return {
    plain: `the cyanotype, toggle on ${plain.on}, streams inked (${(100 * plain.inkPx).toFixed(1)} % of the frame); accent ${plain.accent}`,
    colour: `?look=colour: the editor's colours, toggle on ${colour.on}`,
    overlays: `hued pixels: water view ${(100 * plain.huedWater).toFixed(0)} %, soil overlay ${(100 * plain.huedSoil).toFixed(0)} %`,
  };
}
