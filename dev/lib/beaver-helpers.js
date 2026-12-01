// In-page helpers for the beaver checks: await import('/dev/lib/beaver-helpers.js').

// Test ground for dams: a valley falling east at FALL, 256 x 256 cells of 10 m. Its floor is
// FLOOR_HALF cells either side of the axis (row MID) and falls 2 % across to the axis, so the
// stream keeps to one channel; the sides rise at 0.35 m/m to ridges RIDGE cells out, then fall to
// the north and south edges. The floor is covered in streamside woods (beavers' food).
export const SIZE = 256, DX = 10, MID = 128, FLOOR_HALF = 5, RIDGE = 50, FALL = 0.01, CROSS = 0.02, SIDE = 0.35;

export function heights() {
  const h = new Float32Array(SIZE * SIZE);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const a = Math.abs(j - MID), across = a <= RIDGE ? a : 2 * RIDGE - a;
    const floor = Math.min(across, FLOOR_HALF) * DX * CROSS, side = Math.max(across - FLOOR_HALF, 0) * DX * SIDE;
    h[j * SIZE + i] = 300 + FALL * (SIZE - 1 - i) * DX + floor + side;
  }
  return h;
}

// Load the valley, every cell's cover streamside woods, the siting refreshed.
export async function load(w) {
  await w.newLandscape({ kind: 'heights', data: { heights: heights(), size: SIZE, cellSize: DX, title: 'beaver dam test valley' } });
  const st = await w.ecology.readState();
  for (let k = 0; k < SIZE * SIZE; k++) { st.cover.set([0, 0, 0, 1], 4 * k); st.wetland[k] = 0; }
  w.ecology.setState(st);
  w.beaver.refresh();
}

// Ground and water depth per cell.
export async function surface(w) {
  const [g, d] = await Promise.all([w.terrain.readGround(), w.water.readDepth()]);
  return { g, d };
}
