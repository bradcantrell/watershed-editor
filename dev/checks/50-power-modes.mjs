// Power modes and device sizing (decision 63). The device rules: Apple silicon, Intel and other
// built-in adapters start balanced at 512 cells; a discrete card starts full; an adapter that says
// nothing is balanced and timed. Saver makes the landscape again at 512 (Doyles averaged from its
// 1024 heights, its land cover by majority, conditioned so it drains), at 30 frames/s, at most 6
// water steps and no drawn trees; full brings back 1024. Puts the power mode back.
export const name = 'power modes size the grid and the frame rate';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const { classifyDevice, gridCap } = await import('/interface/device.js');
    const { conditionDem } = await import('/model/fill.js');
    const w = window.watershed, C = w.constants, out = {};
    const limits = { maxBufferSize: 268435456, maxStorageBufferBindingSize: 134217728 };
    const cases = [
      [{ vendor: 'apple', architecture: 'metal-3' }, 'balanced', 512],
      [{ vendor: 'intel', architecture: 'gen-12lp' }, 'balanced', 512],
      [{ vendor: 'nvidia', architecture: 'blackwell' }, 'full', 2048],
      [{ vendor: '', architecture: '' }, 'balanced', 2048],
    ];
    for (const [info, power, cap] of cases) {
      const d = classifyDevice(info, limits);
      if (d.defaultPower !== power || gridCap(d, d.defaultPower) !== cap) fail(`${info.vendor || 'no vendor'}: ${d.defaultPower} at ${gridCap(d, d.defaultPower)}, expected ${power} at ${cap}`);
    }
    out.rules = 'apple, intel: balanced 512; nvidia: full; silent adapter: balanced, timed';
    if (!classifyDevice({ vendor: '' }, limits).unknown) fail('a silent adapter is not marked for the timing test');
    out.thisDevice = `${w.state.device.reason}: ${w.state.power}, grid cap ${w.state.gridCap}`;

    const before = w.state.power;
    try {
      await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
      if (w.terrain.size !== 1024) fail(`Doyles at ${w.terrain.size} in ${before}`);
      await w.setPower('saver');
      const t = w.terrain, L = w.state.landscape;
      if (t.size !== 512 || t.cellSize !== 20) fail(`saver: ${t.size} cells of ${t.cellSize} m, expected 512 of 20 m`);
      if (Math.abs(t.extent - 10240) > 1e-6) fail(`saver: extent ${t.extent} m`);
      if (!L.downsampled || L.downsampled.from !== 1024) fail('saver: Doyles was not averaged from its 1024 heights');
      const h = await t.readHeights();
      const again = conditionDem(h.slice(), t.size, t.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
      if (again.changed) fail(`saver: Doyles at 512 does not drain as loaded (conditioning again changes ${again.changed} cells)`);
      if (w.state.plantStart !== 'nlcd' || !w.state.landcover || w.state.landcover.length !== 512 * 512) fail('saver: Doyles lost its NLCD land cover at 512');
      if (w.activity.fpsCap !== 30) fail(`saver: frame cap ${w.activity.fpsCap}`);
      if (w.view.plantsDrawn !== false) fail('saver: trees still drawn');
      const { POWER_MODES } = await import('/interface/device.js');   // saver's cap, 8 since decision 104 (it was 6; this check still said 6 and failed when frames ran slow)
      if (w.stepsNow() > POWER_MODES.saver.steps) fail(`saver: ${w.stepsNow()} water steps a frame (at most ${POWER_MODES.saver.steps})`);
      out.saver = `Doyles ${t.size} x ${t.size} at ${t.cellSize} m; conditioning at load changed ${L.downsampled.conditionedCells} cells (${(L.downsampled.conditionedShare * 100).toFixed(2)} %), none again; ${w.stepsNow()} steps, 30 frames/s, no trees`;
      await w.setPower('full');
      if (w.terrain.size !== 1024) fail(`full: Doyles at ${w.terrain.size}, expected 1024 again`);
      if (w.activity.fpsCap !== 0 || w.view.plantsDrawn === false) fail('full: frame cap or trees not restored');
    } finally {
      await w.setPower(before);
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
    return out;
  });
}
