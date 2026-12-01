// Which cell each GPU thread works on (open item 29). A kernel over every cell runs in workgroups
// of WORKGROUP_SIZE (256) threads. In row order a workgroup is 256 cells of one row, and the
// stencil kernels' neighbours one row up or down are a whole row away in memory; in blocks each
// workgroup takes a BLOCK_X x BLOCK_Y block of cells, so its neighbours' reads mostly fall in the
// same lines of the cache. Each cell's arithmetic is the same either way, so the results are too,
// bit for bit (check 64). Grids whose side is not a multiple of the block's keep row order.
import { int, instanceIndex } from 'three/tsl';
import * as C from './constants.js';

export const BLOCK_X = 64;   // cells across a block; chosen (at 2048 on the workstation's GPU, 64 x 4 against 16 x 16, 32 x 8 and row order: the flux kernel 4.1 ms per 16 steps against 4.0, 4.2 and 4.8; transport 1.95 against 2.5, 2.1 and 2.0)
export const BLOCK_Y = C.WORKGROUP_SIZE / BLOCK_X;            // cells down a block

// { i, x, y } for this thread on an N x N grid.
export function cellOfThread(N) {
  const t = int(instanceIndex);
  if (BLOCK_X >= N || N % BLOCK_X !== 0 || N % BLOCK_Y !== 0) return { i: t, x: t.mod(N), y: t.div(N) };
  const blocksPerRow = N / BLOCK_X;
  const blk = t.div(C.WORKGROUP_SIZE), local = t.mod(C.WORKGROUP_SIZE);
  const x = blk.mod(blocksPerRow).mul(BLOCK_X).add(local.mod(BLOCK_X)).toVar();
  const y = blk.div(blocksPerRow).mul(BLOCK_Y).add(local.div(BLOCK_X)).toVar();
  return { i: y.mul(N).add(x).toVar(), x, y };
}
