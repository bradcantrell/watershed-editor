// Annotations for the map looks (decision 125, a study: nothing here is the editor's default until
// Brad picks). Drawn on a 2D canvas over the 3D view, or onto a still at its own pixel size, so the
// same labels are in the page, in stills and in films.
//
// What is drawn, in world space (metres, heights as drawn), projected each frame:
//   labels: names anchored to a point, set off it on a short leader line where they would hide it,
//           in tiers (region: letter-spaced italic caps; major and minor names: bold sans), each with
//           an optional short note under it;
//   callouts: live readings that follow their anchor (always drawn, never dropped for room);
//   markers: dots at named points;
//   contours: polylines with a label at their middle (the time to the edge, W2);
// and the furniture in screen space: a legend, a scale bar, a north arrow and a credit line.
// Labels that would overlap a label already placed try other places round their anchor, then are
// left out, in the order given (put the important first).
//
// No DOM and no water: the caller gives the items, the projection and the scale.

const LEADER_TRIES = [[1, -1], [1, 1], [-1, -1], [-1, 1], [0, -1.4], [0, 1.4], [1.6, 0], [-1.6, 0]];   // offsets round the anchor, in leader lengths; chosen
const LEADER_PX = 20;        // px per 1000 px of the frame's height, a leader's length; chosen
const MARGIN_PX = 5;         // px per 1000 of height kept clear round a label; chosen
const EDGE_PX = 24;          // px per 1000 of height: no anchor nearer the frame's edge; chosen

// Each look's type and colours. rgb as css strings. Sizes in px per 1000 px of the frame's height,
// so the tiers hold at 1080 and at 4K (Claude (hub) 2026-12-06).
export const ANNOTATION_STYLES = {
  // Brad's Venice archipelago maps: grey ground, one accent (cyan) for water only, white labels
  // with a dark halo, letter-spaced italic caps for regions, short cyan italic notes.
  venice: {
    font: "'Helvetica Neue', Arial, sans-serif",
    text: 'rgb(255,255,255)', halo: 'rgb(38,42,46)', haloPx: 3,
    accent: 'rgb(95,208,224)', water: 'rgb(64,170,190)', line: 'rgba(255,255,255,0.85)',
    tiers: { region: { size: 21, weight: 400, italic: true, caps: true, spacing: 0.32 },
      major: { size: 30, weight: 700, caps: true }, minor: { size: 14, weight: 600, caps: true },
      callout: { size: 17, weight: 600 }, note: { size: 14, weight: 400, italic: true } },
    noteColour: 'rgb(95,208,224)', dot: 'rgb(95,208,224)', dotRing: 'rgb(38,42,46)',
    panel: null, furniture: 'rgb(255,255,255)', credit: 'rgba(255,255,255,0.75)',
  },
  // The flume's films: near black, the water as blue light, white type, thin magenta construction
  // lines for leaders, the scale and the frame.
  cyanotype: {
    font: "'Courier New', monospace",
    text: 'rgb(236,242,246)', halo: 'rgba(0,0,0,0.85)', haloPx: 2,
    accent: 'rgb(232,62,160)', water: 'rgb(120,170,200)', line: 'rgb(232,62,160)',
    tiers: { region: { size: 20, weight: 400, caps: true, spacing: 0.4 },
      major: { size: 27, weight: 700, caps: true }, minor: { size: 14, weight: 400, caps: true },
      callout: { size: 17, weight: 700 }, note: { size: 14, weight: 400, italic: true } },
    noteColour: 'rgb(150,200,228)', dot: 'rgb(236,242,246)', dotRing: 'rgb(232,62,160)',
    panel: null, furniture: 'rgb(232,62,160)', credit: 'rgba(236,242,246,0.7)',
  },
};

