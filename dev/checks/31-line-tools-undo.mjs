// Wall and channel tools, and undo. On a flat slab, a wall dragged from A to B gets a level top at
// the starting ground plus the wall height, across its width, with sloping sides; a channel's floor
// is the depth below the ground along its line. Undo puts the ground back bit for bit.
export const name = 'wall, channel and undo';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail, pickDown } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'flat' });
    const t = w.terrain, N = t.size, dx = t.cellSize, L = t.extent, base = C.FLAT_SLAB_HEIGHT_M;
    W.quiet(w.water);
    const before = await t.readGround();
    const stroke = async (tool, a, b, opts) => {
      t.setLine(opts);
      t.saveUndo();
      await pickDown(t, a[0], a[1]); t.lineBegin();
      await pickDown(t, b[0], b[1]); t.lineStep(tool);
      await w.renderer.backend.device.queue.onSubmittedWorkDone();
      return t.readGround();
    };
    const at = (g, x, z) => g[Math.floor(z / dx) * N + Math.floor(x / dx)];
    // Wall across the middle, west to east, 12 m high, 40 m wide.
    const y0 = L / 2, gWall = await stroke('wall', [L * 0.3, y0], [L * 0.7, y0], { height: 12, width: 40 });
    const top = at(gWall, L / 2, y0 + 5), side = at(gWall, L / 2, y0 + 25), outside = at(gWall, L / 2, y0 + 60);
    if (Math.abs(top - (base + 12)) > 0.01) fail(`wall top ${top.toFixed(2)} m, expected ${base + 12}`);
    if (!(side > base + 0.5 && side < base + 12 - 0.5)) fail(`wall side 25 m from the line is ${side.toFixed(2)} m; expected on the slope`);
    if (Math.abs(outside - base) > 1e-4) fail(`ground 60 m from the wall changed (${outside})`);
    if (Math.abs(at(gWall, L * 0.2, y0) - base) > 1e-4) fail('the wall ran past its end');
    // Channel north to south, 4 m deep, 20 m wide.
    const x0 = L * 0.25, gCh = await stroke('channel', [x0, L * 0.2], [x0, L * 0.4], { depth: 4, width: 20 });
    const floor = at(gCh, x0 + 3, L * 0.3);
    if (Math.abs(floor - (base - 4)) > 0.01) fail(`channel floor ${floor.toFixed(2)} m, expected ${base - 4}`);
    // Undo twice: back to the slab exactly.
    if (!t.undoLast()) fail('nothing to undo');
    const g1 = await t.readGround();
    let d1 = 0; for (let k = 0; k < g1.length; k++) if (g1[k] !== gWall[k]) d1++;
    if (d1) fail(`after one undo ${d1} cells differ from the ground with the wall`);
    t.undoLast();
    const g0 = await t.readGround();
    let d0 = 0; for (let k = 0; k < g0.length; k++) if (g0[k] !== before[k]) d0++;
    if (d0) fail(`after two undos ${d0} cells differ from the slab`);
    if (t.undoLast()) fail('undo went further back than there were changes');
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return { wallTop_m: +(top - base).toFixed(3), wallSideAt25m_m: +(side - base).toFixed(2), channelFloor_m: +(floor - base).toFixed(3), undoCellsDiffering: d0 };
  });
}
