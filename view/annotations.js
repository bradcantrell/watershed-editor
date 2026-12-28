// Annotations for the map looks (decision 125, a study: nothing here is the editor's default until
// Brad picks). Drawn on a 2D canvas over the 3D view, or onto a still at its own pixel size, so the
// same labels are in the page, in stills and in films.
//
// What is drawn, in world space (metres, heights as drawn), projected each frame:
//   labels: names anchored to a point, set off it on a short leader line where they would hide it,
//           in tiers (region: letter-spaced italic caps; major and minor names: bold sans), each with
//           an optional short note under it;
//   callouts: live readings that follow their anchor (always drawn, never dropped for room);
//   streams: names set along a line, letter by letter round its curve (rivers and streams, in
//           water's colour), on the stretch that bends least and lies nearest level;
//   markers: dots at named points;
//   contours: polylines with a label at their middle, or labels alone on lines the view draws
//           (the time to the edge, W2: contourPolylines);
//   the clock: the date, top right;
// and the furniture in screen space: a legend, a scale bar, a north arrow and a credit line.
// Labels that would overlap a label already placed try other places round their anchor, then are
// left out, in the order given (put the important first).
//
// Every call places the labels afresh, as a still wants. Over a moving camera that makes them jump
// from one good place to another, so the page and the films give a memory (view/labelMemory.js),
// which keeps each label at its place on the ground and fades it when it must move.
//
// No DOM and no water: the caller gives the items, the projection and the scale.

const LEADER_TRIES = [[1, -1], [1, 1], [-1, -1], [-1, 1], [0, -1.4], [0, 1.4], [1.6, 0], [-1.6, 0]];   // offsets round the anchor, in leader lengths; chosen
const LEADER_PX = 20;        // px per 1000 px of the frame's height, a leader's length; chosen
const MARGIN_PX = 5;         // px per 1000 of height kept clear round a label; chosen
const EDGE_PX = 24;          // px per 1000 of height: no anchor nearer the frame's edge; chosen
const ALONG_TURN = 0.35;     // rad, the most a name along a line turns from one letter to the next; chosen
const ALONG_TILT = 1.5;      // rad, the steepest a name along a line may sit from level (a river running up the frame is named up it); chosen
const ALONG_SMOOTH = 3;      // samples (half a letter's height apart) averaged each side: the name follows the valley, not each meander; chosen
const STROKE_MIN_PX = 8;     // px per 1000 of height, a stroke's least length (a dam seen from far); chosen
const CAPTION_SHARE = 0.8;   // of the frame's width, a caption's lines at most (V2b); chosen (Claude (hub))
const LABEL_K_MAX = 0.9;     // the type's scale at most, a device pixel (a 1000 px tall frame's sizes at 0.9); chosen
const ALONG_STEP_PX = 6;     // px per 1000 of height between the places tried along a line; chosen

