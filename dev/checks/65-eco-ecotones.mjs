// Mixed stands where two tree communities suit about equally (decision 77, open item 11): on the
// generated hills, with the plants started from suitability, cells where cove and oak-pine suit
// within 10 % of each other hold both (an ecotone along the Whittaker moisture gradient); cells
// where one suits far better (by 40 % or more) hold that one alone, as before; no meadow persists
// under forest, and some mixed cells exist at all.
export const name = 'plants: mixed stands where both suit, pure where one suits far better';

const MIX = 0.15;   // a community counts as present above this share of the cell's cover; chosen

export async function run(page) {
  return await page.evaluate(async (MIX) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const e = w.ecology, [S] = await e.readSuitability(), st = await e.readState(), n = st.wetland.length;
    const close = { cells: 0, mixed: 0 }, apart = { cells: 0, mixed: 0 };
    let covered = 0, mixedAny = 0, grassUnderTrees = 0, forest = 0;
    for (let i = 0; i < n; i++) {
      const c = [st.cover[4 * i], st.cover[4 * i + 1], st.cover[4 * i + 2], st.cover[4 * i + 3], st.wetland[i]];
      const tot = c.reduce((a, b) => a + b, 0); if (tot < 0.5) continue;
      covered++;
      const s2 = c.slice().sort((a, b) => b - a); if (s2[1] / tot > MIX) mixedAny++;
      const trees = c[0] + c[1] + c[3]; if (trees / tot > 0.8) { forest++; if (c[2] / tot > MIX) grassUnderTrees++; }
      const sc = S[4 * i], so = S[4 * i + 1], hi = Math.max(sc, so), lo = Math.min(sc, so);
      if (hi < 0.5 || trees / tot < 0.8) continue;
      const both = c[0] / tot > MIX && c[1] / tot > MIX;
      if (lo >= 0.9 * hi) { close.cells++; if (both) close.mixed++; }
      else if (lo <= 0.6 * hi) { apart.cells++; if (both) apart.mixed++; }
    }
    if (close.cells < 500 || apart.cells < 500) fail(`too few cells to test (${close.cells} close, ${apart.cells} apart)`);
    const pc = (o) => o.mixed / o.cells;
    if (!(pc(close) > 0.5)) fail(`where cove and oak-pine suit within 10 %, only ${(100 * pc(close)).toFixed(0)} % of cells hold both`);
    if (!(pc(apart) < 0.05)) fail(`where one suits 40 % better, ${(100 * pc(apart)).toFixed(0)} % of cells still hold both`);
    if (grassUnderTrees / forest > 0.01) fail(`${(100 * grassUnderTrees / forest).toFixed(1)} % of forest cells keep meadow under the trees`);
    if (!(mixedAny / covered > 0.05)) fail(`only ${(100 * mixedAny / covered).toFixed(1)} % of covered cells are mixed`);
    return { suitWithin10pc: `${(100 * pc(close)).toFixed(0)} % of ${close.cells} cells hold cove and oak-pine`, oneSuits40pcBetter: `${(100 * pc(apart)).toFixed(1)} % of ${apart.cells} cells hold both`, mixedCells: `${(100 * mixedAny / covered).toFixed(1)} % of covered cells`, meadowUnderForest: `${(100 * grassUnderTrees / forest).toFixed(2)} % of forest cells` };
  }, MIX);
}
