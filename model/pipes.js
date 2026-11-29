// The eight virtual pipes out of each cell, shared by the water and the sediment.
//
// Four axis pipes (length dx) and four diagonal pipes (length dx * sqrt 2). Their flows are kept
// in two vec4 buffers: axis = (W, E, N, S), diagonal = (NW, NE, SW, SE). West is -x, north is -z
// (row y - 1).
//
// Widths. A pipe of width b and length l carries Q = b q, where q is the flow per unit width
// driven by the water-surface slope along the pipe. For steady sheet flow under Manning friction
// on a plane of slope S in direction phi, a pipe at angle alpha sees slope S cos(phi - alpha), so
// q ~ sqrt(cos(phi - alpha)), and the cell's flux vector is sum(Q l e) / dx^2. Asking that this
// equal the true sheet flow, in size and direction, for flow along an axis (phi = 0) and along a
// diagonal (phi = 45 degrees) gives two conditions:
//   axis b times axis l = diagonal b times diagonal l     (so diagonal b = axis b / sqrt 2)
//   axis b = dx / (1 + 2^(1/4)) = 0.4568 dx
// Between those angles the flux is up to 2.8 % too large (at 22.5 degrees; Manning depth then
// 1.6 % too shallow); with the four axis pipes alone it is 19 % too large at 45 degrees. Derived
// here for this sandbox: the four-pipe model is Mei, Decaudin and Hu 2007; eight directions on the
// same grid are used for thermal erosion by Jako and Toth 2011 (Eurographics short papers), but
// not with these widths.
export const AXIS_WIDTH = 1 / (1 + 2 ** 0.25);   // axis pipe width / dx (diagonal: this / sqrt 2)

// ox, oy: step to the neighbour; buf: 'A' axis or 'D' diagonal buffer; c: vec4 component;
// opp: index of the pipe pointing the other way; bl: width / length (dimensionless);
// width: width / dx.
export const PIPES = [
  { ox: -1, oy: 0, buf: 'A', c: 'x', opp: 1 },   // W
  { ox: 1, oy: 0, buf: 'A', c: 'y', opp: 0 },    // E
  { ox: 0, oy: -1, buf: 'A', c: 'z', opp: 3 },   // N
  { ox: 0, oy: 1, buf: 'A', c: 'w', opp: 2 },    // S
  { ox: -1, oy: -1, buf: 'D', c: 'x', opp: 7 },  // NW
  { ox: 1, oy: -1, buf: 'D', c: 'y', opp: 6 },   // NE
  { ox: -1, oy: 1, buf: 'D', c: 'z', opp: 5 },   // SW
  { ox: 1, oy: 1, buf: 'D', c: 'w', opp: 4 },    // SE
].map((p) => {
  const diag = p.ox !== 0 && p.oy !== 0;
  const width = diag ? AXIS_WIDTH / Math.SQRT2 : AXIS_WIDTH;
  return { ...p, diag, width, bl: diag ? width / Math.SQRT2 : width };
});

// TSL helpers for pipe p at cell (x, y) on an N x N grid. x, y are int nodes.
// insideX/insideY: the neighbour is on the grid along that axis (true when the pipe does not move on it).
export function pipeInside(p, x, y, N) {
  const ix = p.ox < 0 ? x.greaterThan(0) : p.ox > 0 ? x.lessThan(N - 1) : null;
  const iy = p.oy < 0 ? y.greaterThan(0) : p.oy > 0 ? y.lessThan(N - 1) : null;
  return { ix, iy, inside: ix && iy ? ix.and(iy) : (ix ?? iy) };
}