// Each look's type and colours. rgb as css strings. Sizes in px per 1000 px of the frame's height,
// so the tiers hold at 1080 and at 4K (Claude (hub) 2026-12-06), held to LABEL_K_MAX; a fifth smaller
// than first drawn (Brad 2026-12-07: too big at times).
export const ANNOTATION_STYLES = {
  // Brad's Venice archipelago maps: grey ground, one accent (cyan) for water only, white labels
  // with a dark halo, letter-spaced italic caps for regions, short cyan italic notes.
  venice: {
    font: "'Helvetica Neue', Arial, sans-serif",
    text: 'rgb(255,255,255)', halo: 'rgb(38,42,46)', haloPx: 3,
    accent: 'rgb(95,208,224)', water: 'rgb(64,170,190)', line: 'rgba(255,255,255,0.85)',
    tiers: { region: { size: 17, weight: 400, italic: true, caps: true, spacing: 0.32 },
      major: { size: 24, weight: 700, caps: true }, minor: { size: 11.5, weight: 600, caps: true },
      callout: { size: 14, weight: 600 }, note: { size: 11.5, weight: 400, italic: true },
      river: { size: 19, weight: 600, italic: true, spacing: 0.14 }, stream: { size: 12, weight: 600, italic: true, spacing: 0.1 },
      contour: { size: 15, weight: 600, caps: true }, clock: { size: 21, weight: 700, caps: true, spacing: 0.06 },
      caption: { size: 16, weight: 400 } },
    contourLine: 'rgb(245,245,240)', contourText: 'rgb(255,255,255)', waterText: 'rgb(150,228,240)', noteColour: 'rgb(95,208,224)', dot: 'rgb(255,255,255)', dotRing: 'rgb(38,42,46)',
    panel: null, furniture: 'rgb(255,255,255)', credit: 'rgba(255,255,255,0.75)',
  },
  // The flume's films: near black, the water as blue light, white type, thin magenta construction
  // lines for leaders, the scale and the frame.
  cyanotype: {
    font: "'Helvetica Neue', Arial, sans-serif",   // as Venice's (Brad 2026-12-07: Courier read too large and heavy)
    text: 'rgb(236,242,246)', halo: 'rgba(0,0,0,0.85)', haloPx: 2.5,
    accent: 'rgb(232,62,160)', water: 'rgb(120,170,200)', line: 'rgb(232,62,160)',
    tiers: { region: { size: 16, weight: 400, italic: true, caps: true, spacing: 0.32 },
      major: { size: 22, weight: 700, caps: true }, minor: { size: 11.5, weight: 600, caps: true },
      callout: { size: 14, weight: 600 }, note: { size: 11.5, weight: 400, italic: true },
      river: { size: 18, weight: 600, italic: true, spacing: 0.14 }, stream: { size: 12, weight: 600, italic: true, spacing: 0.1 },
      contour: { size: 15, weight: 600, caps: true }, clock: { size: 20, weight: 700, caps: true, spacing: 0.06 },
      caption: { size: 16, weight: 400 } },
    contourLine: 'rgb(232,62,160)', contourText: 'rgb(236,242,246)', waterText: 'rgb(170,214,238)', noteColour: 'rgb(150,200,228)', dot: 'rgb(236,242,246)', dotRing: 'rgb(232,62,160)',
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

// A name's letters, one by one, for setting it along a line: their widths, the space between them,
// the length of it all and the letters' height, px.
function measureAlong(g, st, it, k) {
  const tier = st.tiers[it.tier] ?? st.tiers.stream;
  setType(g, st, it.tier, k);
  g.letterSpacing = '0px';
  const chars = [...(tier.caps ? it.text.toUpperCase() : it.text)], sp = (tier.spacing ?? 0) * tier.size * k, h = tier.size * k;
  const cw = chars.map((c) => g.measureText(c).width), total = cw.reduce((a, b) => a + b, 0) + sp * (cw.length - 1);
  return { chars, cw, total, sp, h };
}
// The letters drawn where they were set: the halo under every letter first, then the letters, so no
// halo covers its neighbour.
function drawGlyphs(g, st, glyphs, h, k) {
  const colour = st.waterText ?? st.text;
  for (const pass of ['halo', 'fill']) for (const gl of glyphs) {
    g.save(); g.translate(gl.x, gl.y); g.rotate(gl.ang);
    if (pass === 'halo') { g.lineJoin = 'round'; g.lineWidth = st.haloPx * 2 * k; g.strokeStyle = st.halo; g.strokeText(gl.ch, 0, h * 0.35); }
    else { g.fillStyle = colour; g.fillText(gl.ch, 0, h * 0.35); }
    g.restore();
  }
}

// A label or callout measured: its words and note, their widths and the box round both, px.
function measurePoint(g, st, it, k) {
  setType(g, st, it.tier, k);
  const s = textOf(st, it.tier, it.text), w = g.measureText(s).width, h = (st.tiers[it.tier] ?? st.tiers.minor).size * k;
  let nw = 0, nh = 0, ns = null;
  if (it.note) { setType(g, st, 'note', k); ns = it.note; nw = g.measureText(ns).width; nh = st.tiers.note.size * 1.25 * k; }
  const bw = Math.max(w, nw), room = it.longest ? Math.max(bw, g.measureText(textOf(st, it.tier, it.longest)).width) : bw;   // room: of the longest its words may get
  return { s, w, h, ns, nw, nh, bw, room, bh: h + nh };
}
// It drawn: anchor a, at { x0, y0 (the box's corner), cx, cy (the leader's end), ox, oy (its side) }.
function drawPoint(g, st, it, a, at, m, k) {
  // Leader from the anchor to the label's near corner, and the anchor's dot.
  if (it.tier !== 'region' && (at.ox || at.oy)) {
    g.strokeStyle = st.line; g.lineWidth = 1 * k;
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(at.cx, at.cy); g.stroke();
  }
  if (it.marker !== false && it.tier !== 'region') {
    g.fillStyle = st.dotRing; g.beginPath(); g.arc(a[0], a[1], 3.6 * k, 0, Math.PI * 2); g.fill();
    g.fillStyle = it.tier === 'callout' ? st.accent : st.dot; g.beginPath(); g.arc(a[0], a[1], 2.4 * k, 0, Math.PI * 2); g.fill();
  }
  const side = at.ox > 0.3 ? 0 : at.ox < -0.3 ? 2 : 1;
  setType(g, st, it.tier, k);
  haloText(g, st, m.s, at.x0 + (m.bw - m.w) / 2 * side, at.y0 + m.h * 0.85, k, it.tier === 'callout' ? st.text : undefined);
  if (m.ns) {
    setType(g, st, 'note', k);
    haloText(g, st, m.ns, at.x0 + (m.bw - m.nw) / 2 * side, at.y0 + m.h + m.nh * 0.85, k, st.noteColour);
  }
}
// A time line's label measured, and drawn on its point q. The label is near-white; the line keeps
// its colour (Brad 2026-12-07).
function measureTime(g, st, it, k) {
  setType(g, st, 'contour', k);
  const s = textOf(st, 'contour', it.text);
  return { s, w: g.measureText(s).width, h: st.tiers.contour.size * k };
}
function drawTime(g, st, it, q, m, k) {
  setType(g, st, 'contour', k);
  haloText(g, st, m.s, q[0] - m.w / 2, q[1] + m.h * 0.35, k, it.colour ?? st.contourText ?? st.text);
}

// A name set along a line: the line projected, cut where it leaves the frame, walked in either
// direction (the one that reads left to right); each place along it scored by how much the letters
// turn and how far from level they sit, the best that hits nothing already placed drawn letter by
// letter. Returns whether it was placed.
function placeAlong(g, st, it, project, k, W, H, placed) {
  const { chars: s, cw, total, sp, h } = measureAlong(g, st, it, k);
  const edge = EDGE_PX * k, runs = [];
  let run = [];
  for (const p of it.path) {
    const q = project(p);
    if (q && q[0] > edge && q[1] > edge && q[0] < W - edge && q[1] < H - edge) run.push(q);
    else { if (run.length > 1) runs.push(run); run = []; }
  }
  if (run.length > 1) runs.push(run);
  // Each run resampled every half a letter's height and averaged, so the letters follow the line's
  // course rather than every bend in it.
  for (let n = 0; n < runs.length; n++) {
    const r = runs[n], step = h / 2, u = [r[0]];
    let carry = 0;
    for (let q = 1; q < r.length; q++) {
      const ax = r[q - 1][0], ay = r[q - 1][1], L = Math.hypot(r[q][0] - ax, r[q][1] - ay);
      for (let d = step - carry; d <= L; d += step) u.push([ax + (r[q][0] - ax) * d / L, ay + (r[q][1] - ay) * d / L]);
      carry = (carry + L) % step;
    }
    runs[n] = u.map((_, q) => {
      let x = 0, y = 0, c = 0;
      for (let o = Math.max(0, q - ALONG_SMOOTH); o <= Math.min(u.length - 1, q + ALONG_SMOOTH); o++) { x += u[o][0]; y += u[o][1]; c++; }
      return [x / c, y / c];
    });
  }
  let best = null;
  for (const r0 of runs) for (const r of [r0, r0.slice().reverse()]) {
    const acc = [0]; for (let q = 1; q < r.length; q++) acc.push(acc[q - 1] + Math.hypot(r[q][0] - r[q - 1][0], r[q][1] - r[q - 1][1]));
    const len = acc[acc.length - 1]; if (len < total * 1.05) continue;
    let seg = 0;
    const at = (d) => {   // the point at distance d along r
      d = Math.min(len, Math.max(0, d));
      if (d < acc[seg]) seg = 0;
      while (seg < r.length - 2 && acc[seg + 1] < d) seg++;
      const t = (d - acc[seg]) / Math.max(1e-6, acc[seg + 1] - acc[seg]);
      return [r[seg][0] + (r[seg + 1][0] - r[seg][0]) * t, r[seg][1] + (r[seg + 1][1] - r[seg][1]) * t];
    };
    for (let d0 = 0; d0 + total <= len; d0 += ALONG_STEP_PX * k) {
      const a0 = at(d0), a1 = at(d0 + total);
      // Read left to right; up the frame where it runs nearly upright (the other direction has the rest).
      if (Math.abs(a1[0] - a0[0]) > 0.2 * total ? a1[0] < a0[0] : a1[1] > a0[1]) continue;
      const glyphs = []; let d = d0, turn = 0, tilt = 0, ok = true, prev = null;
      for (let c = 0; c < cw.length; c++) {
        seg = 0;
        const p = at(d), e = at(d + cw[c]), ang = Math.atan2(e[1] - p[1], e[0] - p[0]);
        if (Math.abs(ang) > ALONG_TILT) { ok = false; break; }
        if (prev !== null) { const dt = Math.abs(ang - prev); if (dt > ALONG_TURN) { ok = false; break; } turn += dt; }
        tilt += Math.abs(ang); prev = ang;
        const mx = (p[0] + e[0]) / 2, my = (p[1] + e[1]) / 2;
        const hx = Math.abs(Math.cos(ang)) * cw[c] / 2 + Math.abs(Math.sin(ang)) * h / 2, hy = Math.abs(Math.sin(ang)) * cw[c] / 2 + Math.abs(Math.cos(ang)) * h / 2;
        glyphs.push({ ch: s[c], w: cw[c], x: p[0], y: p[1], ang, box: { x0: mx - hx - MARGIN_PX * k * 0.5, x1: mx + hx + MARGIN_PX * k * 0.5, y0: my - hy - MARGIN_PX * k * 0.5, y1: my + hy + MARGIN_PX * k * 0.5 } });
        d += cw[c] + sp;
      }
      if (!ok || glyphs.some((gl) => placed.some((b) => overlaps(b, gl.box)))) continue;
      const mid = Math.abs((d0 + total / 2) / len - 0.5);
      const score = turn + 0.5 * tilt / cw.length + 0.3 * mid;
      if (!best || score < best.score) best = { score, glyphs };
    }
  }
  if (!best) return false;
  drawGlyphs(g, st, best.glyphs, h, k);
  for (const gl of best.glyphs) placed.push(gl.box);
  return true;
}

export const annotationScale = (H, dpr) => Math.min(H / 1000, LABEL_K_MAX * (dpr ?? Math.max(1, H / 1080)));

// g: a 2D context W x H. opts: { style (a key of ANNOTATION_STYLES or a style), project(at) ->
// [x, y] in px or null, k (px scale: the frame's height over 1000 unless given), labels, callouts, streams
// ([{ text, tier: 'river' | 'stream', path: [[x, y, z], ...] }], streamPaths), contours, legend,
// metresPerPixel (at the subject, for the scale bar), north (radians on screen from up, clockwise),
// credit, clock (the date's words, top right), caption ({ text, alpha }, top left), frame,
// typeScale and captionScale (a film's larger type) }. Over a moving camera also: memory
// (createLabelMemory, view/labelMemory.js), time (s), scene (anything that changes with the landscape,
// the look or the view), probes (ground points near the middle, to tell a cut), and for a film ahead
// and soon (the coming views). A callout then needs a key that stays the same while its words change.
export function drawAnnotations(g, W, H, opts) {
  const st0 = typeof opts.style === 'string' ? ANNOTATION_STYLES[opts.style] : opts.style;
  if (!st0) throw new Error(`no annotation style ${opts.style}`);
  // A film's type larger than the page's (V2: at 1920 the page's sizes are too small for a phone):
  // every tier and its halo times typeScale, the caption times captionScale (typeScale's when not given).
  const ts = opts.typeScale ?? 1, cs = opts.captionScale ?? ts;
  const st = ts === 1 && cs === 1 ? st0 : { ...st0, haloPx: st0.haloPx * Math.sqrt(ts),
    tiers: Object.fromEntries(Object.entries(st0.tiers).map(([n, t]) => [n, { ...t, size: t.size * (n === 'caption' ? cs : ts) }])) };
  // The type's scale: the frame's height over 1000, held to LABEL_K_MAX a device pixel (opts.dpr: the
  // page's pixel ratio, or a still's height over 1080), so labels never grow large on a big window
  // (Brad 2026-12-07: all looks).
  const k = opts.k ?? annotationScale(H, opts.dpr), project = opts.project;
  const placed = [], drawn = { labels: 0, dropped: 0, callouts: 0, streams: 0, streamsDropped: 0 };
  g.save();
  g.textBaseline = 'alphabetic';

  // The date, top right in the look's type: kept clear before anything else is placed.
  let clockW = 0;
  const clockBoxes = [];
  if (opts.clock) {
    setType(g, st, 'clock', k);
    const s = textOf(st, 'clock', opts.clock), w = g.measureText(s).width, h = st.tiers.clock.size * k, x = W - 30 * k - w, y = 30 * k + h;
    haloText(g, st, s, x, y, k);
    clockBoxes.push({ x0: x - MARGIN_PX * k, x1: W, y0: 0, y1: y + MARGIN_PX * k * 2 });
    placed.push(...clockBoxes);
    clockW = w + 30 * k;
    drawn.clock = s;
  }
  // A caption, top left in the look's type, a size above the minor names, faded by its alpha (0-1);
  // wrapped to CAPTION_SHARE of the frame's width, and short of the clock (V2b: in the tall reel a
  // caption ran off the frame); kept clear before anything else is placed. The legend moves below it.
  const captionLayout = (caption) => {
    if (!(caption?.text && (caption.alpha ?? 1) > 0)) return null;
    setType(g, st, 'caption', k);
    const h = st.tiers.caption.size * k, x = 30 * k, room = Math.min(CAPTION_SHARE * W, W - x - clockW - 20 * k), lines = [];
    for (const word of caption.text.split(/\s+/)) {
      const tryLine = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
      if (lines.length && g.measureText(tryLine).width <= room) lines[lines.length - 1] = tryLine; else lines.push(word);
    }
    const w = Math.max(...lines.map((ln) => g.measureText(ln).width)), y = 30 * k + h + (lines.length - 1) * h * 1.3;
    return { lines, h, x, y, box: { x0: 0, x1: x + w + MARGIN_PX * k, y0: 0, y1: y + MARGIN_PX * k * 2 } };
  };
  let captionBottom = 0;
  const cap = captionLayout(opts.caption);
  if (cap) {
    g.save(); g.globalAlpha = Math.min(1, Math.max(0, opts.caption.alpha ?? 1));
    cap.lines.forEach((ln, q) => haloText(g, st, ln, cap.x, 30 * k + cap.h + q * cap.h * 1.3, k));
    g.restore();
    placed.push(cap.box);
    captionBottom = cap.y + 10 * k;
    drawn.caption = opts.caption.text; drawn.captionLines = cap.lines.length;
  }
  // Strokes (the dams on the ponds overlay): short white lines on a dark halo, under the labels.
  for (const sk of opts.strokes ?? []) {
    const a = project(sk.a), b = project(sk.b);
    if (!a || !b) continue;
    const lenPx = Math.max(STROKE_MIN_PX * k, Math.hypot(b[0] - a[0], b[1] - a[1])), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const ex = Math.cos(ang) * lenPx / 2, ey = Math.sin(ang) * lenPx / 2;
    g.lineCap = 'round';
    for (const [col, wd] of [[st.halo, 5], [st.text, 2.5]]) { g.strokeStyle = col; g.lineWidth = wd * k; g.beginPath(); g.moveTo(mx - ex, my - ey); g.lineTo(mx + ex, my + ey); g.stroke(); }
    drawn.strokes = (drawn.strokes ?? 0) + 1;
  }
  // Contours first, under the labels: lines with their label at the longest straight run.
  for (const c of opts.contours ?? []) {
    g.setLineDash(c.dash ? c.dash.map((d) => d * k) : []); g.lineJoin = 'round';
    for (const line of c.lines) {
      drawn.contourLines = (drawn.contourLines ?? 0) + 1;
      g.beginPath(); let on = false;
      for (const p of line) { const q = project(p); if (!q) { on = false; continue; } if (on) g.lineTo(q[0], q[1]); else { g.moveTo(q[0], q[1]); on = true; } }
      // A thin halo under the line, so it holds on the pale ridges as on the dark valleys.
      g.strokeStyle = st.halo; g.lineWidth = ((c.width ?? 1.2) + 1.6) * k; g.stroke();
      g.strokeStyle = c.colour ?? st.accent; g.lineWidth = (c.width ?? 1.2) * k; g.stroke();
    }
    g.setLineDash([]);
    // Its label at labelAt, or at the first of labelAlong (points along its lines, the likeliest
    // first) where it fits inside the frame and hits nothing already placed.
    const cands = c.label ? (c.labelAt ? [c.labelAt] : c.labelAlong ?? []) : [];
    if (!cands.length || opts.memory) continue;
    const it = { text: c.label, colour: c.labelColour }, m = measureTime(g, st, it, k);
    for (const at of cands) {
      const q = project(at); if (!q) continue;
      const box = { x0: q[0] - m.w / 2 - MARGIN_PX * k, x1: q[0] + m.w / 2 + MARGIN_PX * k, y0: q[1] - m.h, y1: q[1] + MARGIN_PX * k };
      const inside = box.x0 >= EDGE_PX * k && box.y0 >= EDGE_PX * k && box.x1 <= W - EDGE_PX * k && box.y1 <= H - EDGE_PX * k;
      if (inside && !placed.some((b) => overlaps(b, box))) { placed.push(box); drawTime(g, st, it, q, m, k); drawn.contourLabels = (drawn.contourLabels ?? 0) + 1; break; }
    }
  }

  // Callouts, then the names along streams, then labels (callouts are never dropped).
  const callouts = (opts.callouts ?? []).map((c) => ({ ...c, tier: 'callout', must: true }));
  if (opts.memory) drawRemembered(g, st, k, W, H, opts, callouts, placed, clockBoxes, captionLayout, drawn);
  const items = opts.memory ? [] : [...callouts, { streams: true }, ...(opts.labels ?? [])];
  for (const it of items) {
    if (it.streams) {
      for (const sn of opts.streams ?? []) { if (placeAlong(g, st, sn, project, k, W, H, placed)) drawn.streams++; else drawn.streamsDropped++; }
      continue;
    }
    const a = project(it.at);
    if (!a) continue;
    // Labels anchored near the frame's edge are left out (their dot would sit on it); a callout is
    // drawn while its anchor is in the frame at all (V2b), its box moved inside below.
    const edge = it.must ? 0 : EDGE_PX * k;
    if (a[0] < edge || a[1] < edge || a[0] > W - edge || a[1] > H - edge) continue;
    const m = measurePoint(g, st, it, k), { bw, bh } = m;
    const lead = it.tier === 'region' ? 0 : LEADER_PX * k;
    // Region names sit on their anchor; the rest try places round it on a leader.
    const tries = it.tier === 'region' ? [[0, 0]] : (it.marker === false ? [[0, 0], ...LEADER_TRIES] : LEADER_TRIES);
    let box = null, at = null;
    // Every place round the anchor: the first inside the frame and clear of the rest; a callout (never
    // dropped) takes the first inside the frame however crowded, and failing that the first place
    // moved back inside it (V2b: a callout ran off the tall reel's right edge).
    const cands = tries.map(([ox, oy]) => {
      const cx = a[0] + ox * lead, cy = a[1] + oy * lead;
      const x0 = ox > 0.3 ? cx : ox < -0.3 ? cx - bw : cx - bw / 2;
      const y0 = oy > 0.3 ? cy : oy < -0.3 ? cy - bh : cy - bh / 2;
      const b = { x0: x0 - MARGIN_PX * k, x1: x0 + bw + MARGIN_PX * k, y0: y0 - MARGIN_PX * k, y1: y0 + bh + MARGIN_PX * k };
      return { b, at: { x0, y0, cx, cy, ox, oy }, inside: b.x0 >= 0 && b.y0 >= 0 && b.x1 <= W && b.y1 <= H, clear: !placed.some((p) => overlaps(p, b)) };
    });
    let pick = cands.find((c) => c.inside && c.clear) ?? (it.must ? cands.find((c) => c.inside) : null);
    if (!pick && it.must) {
      const c = cands[0], mg = MARGIN_PX * k;
      const sx = Math.min(0, W - c.b.x1) + Math.max(0, -c.b.x0), sy = Math.min(0, H - c.b.y1) + Math.max(0, -c.b.y0);
      const x0 = c.at.x0 + sx, y0 = c.at.y0 + sy;
      pick = { b: { x0: x0 - mg, x1: x0 + bw + mg, y0: y0 - mg, y1: y0 + bh + mg },
        at: { ...c.at, x0, y0, cx: Math.min(Math.max(a[0], x0), x0 + bw), cy: Math.min(Math.max(a[1], y0), y0 + bh) } };
    }
    if (pick) { box = pick.b; at = pick.at; }
    if (!box) { drawn.dropped++; continue; }
    placed.push(box);
    drawPoint(g, st, it, a, at, m, k);
    if (it.tier === 'callout') drawn.callouts++; else drawn.labels++;
  }
  g.letterSpacing = '0px';

  // Furniture.
  const fc = st.furniture;
  // Legend, top left: a swatch (or dot) and a word each.
  if (opts.legend?.length) {
    g.font = `${400} ${11 * k}px ${st.font}`;
    let y = 30 * k + captionBottom;
    for (const e of opts.legend) {
      if (e.title) { g.fillStyle = st.text; g.fillText(e.name, 30 * k, y); y += 17 * k; continue; }   // a heading, no swatch
      if (e.dot) { g.fillStyle = e.colour; g.beginPath(); g.arc(30 * k + 7 * k, y - 4 * k, 3 * k, 0, Math.PI * 2); g.fill(); }
      else if (e.line) { g.strokeStyle = e.colour; g.lineWidth = 3 * k; g.beginPath(); g.moveTo(30 * k, y - 4 * k); g.lineTo(44 * k, y - 4 * k); g.stroke(); }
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
    const cw = g.measureText(opts.credit).width;
    g.fillText(opts.credit, W - 24 * k - cw, H - 16 * k);
    placed.push({ x0: W - 24 * k - cw, x1: W - 24 * k, y0: H - 16 * k - 8.5 * k, y1: H - 16 * k });
  }
  if (opts.frame) {   // the flume's construction lines: a thin frame inset from the edge
    g.strokeStyle = st.line; g.lineWidth = 1 * k; g.strokeRect(12 * k, 12 * k, W - 24 * k, H - 24 * k);
  }
  g.restore();
  drawn.boxes = placed;   // everything placed, for the checks (V2b: nothing crosses the frame)
  return drawn;
}

// The labels kept in place by opts.memory: the same items, in the same order (the time lines' labels
// first, then callouts, names along streams, labels), measured and drawn as above.
function drawRemembered(g, st, k, W, H, opts, callouts, placed, clockBoxes, captionLayout, drawn) {
  const spot = (at) => `${at[0].toFixed(0)},${at[2].toFixed(0)}`, items = [];
  for (const c of opts.contours ?? []) if (c.label) items.push({ key: `time ${c.label}`, kind: 'time', it: { text: c.label, colour: c.labelColour, first: c.labelAt ? [c.labelAt] : c.labelAlong ?? [], on: c.on ?? c.lines } });
  for (const it of callouts) items.push({ key: `callout ${it.key ?? `${it.text} ${spot(it.at)}`}`, kind: 'point', must: true, it });
  for (const it of opts.streams ?? []) items.push({ key: `along ${it.text}`, kind: 'along', it });
  for (const it of opts.labels ?? []) items.push({ key: `label ${it.text} ${spot(it.at)}`, kind: 'point', it });
  const kept = new Map(), once = (what, it, f) => { const key = `${what}|${it.tier}|${it.text}|${it.note ?? ''}`; if (!kept.has(key)) kept.set(key, f()); return kept.get(key); };
  const now = opts.memory.draw({
    g, st, k, W, H, opts, items, fixed: placed.slice(), clockBoxes, captionBox: (c) => captionLayout(c)?.box ?? null,
    look: { LEADER_TRIES, LEADER_PX, MARGIN_PX, EDGE_PX, ALONG_TURN, ALONG_TILT, ALONG_SMOOTH },
    measure: (it) => once('m', it, () => (it.on ? measureTime(g, st, it, k) : measurePoint(g, st, it, k))),
    measureAlong: (it) => once('a', it, () => measureAlong(g, st, it, k)),
    drawAlong: (glyphs, h, it) => { setType(g, st, it.tier, k); g.letterSpacing = '0px'; drawGlyphs(g, st, glyphs, h, k); },
    drawPoint: (it, a, at, m) => drawPoint(g, st, it, a, at, m, k),
    drawTime: (it, q, m) => drawTime(g, st, it, q, m, k),
  });
  placed.push(...now.boxes);
  const count = (f) => new Set(now.items.filter(f).map((e) => e.key)).size;
  Object.assign(drawn, { items: now.items, restless: now.restless, dropped: now.dropped, callouts: count((e) => e.key.startsWith('callout')), streams: count((e) => e.kind === 'along'),
    labels: count((e) => e.key.startsWith('label')), contourLabels: count((e) => e.kind === 'time') });
  drawn.streamsDropped = (opts.streams?.length ?? 0) - drawn.streams;
}

// The names of a scene's streams, each set along its inked line (Claude (hub) 2026-12-07: a dot and a
// leader suit summits, not rivers): a name's lines (inkLines) chained downstream into paths, the
// longest kept. Names draining at least RIVER_SHARE of the most are the river tier, the rest the
// stream tier; largest first, so the rivers are placed first.
const RIVER_SHARE = 0.25;   // of the largest drainage area; chosen
export function streamPaths(lines, { minLengthM = 600, joinM = 80 } = {}) {
  // Each line's next of the same name: the line it runs into if that has its name, else the line of
  // its name that starts nearest its end, within joinM (NHD's lines meet where the cells may not).
  const byId = new Map(lines.map((l) => [l.id, l])), into = new Set(), nextOf = new Map();
  for (const l of lines) {
    if (!l.name) continue;
    let n = byId.get(l.next);
    if (!(n && n.name === l.name)) {
      n = null; const e = l.pts[l.pts.length - 1]; let bd = joinM;
      for (const m of lines) {
        if (m === l || m.name !== l.name) continue;
        const d = Math.hypot(m.pts[0][0] - e[0], m.pts[0][2] - e[2]);
        if (d < bd) { bd = d; n = m; }
      }
    }
    if (n) { nextOf.set(l.id, n); into.add(n.id); }
  }
  const best = new Map();
  for (const l of lines) {
    if (!l.name || into.has(l.id)) continue;   // start at the head of each run of a name
    const pts = [], seen = new Set();
    let area = 0;
    for (let c = l; c && !seen.has(c.id); c = nextOf.get(c.id)) {
      seen.add(c.id); area = Math.max(area, c.area);
      for (const p of c.pts) { const q = pts[pts.length - 1]; if (!q || Math.hypot(q[0] - p[0], q[2] - p[2]) > 1e-3) pts.push(p); }
    }
    let len = 0; for (let q = 1; q < pts.length; q++) len += Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][2] - pts[q - 1][2]);
    const b = best.get(l.name);
    if (len >= minLengthM && (!b || len > b.length)) best.set(l.name, { text: l.name, path: pts, length: len, area: Math.max(area, b?.area ?? 0) });
    else if (b) b.area = Math.max(b.area, area);
  }
  const out = [...best.values()].sort((p, q) => q.area - p.area);
  out.forEach((e) => { e.tier = e.area >= RIVER_SHARE * out[0].area ? 'river' : 'stream'; });
  return out;
}

// The streams inked for the map looks (Claude (hub) 2026-12-06: continuous lines, not the wet
// cells): a scene's NHD flowlines (scenes/<name>/nhd-flowlines.json, cells on the scene's grid)
// on the model's grid (N cells of dx m; the scene's grid sceneN), each smoothed by Chaikin's corner
// cutting (SMOOTH_PASSES) and set on the ground (bilinear), with its name, Strahler order, drainage
// area (km²) and the line it runs into (next: the id, a flowline's index, or null).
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
    const next = best ? owner.get(best[1] * sceneN + best[0]) : null;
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
    out.push({ id: n, next, name: l.name ?? null, order: l.order ?? 1, area: l.areaKm2 ?? 0, pts: p.map(([x, z]) => [x, H(x, z), z]) });
  });
  return out;
}

