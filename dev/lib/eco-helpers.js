// In-page helpers for the plant checks: await import('/dev/lib/eco-helpers.js').

// Test ground: an east-west valley, 512 x 512 cells of 10 m. A flat floor 300 m wide falls 0.5 %
// to the east edge (a floodplain); the sides rise at 0.35 m/m to the north and south edges, so the
// north side faces south (hot, dry) and the south side faces north (cool, moist). North is -z
// (row 0). Returns the regions the checks sample, as lists of cell indices.
export const SIZE = 512, DX = 10;
const MID = SIZE / 2, HALF_FLOOR_CELLS = 15, SIDE_SLOPE = 0.35, FLOOR_FALL = 0.005;

export function heights() {
  const h = new Float32Array(SIZE * SIZE);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const across = Math.max(Math.abs(j + 0.5 - MID) - HALF_FLOOR_CELLS, 0) * DX;
    h[j * SIZE + i] = 200 + FLOOR_FALL * (SIZE - 1 - i) * DX + SIDE_SLOPE * across;
  }
  return h;
}

const block = (j0, j1, i0, i1) => { const out = []; for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) out.push(j * SIZE + i); return out; };
export const regions = {
  southFacing: block(MID - HALF_FLOOR_CELLS - 40, MID - HALF_FLOOR_CELLS - 15, 120, 400),   // north side, 150-400 m above the floor
  northFacing: block(MID + HALF_FLOOR_CELLS + 15, MID + HALF_FLOOR_CELLS + 40, 120, 400),   // south side, the same
  floor: block(MID - 8, MID + 8, 200, 480),                                                 // the floodplain, downstream half
};

export async function load(w) {
  await w.newLandscape({ kind: 'heights', data: { heights: heights(), size: SIZE, cellSize: DX, title: 'plant test valley' } });
}

// Mean of each community's value over a region: a = vec4 per cell (cove, oak, meadow, riparian),
// b = one value per cell (wetland) or a vec4 whose .z is wetland (env), bStride 1 or 4.
export function means(a, b, cells, bStride = 1, bOffset = 0) {
  const m = [0, 0, 0, 0, 0];
  for (const i of cells) { for (let k = 0; k < 4; k++) m[k] += a[4 * i + k]; m[4] += b[bStride * i + bOffset]; }
  return m.map((v) => v / cells.length);
}
export const NAMES = ['cove', 'oak', 'meadow', 'riparian', 'wetland'];
export const fmt = (m) => m.map((v, k) => `${NAMES[k]} ${v.toFixed(2)}`).join(', ');

// Each cell's largest plant cover: 1 - (1 - ECO_BED_COVER_MAX) W_bf / dx below the channel heads,
// W_bf the bankfull width from the long-term routing's drainage area (decision 111; model/ecology.js
// coverCap), as the GPU works it out.
export async function coverCaps(w) {
  const C = w.constants, dx = w.terrain.cellSize, q = await w.longTerm.readDischarge(), runoff = w.ecology.u.runoff.value, cap = new Float32Array(q.length);
  for (let k = 0; k < q.length; k++) {
    const A = q[k] / runoff;
    const share = A >= C.CHANNEL_HEAD_AREA_M2 ? Math.min(1, C.CHANNEL_BF_WIDTH[0] * 0.3048 * (Math.max(A, dx * dx) / C.M2_PER_MI2) ** C.CHANNEL_BF_WIDTH[1] / dx) : 0;
    cap[k] = 1 - share * (1 - C.ECO_BED_COVER_MAX);
  }
  return cap;
}
