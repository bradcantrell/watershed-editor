// Real scenes start from today's land cover (NLCD 2021; decision 35): on Doyles River each NLCD
// class's cells carry the cover ECO_NLCD_COVER gives it (forest split between cove, oak-pine and
// streamside woods by suitability), held to what a stream's bed leaves (decision 111), the forest share equals NLCD's, and the other starts still work
// (bare ground: no cover; suitability: forest, no pasture).
export const name = 'plants: real scenes start from NLCD land cover';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
    if (w.state.plantStart !== 'nlcd') fail(`Doyles started its plants from "${w.state.plantStart}", not NLCD`);
    const lc = w.state.landcover;
    if (!lc) fail('Doyles has no land cover loaded');
    const { a, w: wl } = await w.ecology.readCover();
    const caps = await (await import('/dev/lib/eco-helpers.js')).coverCaps(w);
    const n = lc.length;
    let worst = 0, where = '', capped = 0, forestNlcd = 0, forestModel = 0, meadowPasture = 0, pasture = 0;
    for (let i = 0; i < n; i++) {
      const m = C.ECO_NLCD_COVER[lc[i]], cov = [a[4 * i], a[4 * i + 1], a[4 * i + 2], a[4 * i + 3], wl[i]];
      const mt = m === 'forest' ? 1 : m.reduce((x, y) => x + y, 0), f = mt > caps[i] ? caps[i] / mt : 1;   // held to what a stream's bed leaves (decision 111)
      if (f < 1) capped++;
      if (m === 'forest') {
        forestNlcd++; forestModel += cov[0] + cov[1] + cov[3];
        const d = Math.abs(cov[0] + cov[1] + cov[3] - f) + cov[2] + cov[4];
        if (d > worst) { worst = d; where = `cell ${i}, NLCD ${lc[i]}`; }
      } else {
        const d = Math.max(...cov.map((v, k) => Math.abs(v - m[k] * f)));
        if (d > worst) { worst = d; where = `cell ${i}, NLCD ${lc[i]}`; }
      }
      if (lc[i] === 81) { pasture++; meadowPasture += cov[2]; }
    }
    if (worst > 1e-5) fail(`cover differs from the NLCD mapping by ${worst.toFixed(4)} (${where})`);
    if (!(pasture > 1000)) fail(`only ${pasture} pasture cells on Doyles; nothing to compare`);
    // Bare and suitability starts.
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json', plants: 'bare' });
    const bare = await w.ecology.readCover();
    let bareSum = 0; for (const v of bare.a) bareSum += v; for (const v of bare.w) bareSum += v;
    if (bareSum !== 0) fail(`the bare-ground start has ${bareSum.toFixed(1)} cell-fractions of cover`);
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json', plants: 'suitability' });
    const pot = await w.ecology.readCover();
    let potMeadow = 0; for (let i = 0; i < n; i++) potMeadow += pot.a[4 * i + 2];
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return {
      mappingError: worst.toExponential(1),
      bed: `${capped} cells held below their class's cover by a stream's bed`,
      forest: `NLCD forest ${(100 * forestNlcd / n).toFixed(1)} % of cells, as cove + oak-pine + streamside woods ${(100 * forestModel / n).toFixed(1)} %`,
      pasture: `${(100 * pasture / n).toFixed(1)} % of cells are NLCD pasture, all meadow (${(100 * meadowPasture / pasture).toFixed(1)} %)`,
      otherStarts: `bare ground: no cover; from suitability (potential natural vegetation): meadow ${(100 * potMeadow / n).toFixed(1)} %`,
    };
  });
}