// The lines of a field at a mark (the time to the edge, s; NaN, Infinity or 0 where it has none):
// traced cell centre to cell centre by marching squares on log10 of the field (so a line sits
// where the field crosses its mark, within a cell, the field itself not blurred), joined into
// polylines, those shorter than minLengthM left out (the field's fragments), then smoothed by Chaikin's
// corner cutting (passes, as the inked streams) and set on the ground (a cell's height).
// Returns [[[x, y, z], ...], ...], longest first.
const CONTOUR_MIN_M = 1000;   // m; time lines shorter than this are left out (Claude (hub) 2026-12-07: the fragments read as scribbles); chosen
export function contourPolylines(field, N, dx, ground, mark, { minLengthM = CONTOUR_MIN_M, passes = 2, bandCells = 0 } = {}) {
  let lv = Math.log10(mark), val = (k) => { const t = field[k]; return Number.isFinite(t) && t > 0 ? Math.log10(t) : NaN; };
  if (bandCells > 0) {
    // The band's boundary smoothed: whether each cell's water reaches the edge within the mark (1)
    // or not (0: later, or no way out), averaged over the (2 bandCells + 1)^2 cells round it; the
    // line where that average is a half. The times are not blurred; the band's edge is.
    const S = new Float64Array((N + 1) * (N + 1));
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const t = field[j * N + i]; S[(j + 1) * (N + 1) + i + 1] = (Number.isFinite(t) && t <= mark ? 1 : 0) + S[j * (N + 1) + i + 1] + S[(j + 1) * (N + 1) + i] - S[j * (N + 1) + i]; }
    const R = bandCells, band = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const i0 = Math.max(0, i - R), i1 = Math.min(N, i + R + 1), j0 = Math.max(0, j - R), j1 = Math.min(N, j + R + 1);
      band[j * N + i] = (S[j1 * (N + 1) + i1] - S[j0 * (N + 1) + i1] - S[j1 * (N + 1) + i0] + S[j0 * (N + 1) + i0]) / ((i1 - i0) * (j1 - j0));
    }
    lv = 0.5; val = (k) => band[k];
  }
  const hId = (i, j) => 2 * (j * N + i), vId = (i, j) => 2 * (j * N + i) + 1;
  const pt = new Map(), segs = [];
  const at = (id, x0, z0, x1, z1, a, b) => { if (!pt.has(id)) { const t = (lv - a) / (b - a); pt.set(id, [x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]); } return id; };
  for (let j = 0; j + 1 < N; j++) for (let i = 0; i + 1 < N; i++) {
    const a = val(j * N + i), b = val(j * N + i + 1), c = val((j + 1) * N + i + 1), d = val((j + 1) * N + i);
    if (Number.isNaN(a + b + c + d)) continue;
    const ia = a >= lv, ib = b >= lv, ic = c >= lv, id = d >= lv;
    if (ia === ib && ib === ic && ic === id) continue;
    const X = (q) => (q + 0.5) * dx, e = [];
    if (ia !== ib) e[0] = at(hId(i, j), X(i), X(j), X(i + 1), X(j), a, b);
    if (ib !== ic) e[1] = at(vId(i + 1, j), X(i + 1), X(j), X(i + 1), X(j + 1), b, c);
    if (id !== ic) e[2] = at(hId(i, j + 1), X(i), X(j + 1), X(i + 1), X(j + 1), d, c);
    if (ia !== id) e[3] = at(vId(i, j), X(i), X(j), X(i), X(j + 1), a, d);
    const got = [0, 1, 2, 3].filter((q) => e[q] !== undefined);
    if (got.length === 2) segs.push([e[got[0]], e[got[1]]]);
    else if (got.length === 4) {   // a saddle: the centre decides which corners join
      if (((a + b + c + d) / 4 >= lv) === ia) { segs.push([e[0], e[1]], [e[2], e[3]]); } else { segs.push([e[0], e[3]], [e[1], e[2]]); }
    }
  }
  const by = new Map();
  segs.forEach((s, n) => { for (const id of s) { const l = by.get(id); if (l) l.push(n); else by.set(id, [n]); } });
  const used = new Uint8Array(segs.length), lines = [];
  const walk = (n, from) => {
    const ids = [from];
    let cur = n, id = from;
    while (cur !== undefined && !used[cur]) {
      used[cur] = 1;
      const s = segs[cur], next = s[0] === id ? s[1] : s[0];
      ids.push(next); id = next;
      cur = (by.get(id) ?? []).find((m) => !used[m]);
    }
    return ids;
  };
  // Open lines from their ends first, then the closed ones.
  for (const [id, l] of by) if (l.length === 1 && !used[l[0]]) lines.push(walk(l[0], id));
  segs.forEach((s, n) => { if (!used[n]) lines.push(walk(n, s[0])); });
  const out = [];
  for (const ids of lines) {
    let p = ids.map((id) => pt.get(id));
    let len = 0; for (let m = 1; m < p.length; m++) len += Math.hypot(p[m][0] - p[m - 1][0], p[m][1] - p[m - 1][1]);
    if (len < minLengthM) continue;
    for (let q = 0; q < passes; q++) {
      const r = [p[0]];
      for (let m = 0; m + 1 < p.length; m++) { const a = p[m], b = p[m + 1]; r.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]); }
      r.push(p[p.length - 1]); p = r;
    }
    out.push(p.map(([x, z]) => { const i = Math.min(N - 1, Math.max(0, Math.floor(x / dx))), j = Math.min(N - 1, Math.max(0, Math.floor(z / dx))); return [x, ground ? ground[j * N + i] : 0, z]; }));
  }
  return out.sort((u, v) => v.length - u.length);
}
