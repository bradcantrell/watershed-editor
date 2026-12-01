// How well the plant model, run from bare ground, puts plants where NLCD 2021 has them on Doyles
// River (stage 2 plan, part 4). Reported, not tuned and not held to a number (decision 34-37 and
// Claude (hub)'s instruction): the score is what it is. Each cell's dominant group in the model
// (woody: cove, oak-pine, riparian; herbaceous: meadow; wetland; none: mostly bare) against NLCD's
// grouping of its classes (woody: forest, shrub, woody wetland; herbaceous: grassland, pasture,
// crops, developed open space; wetland: emergent wetland; none: water, developed, barren), as
// overall agreement and Cohen's kappa (1960), over all cells and over NLCD's natural classes only
// (leaving out developed land, pasture and crops, which the model cannot know: it grows potential
// natural vegetation), each beside the score of calling every cell woody. Also (decision 85, added
// after seeing kappa near 0 on the natural classes) the natural classes without NLCD's grassland
// (71), counted with pasture and hay as land use: its legend allows grazing, it is confused with
// pasture (Wickham et al. 2023, 72 % user's accuracy), and on these scenes it lies on valley floors
// on deep soil next to farmland. Both scores are reported; the first is the one kept since stage 2.
export const name = 'plants: cover from bare ground against NLCD (agreement, reported)';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json', plants: 'bare' });
    const lc = w.state.landcover, e = w.ecology, n = lc.length;
    if (!lc) fail('Doyles has no land cover loaded');
    const GROUPS = ['woody', 'herbaceous', 'wetland', 'none'];
    const nlcdGroup = (c) => ([41, 42, 43, 52, 90].includes(c) ? 0 : [21, 71, 81, 82].includes(c) ? 1 : c === 95 ? 2 : 3);
    const landUse = new Set([21, 22, 23, 24, 81, 82]);
    const score = (pred, keep) => {
      const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; let total = 0;
      for (let i = 0; i < n; i++) if (keep(i)) { M[nlcdGroup(lc[i])][pred(i)]++; total++; }
      if (total < 1000) fail(`only ${total} cells to score`);
      let agree = 0, pe = 0;
      for (let k = 0; k < 4; k++) { agree += M[k][k]; let row = 0, col = 0; for (let j = 0; j < 4; j++) { row += M[k][j]; col += M[j][k]; } pe += (row / total) * (col / total); }
      const po = agree / total;
      return { po, kappa: (po - pe) / (1 - pe || 1), total, M };
    };
    const out = {};
    let years = 0;
    for (const target of [30, 100]) {
      e.grow(target - years, C.ECO_LT_STEP_YR); years = target;
      const { a, w: wl } = await e.readCover();
      const pred = (i) => {
        const g = [a[4 * i] + a[4 * i + 1] + a[4 * i + 3], a[4 * i + 2], wl[i]];
        g.push(1 - g[0] - g[1] - g[2]);
        return g.indexOf(Math.max(...g));
      };
      let measured = 0; for (let i = 0; i < n; i += 97) if (pred(i) !== 3) measured++;
      if (!measured) fail(`after ${target} years nothing grew; nothing to compare`);
      const all = score(pred, () => true), nat = score(pred, (i) => !landUse.has(lc[i]));
      const allWoody = score(() => 0, () => true), natWoody = score(() => 0, (i) => !landUse.has(lc[i]));
      const noGrass = (i) => !landUse.has(lc[i]) && lc[i] !== 71;
      const nat2 = score(pred, noGrass), nat2Woody = score(() => 0, noGrass);
      const f = (s) => `agreement ${(s.po * 100).toFixed(1)} %, kappa ${s.kappa.toFixed(2)}`;
      out[`year${target}`] = `all cells: ${f(all)} (every cell woody: ${(allWoody.po * 100).toFixed(1)} %); natural classes only (${(100 * nat.total / n).toFixed(0)} % of cells): ${f(nat)} (every cell woody: ${(natWoody.po * 100).toFixed(1)} %); natural classes without grassland (decision 85; ${(100 * nat2.total / n).toFixed(0)} % of cells): ${f(nat2)} (every cell woody: ${(nat2Woody.po * 100).toFixed(1)} %)`;
      if (target === 100) {
        out.confusionAllCells = all.M.map((row, k) => `NLCD ${GROUPS[k]} -> model ${row.map((v, j) => `${GROUPS[j]} ${(100 * v / Math.max(1, row.reduce((p, q) => p + q, 0))).toFixed(0)} %`).join(', ')}`).join('; ');
      }
    }
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return out;
  });
}
