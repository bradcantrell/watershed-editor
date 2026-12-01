// Grass and reeds near the camera (decision 71, open item 10): tufts are drawn in the 3D view close
// to a meadow, and hidden in the map view, from far away, and when drawn plants are off (saver,
// phones); a close meadow view costs little more to draw (batched, this GPU).
export const name = 'grass and reeds near the camera';

const MAX_EXTRA_MS = 1.5;   // ms more a frame to draw a close meadow view with grass than without; chosen

export const timing = 'part';   // its frame-cost limit is not judged on a shared GPU (dev/harness.mjs)

export async function run(page, env = {}) {
  return await page.evaluate(async ({ MAX_EXTRA_MS, judgeTime }) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, v = w.view, q = w.renderer.backend.device.queue;
    await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
    const t = w.terrain, L = t.extent, hts = await t.readHeights();
    // A meadow cell (NLCD pasture) away from the edges.
    const st = await w.ecology.readState(); let best = -1, bestM = 0;
    for (let y = 200; y < t.size - 200; y += 7) for (let x = 200; x < t.size - 200; x += 7) { const c = y * t.size + x; if (st.cover[4 * c + 2] > bestM) { bestM = st.cover[4 * c + 2]; best = c; } }
    if (bestM < 0.9) fail(`no meadow cell found on Doyles (best ${bestM.toFixed(2)})`);
    const tx = (best % t.size + 0.5) * t.cellSize, tz = (Math.floor(best / t.size) + 0.5) * t.cellSize, ty = hts[best] * v.exaggeration.value;
    const place = (d, up) => { w.setView('orbit'); v.orbitControls.target.set(tx, ty, tz); v.orbitCamera.position.set(tx + d, ty + up, tz + d * 0.3); v.orbitControls.update(); v.render(); };
    const time = async () => { await q.onSubmittedWorkDone(); const t0 = performance.now(); for (let k = 0; k < 60; k++) v.render(); await q.onSubmittedWorkDone(); return (performance.now() - t0) / 60; };
    place(60, 25);
    if (!v.grass?.mesh.visible) fail('no grass drawn 60 m from a meadow');
    const withGrass = await time();
    v.grass.mesh.visible = false; const keep = v.grass.inReach; v.grass.inReach = () => false;
    const without = await time();
    v.grass.inReach = keep;
    if (judgeTime && withGrass - without > MAX_EXTRA_MS) fail(`grass costs ${(withGrass - without).toFixed(2)} ms a frame (limit ${MAX_EXTRA_MS})`);
    place(3000, 2500); if (v.grass.mesh.visible) fail('grass is drawn from 3 km away');
    w.setView('plan'); v.render(); if (v.grass.mesh.visible) fail('grass is drawn on the map');
    place(60, 25); v.plantsDrawn = false; v.render(); const hiddenOff = !v.grass.mesh.visible; v.plantsDrawn = true;
    if (!hiddenOff) fail('grass is drawn with drawn plants off (saver, phones)');
    v.resetView();
    return { meadow: `cell (${best % t.size}, ${Math.floor(best / t.size)}), ${(100 * bestM).toFixed(0)} % meadow`, frame: `${withGrass.toFixed(2)} ms with grass, ${without.toFixed(2)} without (60 m from the meadow, 25 m up)`, hidden: 'from 3 km, on the map, with drawn plants off' };
  }, { MAX_EXTRA_MS, judgeTime: !env.gpuShared });
}
