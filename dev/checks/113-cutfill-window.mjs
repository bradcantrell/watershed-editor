// Cut and fill over a moving window (V2b of decision 125: over long runs the change since the start
// saturates the overlay). On Doyles River at 512, in the cyanotype on the map, ground years driven by
// hand (tickCutFill): band A cut 2 m early on, band B cut 2 m a window later;
// - with a window of WINDOW years, at the end the baseline is the ground after band A: band B shows
//   cut (magenta), band A shows nothing (its cut is older than the window); the baseline read back
//   says the same (the change since it: band A 0, band B -2 m);
// - with the window off (the page's meaning), band A shows cut again;
// - the 98th percentile is the window's (updateCutFillScale: 2 m of cut, not 4 of the run).
export const name = 'cut and fill over a moving window: the change since a baseline that many years ago';
const W = 960, H = 540;          // px; chosen
const WINDOW = 1000;             // years; chosen

export async function run(page) {
  const r = await page.evaluate(async ({ W, H, WINDOW }) => {
    const w = window.watershed, v = w.view, st = w.state, keep = { gridCap: st.gridCap, mode: v.mode, overlay: v.overlayName };
    const q = w.renderer.backend.device.queue;
    const out = {};
    st.gridCap = 512;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      await w.setMapLook('cyanotype');
      v.setCursorVisible(false);
      w.setView('plan'); v.setMapWidth(null, W / H);
      const N = w.terrain.size, Z = new Float32Array(N * N);
      const rows = (a, b) => { for (let j = Math.floor(N * a); j < Math.floor(N * b); j++) for (let i = 0; i < N; i++) Z[j * N + i] -= 2; };
      w.terrain.setChange(Z); await q.onSubmittedWorkDone();
      v.setOverlay('cutfill', { cutfillWindowYears: WINDOW, groundYears: 0 });
      rows(0.35, 0.4); w.terrain.setChange(Z); await q.onSubmittedWorkDone();          // band A
      for (const y of [250, 500, 750, 1000]) v.tickCutFill(y);
      rows(0.6, 0.65); w.terrain.setChange(Z); await q.onSubmittedWorkDone();          // band B
      v.tickCutFill(1250);
      await q.onSubmittedWorkDone();
      const z = await w.terrain.readChange(), base = await v.readCutFillBase();
      const cell = (fj) => Math.floor(N * fj) * N + Math.floor(N / 2);
      out.since = { A: z[cell(0.375)] - base[cell(0.375)], B: z[cell(0.625)] - base[cell(0.625)] };
      out.scale = await w.updateCutFillScale();
      // The frame: rows across band A and band B (the map's middle column), magenta or not.
      const magentaAt = (px, fy) => { const y = Math.floor(H * 0.5 + (fy - 0.5) * W); let n = 0; for (let x = W * 0.3; x < W * 0.7; x++) { const k = 4 * (y * W + Math.floor(x)); if (px[k] > 120 && px[k + 2] > 80 && px[k + 1] < 0.6 * px[k]) n++; } return n; };
      const on = await v.renderToPixels(W, H);
      out.on = { A: magentaAt(on, 0.375), B: magentaAt(on, 0.625) };
      v.setOverlay('cutfill', { cutfillWindowYears: 0 });
      await w.updateCutFillScale();
      const off = await v.renderToPixels(W, H);
      out.off = { A: magentaAt(off, 0.375), B: magentaAt(off, 0.625) };
    } finally {
      v.setOverlay(keep.overlay, { cutfillWindowYears: 0 });
      await w.setMapLook('');
      w.setView(keep.mode);
      v.setCursorVisible(st.tool !== 'look');
      st.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    out.after = { window: !!v.cfWindow, on: v.cfWindowOn.value };
    return out;
  }, { W, H, WINDOW });
  const problems = [];
  if (!(Math.abs(r.since.A) < 1e-3 && Math.abs(r.since.B + 2) < 1e-3)) problems.push(`the change since the baseline: band A ${r.since.A}, band B ${r.since.B} (0 and -2 wanted)`);
  if (!(Math.abs(r.scale - 2) < 0.05)) problems.push(`the window's scale is ${r.scale} m (2 wanted)`);
  if (!(r.on.B > 100 && r.on.A < 0.1 * r.on.B)) problems.push(`with the window: band A ${r.on.A} magenta px, band B ${r.on.B}`);
  if (!(r.off.A > 100)) problems.push(`with the window off band A shows ${r.off.A} magenta px`);
  if (r.after.window || r.after.on !== 0) problems.push(`the window was not taken off: ${JSON.stringify(r.after)}`);
  if (problems.length) throw new Error(problems.join('; '));
  return { since: `band A ${r.since.A.toFixed(3)} m, band B ${r.since.B.toFixed(3)} m; the window's scale ${r.scale.toFixed(2)} m`, pixels: `window on: A ${r.on.A}, B ${r.on.B} magenta px; off: A ${r.off.A}, B ${r.off.B}` };
}
