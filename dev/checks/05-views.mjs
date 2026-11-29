// Orbit and plan views: the plan view looks straight down with north up and
// shows the whole watershed; the 3D view shows its centre. The V key and the
// number keys switch view and tool.
export const name = 'orbit and plan views, keys';

export async function run(page) {
  const out = await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, v = w.view, L = w.terrain.extent;
    const V3 = w.terrain.u.rayOrigin.value.constructor;
    const keepMode = v.mode;

    w.setView('plan');
    const cam = v.camera;
    if (!cam.isOrthographicCamera) fail('plan view is not orthographic');
    const dir = cam.getWorldDirection(new V3());
    if (Math.abs(dir.y + 1) > 1e-6) fail(`plan view does not look straight down: ${dir.toArray()}`);
    cam.updateMatrixWorld();
    const corners = [[0, 0], [L, 0], [0, L], [L, L]].map(([x, z]) => new V3(x, 100, z).project(cam));
    let span = 0;
    for (const c of corners) {
      if (Math.abs(c.x) > 1 || Math.abs(c.y) > 1) fail(`plan view cuts off a corner: ndc ${c.x.toFixed(3)}, ${c.y.toFixed(3)}`);
      span = Math.max(span, Math.abs(c.x), Math.abs(c.y));
    }
    if (span < 0.9) fail(`plan view leaves the watershed small (largest corner at ${span.toFixed(2)})`);
    const north = new V3(L / 2, 100, 0).project(cam);
    if (!(north.y > 0.9)) fail(`north edge is not at the top (ndc y ${north.y.toFixed(2)})`);

    w.setView('orbit');
    if (!v.camera.isPerspectiveCamera) fail('3D view is not perspective');
    v.camera.updateMatrixWorld();
    const c = new V3(L / 2, 300, L / 2).project(v.camera);
    if (Math.abs(c.x) > 0.5 || Math.abs(c.y) > 0.5) fail(`3D view does not show the centre (ndc ${c.x.toFixed(2)}, ${c.y.toFixed(2)})`);
    if (!v.orbitControls.enabled || v.planControls.enabled) fail('3D view: wrong camera controls enabled');

    w.setView(keepMode);
    return { planCornerSpan: +span.toFixed(3), orbitCentreNdc: `${c.x.toFixed(3)}, ${c.y.toFixed(3)}` };
  });

  // Keys, through the real keyboard.
  await page.mouse.click(5, 5);
  const before = await page.evaluate(() => ({ mode: window.watershed.view.mode, tool: window.watershed.state.tool }));
  await page.keyboard.press('v');
  const afterV = await page.evaluate(() => window.watershed.view.mode);
  if (afterV === before.mode) throw new Error(`V did not switch the view (still ${afterV})`);
  await page.keyboard.press('v');
  await page.keyboard.press('2');
  const tool = await page.evaluate(() => window.watershed.state.tool);
  if (tool !== 'raise') throw new Error(`key 2 chose "${tool}", expected raise`);
  await page.keyboard.press('1');
  const after = await page.evaluate(() => ({ mode: window.watershed.view.mode, tool: window.watershed.state.tool }));
  if (after.mode !== before.mode || after.tool !== 'look') throw new Error(`keys did not put things back: ${JSON.stringify(after)}`);
  return out;
}
