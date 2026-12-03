// The compact form of a scene's grids for the web (2026-12-03): float32 heights stored without
// loss as each cell's 32-bit pattern minus its west neighbour's (the first column: minus the cell
// to the north), split into four byte planes (all low bytes, then the next, ...), then deflated
// (raw, RFC 1951). Neighbouring heights share their high bytes, so the planes deflate well: the
// 2048 Moormans heights go from 16.8 MB to 9.3. Land cover (one byte a cell) is deflated as it is.
// Lossless, so the scene drains exactly as built (its conditioning is in the stored heights).
// tools/compact_scene.mjs writes them; loadScene in main.js reads them.

export const HEIGHTS_ENCODING = 'float32 bits, row delta (west; north for the first column), 4 byte planes, deflate-raw';
export const BYTES_ENCODING = 'deflate-raw';

// Float32Array (n x n, row-major) -> Uint8Array of planes, before deflating.
export function heightsToPlanes(h, n) {
  const u = new Int32Array(h.buffer, h.byteOffset, h.length), N = u.length, out = new Uint8Array(4 * N);
  if (N !== n * n) throw new Error(`heightsToPlanes: ${N} values for a ${n} grid`);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const i = r * n + c, v = (u[i] - (c ? u[i - 1] : r ? u[i - n] : 0)) >>> 0;
    out[i] = v & 255; out[N + i] = (v >>> 8) & 255; out[2 * N + i] = (v >>> 16) & 255; out[3 * N + i] = v >>> 24;
  }
  return out;
}
// The planes (inflated) -> Float32Array (n x n).
export function planesToHeights(p, n) {
  const N = n * n;
  if (p.length !== 4 * N) throw new Error(`planesToHeights: ${p.length} bytes for a ${n} grid (want ${4 * N})`);
  const u = new Int32Array(N);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const i = r * n + c, d = p[i] | (p[N + i] << 8) | (p[2 * N + i] << 16) | (p[3 * N + i] << 24);
    u[i] = (c ? u[i - 1] : r ? u[i - n] : 0) + d;
  }
  return new Float32Array(u.buffer);
}
// Raw inflate with the browser's own decompressor.
export async function inflateRaw(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}