function fontOf(st, tier, k) {
  const t = st.tiers[tier] ?? st.tiers.minor;
  return `${t.italic ? 'italic ' : ''}${t.weight ?? 400} ${t.size * k}px ${st.font}`;
}
function textOf(st, tier, s) { return (st.tiers[tier] ?? st.tiers.minor).caps ? s.toUpperCase() : s; }
function setType(g, st, tier, k) {
  g.font = fontOf(st, tier, k);
  g.letterSpacing = `${((st.tiers[tier] ?? st.tiers.minor).spacing ?? 0) * (st.tiers[tier]?.size ?? 11) * k}px`;
}
function haloText(g, st, s, x, y, k, colour) {
  g.lineJoin = 'round'; g.lineWidth = st.haloPx * 2 * k; g.strokeStyle = st.halo;
  g.strokeText(s, x, y);
  g.fillStyle = colour ?? st.text; g.fillText(s, x, y);
}
const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// g: a 2D context W x H. opts: { style (a key of ANNOTATION_STYLES or a style), project(at) ->
// [x, y] in px or null, k (px scale: the frame's height over 1000 unless given), labels, callouts, contours, legend,
// metresPerPixel (at the subject, for the scale bar), north (radians on screen from up, clockwise),
// credit }.
export function drawAnnotations(g, W, H, opts) {
  const st = typeof opts.style === 'string' ? ANNOTATION_STYLES[opts.style] : opts.style;
  if (!st) throw new Error(`no annotation style ${opts.style}`);
  const k = opts.k ?? H / 1000, project = opts.project;
  const placed = [], drawn = { labels: 0, dropped: 0, callouts: 0 };
  g.save();
  g.textBaseline = 'alphabetic';

  // Contours first, under the labels: lines with their label at the longest straight run.
  for (const c of opts.contours ?? []) {
    g.strokeStyle = c.colour ?? st.accent; g.lineWidth = (c.width ?? 1.2) * k; g.setLineDash(c.dash ? c.dash.map((d) => d * k) : []);
    for (const line of c.lines) {
      g.beginPath(); let on = false;
      for (const p of line) { const q = project(p); if (!q) { on = false; continue; } if (on) g.lineTo(q[0], q[1]); else { g.moveTo(q[0], q[1]); on = true; } }
      g.stroke();
    }
    g.setLineDash([]);
    if (c.label && c.labelAt) {
      const q = project(c.labelAt); if (!q) continue;
      setType(g, st, 'note', k);
      const s = c.label, w = g.measureText(s).width, h = st.tiers.note.size * k;
      const box = { x0: q[0] - w / 2 - MARGIN_PX * k, x1: q[0] + w / 2 + MARGIN_PX * k, y0: q[1] - h, y1: q[1] + MARGIN_PX * k };
      if (!placed.some((b) => overlaps(b, box))) { placed.push(box); haloText(g, st, s, q[0] - w / 2, q[1], k, c.colour ?? st.noteColour); }
    }
  }

  // Callouts, then labels (callouts are never dropped).
  const items = [...(opts.callouts ?? []).map((c) => ({ ...c, tier: 'callout', must: true })), ...(opts.labels ?? [])];
  for (const it of items) {
    const a = project(it.at);
    if (!a) continue;
    const edge = EDGE_PX * k;   // anchors near the frame's edge are left out (their dot would sit on it)
    if (a[0] < edge || a[1] < edge || a[0] > W - edge || a[1] > H - edge) continue;
    setType(g, st, it.tier, k);
    const s = textOf(st, it.tier, it.text);
    const w = g.measureText(s).width, h = (st.tiers[it.tier] ?? st.tiers.minor).size * k;
    let nw = 0, nh = 0, ns = null;
    if (it.note) { setType(g, st, 'note', k); ns = it.note; nw = g.measureText(ns).width; nh = st.tiers.note.size * 1.25 * k; setType(g, st, it.tier, k); }
    const bw = Math.max(w, nw), bh = h + nh;
    const lead = it.tier === 'region' ? 0 : LEADER_PX * k;
    // Region names sit on their anchor; the rest try places round it on a leader.
    const tries = it.tier === 'region' ? [[0, 0]] : (it.marker === false ? [[0, 0], ...LEADER_TRIES] : LEADER_TRIES);
    let box = null, at = null;
    for (const [ox, oy] of tries) {
      const cx = a[0] + ox * lead, cy = a[1] + oy * lead;
      const x0 = ox > 0.3 ? cx : ox < -0.3 ? cx - bw : cx - bw / 2;
      const y0 = oy > 0.3 ? cy : oy < -0.3 ? cy - bh : cy - bh / 2;
      const b = { x0: x0 - MARGIN_PX * k, x1: x0 + bw + MARGIN_PX * k, y0: y0 - MARGIN_PX * k, y1: y0 + bh + MARGIN_PX * k };
      const inside = b.x0 >= 0 && b.y0 >= 0 && b.x1 <= W && b.y1 <= H;
      if ((it.must || !placed.some((p) => overlaps(p, b))) && (inside || it.must)) { box = b; at = { x0, y0, cx, cy, ox, oy }; break; }
    }
    if (!box) { drawn.dropped++; continue; }
    placed.push(box);
    // Leader from the anchor to the label's near corner, and the anchor's dot.
    if (lead > 0 && (at.ox || at.oy)) {
      g.strokeStyle = st.line; g.lineWidth = 1 * k;
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(at.cx, at.cy); g.stroke();
    }
    if (it.marker !== false && it.tier !== 'region') {
      g.fillStyle = st.dotRing; g.beginPath(); g.arc(a[0], a[1], 3.6 * k, 0, Math.PI * 2); g.fill();
      g.fillStyle = it.tier === 'callout' ? st.accent : st.dot; g.beginPath(); g.arc(a[0], a[1], 2.4 * k, 0, Math.PI * 2); g.fill();
    }
    const tx = at.x0 + (bw - w) / 2 * (at.ox > 0.3 ? 0 : at.ox < -0.3 ? 2 : 1);
    haloText(g, st, s, tx, at.y0 + h * 0.85, k, it.tier === 'callout' ? st.text : undefined);
    if (ns) {
      setType(g, st, 'note', k);
      const nx = at.x0 + (bw - nw) / 2 * (at.ox > 0.3 ? 0 : at.ox < -0.3 ? 2 : 1);
      haloText(g, st, ns, nx, at.y0 + h + nh * 0.85, k, st.noteColour);
    }
    if (it.tier === 'callout') drawn.callouts++; else drawn.labels++;
  }
  g.letterSpacing = '0px';

  // Furniture.
  const fc = st.furniture;
  // Legend, top left: a swatch (or dot) and a word each.
  if (opts.legend?.length) {
    g.font = `${400} ${11 * k}px ${st.font}`;
    let y = 30 * k;
    for (const e of opts.legend) {
      if (e.dot) { g.fillStyle = e.colour; g.beginPath(); g.arc(30 * k + 7 * k, y - 4 * k, 3 * k, 0, Math.PI * 2); g.fill(); }
      else if (e.line) { g.strokeStyle = e.colour; g.lineWidth = 2 * k; g.beginPath(); g.moveTo(30 * k, y - 4 * k); g.lineTo(44 * k, y - 4 * k); g.stroke(); }
      else { g.fillStyle = e.colour; g.fillRect(30 * k, y - 10 * k, 14 * k, 10 * k); g.strokeStyle = 'rgba(255,255,255,0.4)'; g.lineWidth = 0.6 * k; g.strokeRect(30 * k, y - 10 * k, 14 * k, 10 * k); }
      g.fillStyle = st.text; g.fillText(e.name, 52 * k, y);
      y += 17 * k;
    }
  }
  // Scale bar, bottom left: a round length near a ninth of the width, in four parts.
  if (opts.metresPerPixel > 0) {
    const target = W / 9 * opts.metresPerPixel, p = 10 ** Math.floor(Math.log10(target)), f = target / p;
    const len = (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p, px = len / opts.metresPerPixel, x0 = 30 * k, y0 = H - 46 * k;
    g.fillStyle = fc; g.strokeStyle = fc; g.lineWidth = 1 * k;
    for (let q = 0; q < 4; q++) { const xa = x0 + px * q / 4; if (q % 2 === 0) g.fillRect(xa, y0, px / 4, 3 * k); }
    g.strokeRect(x0, y0, px, 3 * k);
    g.font = `400 ${10 * k}px ${st.font}`; g.fillStyle = st.text;
    g.fillText('0', x0 - 3 * k, y0 + 16 * k);
    const lab = len >= 1000 ? `${len / 1000} km` : `${len} m`;
    g.fillText(lab, x0 + px - g.measureText(lab).width / 2, y0 + 16 * k);
    // North arrow beside it, turned to north on the screen.
    if (opts.north !== undefined && opts.north !== null) {
      const ax = x0 + px + 60 * k, ay = y0 - 4 * k;
      g.save(); g.translate(ax, ay); g.rotate(opts.north);
      g.fillStyle = fc; g.beginPath(); g.moveTo(0, -12 * k); g.lineTo(5 * k, 6 * k); g.lineTo(0, 2 * k); g.lineTo(-5 * k, 6 * k); g.closePath(); g.fill();
      g.restore();
      g.fillStyle = st.text; g.fillText('N', ax - 3.5 * k, ay + 22 * k);
    }
  }
  if (opts.credit) {
    g.font = `400 ${8.5 * k}px ${st.font}`; g.fillStyle = st.credit;
    g.fillText(opts.credit, W - 24 * k - g.measureText(opts.credit).width, H - 16 * k);
  }
  if (opts.frame) {   // the flume's construction lines: a thin frame inset from the edge
    g.strokeStyle = st.line; g.lineWidth = 1 * k; g.strokeRect(12 * k, 12 * k, W - 24 * k, H - 24 * k);
  }
  g.restore();
  return drawn;
}

// Labels for a scene's named streams (its names grid: a u16 a cell, 0 none, k the k-th of table),
// each at its cell nearest the middle of its cells (so on the stream), the one with the most cells
// (the main stem) in the major tier. ground: the ground's heights (m) a cell; dx: m a cell.
export function streamLabels(grid, table, N, dx, ground, { minCells = 30 } = {}) {
  const acc = new Map();
  for (let k = 0; k < grid.length; k++) {
    const id = grid[k]; if (!id) continue;
    let a = acc.get(id); if (!a) acc.set(id, a = { n: 0, sx: 0, sz: 0, cells: [] });
    const i = k % N, j = (k - i) / N; a.n++; a.sx += i; a.sz += j; a.cells.push(k);
  }
  const out = [];
  let biggest = 0; for (const a of acc.values()) biggest = Math.max(biggest, a.n);
  for (const [id, a] of acc) {
    if (a.n < minCells) continue;
    const mx = a.sx / a.n, mz = a.sz / a.n;
    let best = a.cells[0], bd = Infinity;
    for (const k of a.cells) { const i = k % N, j = (k - i) / N, d = (i - mx) ** 2 + (j - mz) ** 2; if (d < bd) { bd = d; best = k; } }
    const i = best % N, j = (best - i) / N;
    out.push({ text: table[id - 1], tier: a.n === biggest ? 'major' : 'minor', at: [(i + 0.5) * dx, ground[best], (j + 0.5) * dx], cells: a.n });
  }
  return out.sort((p, q) => q.cells - p.cells);
}

// The streams inked for the map looks (Claude (hub) 2026-12-06: continuous lines, not the wet
// cells): a scene's NHD flowlines (scenes/<name>/nhd-flowlines.json, cells on the scene's grid)
// on the model's grid (N cells of dx m; the scene's grid sceneN), each smoothed by Chaikin's corner
// cutting (SMOOTH_PASSES) and set on the ground (bilinear), with its Strahler order.
const SMOOTH_PASSES = 3;   // chosen: rounds the cells' steps into curves
const JOIN_CELLS = 2;      // scene cells searched round a line's end for the line it joins; chosen
export function inkLines(flowlines, sceneN, N, dx, ground) {
  const f = N / sceneN, H = (x, z) => {
    const fx = Math.min(N - 1.001, Math.max(0, x / dx - 0.5)), fz = Math.min(N - 1.001, Math.max(0, z / dx - 0.5));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, a = ground[j * N + i], b = ground[j * N + i + 1], c = ground[(j + 1) * N + i], d = ground[(j + 1) * N + i + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
  // Each line's downstream end joined to the line it runs into: the nearest cell of another line
  // within JOIN_CELLS of its last cell (NHD's lines meet at a node the cells do not share).
  const owner = new Map();
  flowlines.lines.forEach((l, n) => { for (let q = 0; q + 1 < l.cells.length; q += 2) owner.set(l.cells[q + 1] * sceneN + l.cells[q], n); });
  const out = [];
  flowlines.lines.forEach((l, n) => {
    const cells = l.cells.slice(), ei = cells[cells.length - 2], ej = cells[cells.length - 1];
    let best = null, bd = Infinity;
    for (let dj = -JOIN_CELLS; dj <= JOIN_CELLS; dj++) for (let di = -JOIN_CELLS; di <= JOIN_CELLS; di++) {
      const o = owner.get((ej + dj) * sceneN + ei + di), d = di * di + dj * dj;
      if (o !== undefined && o !== n && d > 0 && d < bd) { bd = d; best = [ei + di, ej + dj]; }
    }
    if (best) cells.push(best[0], best[1]);
    l = { ...l, cells };
    let p = [];
    for (let q = 0; q + 1 < l.cells.length; q += 2) {
      const xm = (l.cells[q] + 0.5) * f * dx, zm = (l.cells[q + 1] + 0.5) * f * dx;
      const last = p[p.length - 1];
      if (!last || Math.hypot(last[0] - xm, last[1] - zm) >= dx * 0.75) p.push([xm, zm]);
    }
    if (p.length < 2) return;
    for (let s = 0; s < SMOOTH_PASSES; s++) {
      const r = [p[0]];
      for (let q = 0; q + 1 < p.length; q++) { const a = p[q], b = p[q + 1]; r.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]); }
      r.push(p[p.length - 1]); p = r;
    }
    out.push({ order: l.order ?? 1, pts: p.map(([x, z]) => [x, H(x, z), z]) });
  });
  return out;
}
