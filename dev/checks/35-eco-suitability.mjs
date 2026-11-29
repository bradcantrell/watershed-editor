// Where each plant community suits, on test ground: an east-west valley with a south-facing side,
// a north-facing side and a flat floodplain. Expected (Whittaker 1956, Blue Ridge and Great Smoky
// Mountains slopes): oak-pine on the hot south-facing side, cove hardwoods on the cool north-facing
// side, wetland and streamside plants on the floodplain. The cover started from suitability
// follows the same pattern.
export const name = 'plants: suitability on north and south slopes and a floodplain';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail } = await import('/dev/lib/helpers.js');
    const E = await import('/dev/lib/eco-helpers.js');
    const w = window.watershed;
    await E.load(w);
    const [S, env] = await w.ecology.readSuitability();
    const { a, w: wl } = await w.ecology.readCover();
    const s = {}, c = {};
    for (const [k, cells] of Object.entries(E.regions)) { s[k] = E.means(S, env, cells, 4, 2); c[k] = E.means(a, wl, cells); }
    const [COVE, OAK, , RIP, WET] = [0, 1, 2, 3, 4];
    const best = (m) => m.indexOf(Math.max(...m));
    if (!(s.southFacing[OAK] > 0.6 && s.southFacing[OAK] > s.southFacing[COVE] + 0.3)) fail(`south-facing side should suit oak-pine: ${E.fmt(s.southFacing)}`);
    if (!(s.northFacing[COVE] > 0.6 && s.northFacing[COVE] > s.northFacing[OAK] + 0.3)) fail(`north-facing side should suit cove hardwoods: ${E.fmt(s.northFacing)}`);
    const floorWet = Math.max(s.floor[RIP], s.floor[WET]);
    if (!(floorWet > 0.6 && floorWet > Math.max(s.floor[COVE], s.floor[OAK]) + 0.3)) fail(`the floodplain should suit wetland or streamside plants: ${E.fmt(s.floor)}`);
    if (best(c.southFacing) !== OAK) fail(`cover on the south-facing side is mostly ${E.NAMES[best(c.southFacing)]}: ${E.fmt(c.southFacing)}`);
    if (best(c.northFacing) !== COVE) fail(`cover on the north-facing side is mostly ${E.NAMES[best(c.northFacing)]}: ${E.fmt(c.northFacing)}`);
    if (![RIP, WET].includes(best(c.floor))) fail(`cover on the floodplain is mostly ${E.NAMES[best(c.floor)]}: ${E.fmt(c.floor)}`);
    await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    return {
      suitSouthFacing: E.fmt(s.southFacing), suitNorthFacing: E.fmt(s.northFacing), suitFloodplain: E.fmt(s.floor),
      coverSouthFacing: E.fmt(c.southFacing), coverNorthFacing: E.fmt(c.northFacing), coverFloodplain: E.fmt(c.floor),
    };
  });
}
