// An imported DEM scene (tools/rivanna_import.py) opens in the page as it was written:
// - round trip: the ground on the GPU equals the heights file, bit for bit, at the scene's grid
//   size and cell size;
// - every cell drains to an edge (the importer conditioned it with model/fill.js);
// - georeference: at 20 cells on slopes, the scene's height matches 3DEP queried separately by
//   longitude and latitude, and it matches clearly worse if the grid were shifted by one cell
//   in any direction (so a flipped or offset grid would fail);
// - the corner, centre and CRS in scene.json agree with each other.
export const name = 'imported DEM scene: round trip and georeference';

const SCENE = '/scenes/rivanna-doyles/scene.json';
const MAX_RMS_M = 1.0;            // m; chosen (bilinear 10 m grid against 3DEP's own 10 m lookup)
const SHIFT_RATIO = 2;            // a one-cell shift must be at least this many times worse; chosen (3DEP's point lookup and our bilinear grid differ by about 0.9 m RMS on these slopes, a one-cell shift by 2.5 m or more)

export async function run(page) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const { countUndrained } = await import('/model/fill.js');
    const w = window.watershed, C = w.constants;
    await w.newLandscape({ kind: 'scene', scene: P.SCENE });
    const t = w.terrain, meta = w.state.landscape.meta, N = t.size;
    if (!meta) fail('no scene metadata after loading');
    if (N !== meta.size || t.cellSize !== meta.cellSize_m) fail(`grid ${N} x ${t.cellSize} m, scene says ${meta.size} x ${meta.cellSize_m} m`);
    // Round trip.
    const file = new Float32Array(await (await fetch(new URL(meta.heights, new URL(P.SCENE, location.href)))).arrayBuffer());
    const g = await t.readGround();
    let differ = 0; for (let k = 0; k < g.length; k++) if (g[k] !== file[k]) differ++;
    if (differ) fail(`${differ} cells differ between the GPU ground and the heights file`);
    const stuck = countUndrained(g, N);
    if (stuck) fail(`${stuck} cells do not drain to an edge`);
    // Corner, centre, CRS.
    if (meta.crs !== 'EPSG:32617') fail(`CRS ${meta.crs}, expected EPSG:32617 (UTM 17N)`);
    const L = meta.size * meta.cellSize_m;
    if (Math.abs(meta.centre_m[0] - (meta.northWest_m[0] + L / 2)) > 1e-6 || Math.abs(meta.centre_m[1] - (meta.northWest_m[1] - L / 2)) > 1e-6) fail('scene centre does not match its corner');
    // Georeference.
    const pts = meta.georeference?.points ?? [];
    if (pts.length < 10) fail(`only ${pts.length} georeference points`);
    const rms = (di, dj) => {
      let s = 0;
      for (const p of pts) {
        const [i, j] = p.cell;
        if (Math.abs(meta.northWest_m[0] + (i + 0.5) * meta.cellSize_m - p.utm_m[0]) > 1e-6 || Math.abs(meta.northWest_m[1] - (j + 0.5) * meta.cellSize_m - p.utm_m[1]) > 1e-6) fail(`point ${i},${j}: its UTM position is not its cell centre`);
        const e = g[(j + dj) * N + (i + di)] - p.dem3dep_m; s += e * e;
      }
      return Math.sqrt(s / pts.length);
    };
    const here = rms(0, 0);
    const shifted = { east: rms(1, 0), west: rms(-1, 0), south: rms(0, 1), north: rms(0, -1) };
    if (!(here <= P.MAX_RMS_M)) fail(`scene heights differ from 3DEP by ${here.toFixed(2)} m RMS at the georeference points`);
    for (const [k, v] of Object.entries(shifted)) if (!(v >= P.SHIFT_RATIO * here)) fail(`a grid shifted one cell ${k} matches 3DEP nearly as well (${v.toFixed(2)} m against ${here.toFixed(2)} m)`);
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    return {
      scene: `${meta.title}: ${meta.size} x ${meta.size} at ${meta.cellSize_m} m, ${meta.heightRange_m.map((v) => v.toFixed(0)).join('..')} m`,
      roundTripCellsDiffering: differ, cellsNotDraining: stuck,
      georefRms_m: +here.toFixed(3),
      shiftedOneCellRms_m: Object.entries(shifted).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', '),
    };
  }, { SCENE, MAX_RMS_M, SHIFT_RATIO });
}
