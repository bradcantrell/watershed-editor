// Labels that stay put while the camera moves. A label is fixed to its place on the ground and
// moves only as the camera moves that place. When the place fails it fades out, and it fades in
// again at a new one. It never slides or snaps.
//
// drawAnnotations (view/annotations.js) places every label afresh on each call, which is right for
// a still. Given one of these as opts.memory, and opts.time in seconds, it calls draw() here for the
// labels instead. What is kept for each label showing:
//   a name along a line: the distance along the WORLD path of its middle, the length of path it is
//     smoothed over and the reading direction. All in metres, so the frame's edge cutting the line
//     cannot shift the letters. The letters keep their spacing on the screen;
//   a label on a leader or a callout: its offset from its anchor, in px;
//   a time line's label: its point on the ground.
// The leaf moves, and its marker follows every bend of the stream. Its words are held to a smoothed
// place instead (textAt, view.leafEased), and the leader runs from them to the marker.
// A place is kept while it still works, by looser limits than a new place must meet. A better place
// elsewhere is never a reason to move. Labels already showing claim their room before new ones.
//
// A film knows its camera beforehand: opts.ahead() gives the coming views, and a new place is then
// chosen for how long it will last. opts.soon is the view a fade from now, so a label is gone by the
// time its place fails. A view: { project, inS (s from now), caption, and the anchors that move }.
//
// No DOM and no water. The page and render_movie each keep a memory of their own.

export const LABEL_FADE_S = 0.4;   // s, a label's fade in or out; chosen
export const LEAF_WORDS_S = 1;     // s each side that the leaf's place is averaged over for its words (a raised cosine, about as smooth as 0.7 s evenly); chosen
const AWAY_S = 1;            // s a label stays away after it has faded out; chosen
const MIN_STAY_S = 2;        // s a new place must last, where the coming views are known, and must have before the film ends; chosen
const LIFE_SHARE = 0.9;      // places lasting at least this share of the longest are judged on their looks; chosen
const RETRY_S = 0.25;        // s between searches for a label that found no place; chosen
const MAX_STEP_S = 0.1;      // s, the most time one drawing counts for in a fade (a page back from a rest); chosen
const SETTLE_S = AWAY_S + RETRY_S + LABEL_FADE_S;   // s after the last change until nothing more can come of it
const HOLD_TURN = 0.6;       // rad between two letters before a showing name lets go (a new one: ALONG_TURN, 0.35); chosen
const HOLD_TILT = 1.75;      // rad from level before it lets go (a new one: ALONG_TILT, 1.5); chosen
const CUT_SHARE = 0.25;      // of the frame's height: ground near the middle moving this far in one drawing is a cut; chosen
const LINE_NEAR_PX = 4;      // px per 1000 of height: a traced-again line this near a label's point is still its line; chosen
const PATH_STEP_M = 4;       // m between the samples of a path; chosen
const PATH_SAMPLES_MAX = 6000;   // of one path; chosen
const WALK_MAX = 400;        // samples walked each way from a name's middle, at most; chosen
const CALLOUT_SHIFTS = [0.25, 0.75, 0, 1];   // where along a callout set over or under its anchor the leader meets it, besides its middle; chosen
const MOVING_LEADS = [1, 2, 3];   // leader lengths tried for words that glide beside a moving marker; chosen
const MARKER_CLEAR_PX = 13;       // px per 1000 of height kept between such words and the marker (a new place: MARKER_ROOM_PX); chosen
const MARKER_ROOM_PX = 22;        // chosen
const TIME_PLACES = 19;      // places tried along each time line; chosen
const TIME_LINES = 5;        // the longest lines tried; chosen

const hits = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inside = (b, W, H, e = 0) => b.x0 >= e && b.y0 >= e && b.x1 <= W - e && b.y1 <= H - e;
const grown = (b, m) => ({ x0: b.x0 - m, x1: b.x1 + m, y0: b.y0 - m, y1: b.y1 + m });

// A path as even samples with their running sums, so the mean over any stretch of it costs two
// look-ups and varies smoothly along it.
const models = new WeakMap();
function pathModel(path) {
  let m = models.get(path);
  if (m) return m;
  const along = [0];
  for (let q = 1; q < path.length; q++) along.push(along[q - 1] + Math.hypot(path[q][0] - path[q - 1][0], path[q][2] - path[q - 1][2]));
  const L = along[along.length - 1], n = Math.max(2, Math.min(PATH_SAMPLES_MAX, Math.ceil(L / PATH_STEP_M)) + 1), ds = L / (n - 1);
  const P = new Float64Array(3 * n), S = new Float64Array(3 * n);
  for (let i = 0, q = 0; i < n; i++) {
    const s = i * ds;
    while (q < path.length - 2 && along[q + 1] < s) q++;
    const u = Math.min(1, Math.max(0, (s - along[q]) / Math.max(1e-9, along[q + 1] - along[q])));
    for (let c = 0; c < 3; c++) {
      P[3 * i + c] = path[q][c] + (path[q + 1][c] - path[q][c]) * u;
      if (i) S[3 * i + c] = S[3 * i - 3 + c] + (P[3 * i + c] + P[3 * i - 3 + c]) / 2;
    }
  }
  const read = (A, f, c) => { const i = Math.min(n - 2, Math.max(0, Math.floor(f))); return A[3 * i + c] + (A[3 * i + 3 + c] - A[3 * i + c]) * (f - i); };
  m = {
    L, n, ds, at: (i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]],
    // The mean of the path over r metres each side of s, less near its ends.
    mean(s, r) {
      const f = s / ds, w = Math.min(r, s, L - s) / ds;
      return w < 0.5 ? [read(P, f, 0), read(P, f, 1), read(P, f, 2)] : [0, 1, 2].map((c) => (read(S, f + w, c) - read(S, f - w, c)) / (2 * w));
    },
  };
  models.set(path, m);
  return m;
}

export function createLabelMemory() {
  let list = [], waits = new Map(), last = null, sig = null, probes = null, changed = 0;
  const clear = () => { list = []; waits = new Map(); last = null; probes = null; };

  // kit: from drawAnnotations. { g, st, k, W, H, opts, fixed (boxes of the clock and the caption),
  // captionBox(caption), items, look (its constants), measure, measureAlong, drawPoint, drawTime, drawAlong }
  function draw(kit) {
    const { k, W, H, opts, look } = kit, margin = look.MARGIN_PX * k, edge = look.EDGE_PX * k, t = opts.time ?? 0;
    // Another look, landscape, view or size, or a cut: start again.
    const now = [W, H, k, opts.typeScale ?? 1, opts.style, opts.scene].map(String).join('|');
    const seen = (opts.probes ?? []).map((p) => ({ p, q: opts.project(p) }));
    let moved = 0;
    if (probes) for (const { p, q } of probes) { const r = opts.project(p); moved = Math.max(moved, q && r ? Math.hypot(r[0] - q[0], r[1] - q[1]) : q ? Infinity : 0); }
    if (now !== sig || moved > CUT_SHARE * H) clear();
    if (moved > 0.01) changed = t;
    sig = now; probes = seen;
    const first = last === null, dt = first ? 0 : Math.min(MAX_STEP_S, Math.max(0, t - last));
    if (first) changed = t;
    last = t;

    const nowView = { project: opts.project };
    const anchorOf = (it, view) => (it.ahead && view[it.ahead]) || it.at;
    const wordsOf = (it, view) => (it.textAhead && view[it.textAhead]) || it.textAt;   // where moving words are held, or undefined

    // Where a label at a place falls in a view: { boxes: [{ box (with its margin), tight }], ... },
    // or null where it cannot be drawn (behind the camera, past the line's end, letters turned too far).
    // loose: false (a new place's limits), true (a showing label's), 'any' (one fading out has none).
    function lay(item, place, view, loose) {
      if (item.kind === 'along') return layAlong(item, place, view, loose);
      const a = view.project(item.kind === 'time' ? place.at : anchorOf(item.it, view));
      if (!a) return null;
      const m = kit.measure(item.it);
      if (item.kind === 'time') {
        const tight = { x0: a[0] - m.w / 2, x1: a[0] + m.w / 2, y0: a[1] - m.h / 2, y1: a[1] + m.h / 2 };
        return { a, m, x: a[0], y: a[1], boxes: [{ tight, box: { x0: tight.x0 - margin, x1: tight.x1 + margin, y0: a[1] - m.h, y1: a[1] + margin } }] };
      }
      const wordsAt = wordsOf(item.it, view), b = wordsAt ? view.project(wordsAt) : a;
      if (!b) return null;
      // The edge beside the leader stays where it is when the words change their width.
      const x0 = b[0] + (place.right ? place.dx1 - m.bw : place.dx), y0 = b[1] + place.dy, words = { x0, y0, x1: x0 + m.bw, y1: y0 + m.bh };
      // The room they take is that of their longest (it.longest), so words that grow need no new place.
      const tight = place.right ? { ...words, x0: words.x1 - m.room } : { ...words, x1: x0 + m.room };
      // The leader ends at the label's corner; from moving words, at their nearest point to the marker.
      const cx = wordsAt ? Math.min(words.x1, Math.max(words.x0, a[0])) : a[0] + place.lx, cy = wordsAt ? Math.min(words.y1, Math.max(words.y0, a[1])) : a[1] + place.ly;
      return { a, m, held: b, near: wordsAt ? Math.hypot(a[0] - cx, a[1] - cy) : null, x: place.right ? x0 + m.bw : x0, y: y0, at: { x0, y0, cx, cy, ox: place.ox, oy: place.oy }, boxes: [{ tight, box: grown(tight, margin) }] };
    }

    function layAlong(item, place, view, loose) {
      const { cw, total, sp, h, chars } = kit.measureAlong(item.it), path = pathModel(item.it.path), half = total / 2;
      const c = view.project(path.mean(place.s, place.r));
      if (!c) return null;
      // The line each way from the middle, at fixed points of the ground, to the name's ends.
      const walk = (sign) => {
        const pts = [c]; let d = 0;
        for (let j = 1; j <= WALK_MAX; j++) {
          const s = place.s + sign * j * place.step;
          if (s < 0 || s > path.L) return null;
          const q = view.project(path.mean(s, place.r)), o = pts[pts.length - 1];
          if (!q) return null;
          pts.push(q); d += Math.hypot(q[0] - o[0], q[1] - o[1]);
          if (d >= half) return { pts, d };
        }
        return null;
      };
      const up = walk(-1), down = up && walk(1);
      if (!down) return null;
      let dir = place.dir;
      const line = (from, to) => [...from.pts.slice(1).reverse(), ...to.pts];
      const pointsAlong = (pts, start) => {   // reads points at growing distances from the middle
        let q = 0, d0 = -start, d1 = d0 + Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
        return (d) => {
          while (d > d1 && q < pts.length - 2) { q++; d0 = d1; d1 += Math.hypot(pts[q + 1][0] - pts[q][0], pts[q + 1][1] - pts[q][1]); }
          const u = (d - d0) / Math.max(1e-9, d1 - d0);
          return [pts[q][0] + (pts[q + 1][0] - pts[q][0]) * u, pts[q][1] + (pts[q + 1][1] - pts[q][1]) * u];
        };
      };
      if (!dir) {   // a new place reads left to right, or up the frame where it runs nearly upright
        const at = pointsAlong(line(up, down), up.d), a0 = at(-half), a1 = at(half);
        dir = (Math.abs(a1[0] - a0[0]) > 0.2 * total ? a1[0] >= a0[0] : a1[1] <= a0[1]) ? 1 : -1;
      }
      const at = dir > 0 ? pointsAlong(line(up, down), up.d) : pointsAlong(line(down, up), down.d);
      const maxTurn = loose === 'any' ? Infinity : loose ? HOLD_TURN : look.ALONG_TURN, maxTilt = loose === 'any' ? Infinity : loose ? HOLD_TILT : look.ALONG_TILT;
      const glyphs = [], boxes = []; let d = -half, prev = null, turn = 0, tilt = 0;
      for (let q = 0; q < cw.length; q++) {
        const p = at(d), e = at(d + cw[q]), ang = Math.atan2(e[1] - p[1], e[0] - p[0]);
        if (Math.abs(ang) > maxTilt) return null;
        if (prev !== null) { if (Math.abs(ang - prev) > maxTurn) return null; turn += Math.abs(ang - prev); }
        tilt += Math.abs(ang); prev = ang;
        const mx = (p[0] + e[0]) / 2, my = (p[1] + e[1]) / 2, C = Math.abs(Math.cos(ang)), S = Math.abs(Math.sin(ang));
        const hx = C * cw[q] / 2 + S * h / 2, hy = S * cw[q] / 2 + C * h / 2, tight = { x0: mx - hx, x1: mx + hx, y0: my - hy, y1: my + hy };
        glyphs.push({ ch: chars[q], x: p[0], y: p[1], ang });
        boxes.push({ tight, box: grown(tight, margin / 2) });
        d += cw[q] + sp;
      }
      return { a: c, h, glyphs, boxes, dir, x: glyphs.reduce((s, gl) => s + gl.x, 0) / glyphs.length, y: glyphs.reduce((s, gl) => s + gl.y, 0) / glyphs.length, looks: turn + 0.5 * tilt / cw.length };
    }

    // Whether what lay() gave is good: in the frame, and clear of the blocks (null: not asked).
    function good(item, geo, loose, blocks) {
      if (!geo) return false;
      const e = loose || item.must ? 0 : edge, [ax, ay] = geo.a;
      if (item.kind !== 'time' && (ax < e || ay < e || ax > W - e || ay > H - e)) return false;
      if (geo.near !== null && geo.near !== undefined && geo.near < (loose ? MARKER_CLEAR_PX : MARKER_ROOM_PX) * k) return false;   // words over the marker
      const boxEdge = loose || item.kind === 'point' ? 0 : edge;
      if (!geo.boxes.every((b) => inside(loose ? b.tight : b.box, W, H, boxEdge))) return false;
      return !blocks || !geo.boxes.some((b) => blocks.some((o) => (loose ? hits(b.tight, o.tight) : hits(b.box, o.box))));
    }

    const fixedIn = (boxes) => boxes.filter(Boolean).map((box) => ({ box, tight: grown(box, -margin) }));
    const views = [];   // the coming views, asked for only when a new place is looked for
    let viewsKnown = false;
    const coming = () => {
      if (!viewsKnown) { viewsKnown = true; if (opts.soon) views.push({ ...opts.soon }); for (const v of opts.ahead?.() ?? []) views.push({ ...v }); }
      return views;
    };
    const filmed = !!opts.ahead;
    // What stands in the way in a coming view: the clock, its caption and the labels now showing.
    const blocksIn = (view) => {
      if (!view.blocks) {
        view.blocks = fixedIn([...kit.clockBoxes, kit.captionBox(view.caption)]);
        for (const e of list) if (!e.out && !e.seeking) view.blocks.push(...(lay(e.item, e.place, view, true)?.boxes ?? []));
      }
      return view.blocks;
    };
    const lifeOf = (item, place) => {
      for (const v of coming()) if (!good(item, lay(item, place, v, true), true, blocksIn(v))) return v.inS;
      return Infinity;
    };

    // Every place a label could take, the likeliest first.
    function placesFor(item) {
      const { it } = item;
      if (item.kind === 'time') return (it.places ??= timePlaces(it)).map((at) => ({ at, id: `${at[0].toFixed(0)},${at[2].toFixed(0)}` }));
      if (item.kind === 'along') return alongPlaces(item);
      const lead = it.tier === 'region' ? 0 : look.LEADER_PX * k, m = kit.measure(it);
      const tries = it.tier === 'region' ? [[0, 0]] : it.marker === false ? [[0, 0], ...look.LEADER_TRIES] : look.LEADER_TRIES.slice();
      if (item.must) for (const f of CALLOUT_SHIFTS) tries.push([0, -1.4, f], [0, 1.4, f]);
      return (it.textAt ? MOVING_LEADS : [1]).flatMap((far) => tries.map(([ox, oy, f = 0.5]) => {
        const lx = ox * lead * far, ly = oy * lead * far, dx = ox > 0.3 ? lx : ox < -0.3 ? lx - m.room : lx - f * m.room;
        return { ox, oy, lx, ly, dx, dx1: dx + m.room, right: ox < -0.3, dy: oy > 0.3 ? ly : oy < -0.3 ? ly - m.bh : ly - m.bh / 2, id: `${ox},${oy}${f === 0.5 ? '' : `,${f}`}${far > 1 ? ` x${far}` : ''}` };
      }));
    }
    function timePlaces(it) {
      const out = [...it.first];
      for (let q = 1; q <= TIME_PLACES; q++) for (const l of it.on.slice(0, TIME_LINES)) out.push(l[Math.floor(q / (TIME_PLACES + 1) * (l.length - 1))]);
      return out;
    }
    function alongPlaces(item) {
      const { total, h } = kit.measureAlong(item.it), path = pathModel(item.it.path), out = [];
      let run = [];
      const flush = () => {
        const len = run.length ? run[run.length - 1].d : 0;
        if (len >= total * 1.05) {
          let next = total / 2, lo = 0, hi = 0;
          for (const p of run) {
            if (p.d < next || p.d > len - total / 2) continue;
            next = p.d + h / 2;
            // Smoothed over ALONG_SMOOTH half letters each side, as metres of path here.
            const R = look.ALONG_SMOOTH * h / 2;
            while (run[lo].d < p.d - R) lo++;
            while (hi < run.length - 1 && run[hi].d < p.d + R) hi++;
            const r = Math.max(path.ds, (run[hi].s - run[lo].s) / 2);
            out.push({ s: p.s, r, step: r / look.ALONG_SMOOTH, dir: 0, middle: Math.abs(p.d / len - 0.5), id: `${p.s.toFixed(0)} m` });
          }
        }
        run = [];
      };
      for (let i = 0; i < path.n; i++) {
        const q = opts.project(path.at(i));
        if (!q || q[0] < edge || q[1] < edge || q[0] > W - edge || q[1] > H - edge) { flush(); continue; }
        const o = run[run.length - 1];
        run.push({ s: i * path.ds, q, d: o ? o.d + Math.hypot(q[0] - o.q[0], q[1] - o.q[1]) : 0 });
      }
      flush();
      return out;
    }

    // A new place, or null: good now by the strict limits, then the one that lasts longest, then
    // (among those about as lasting) the best looking.
    function seek(item, blocks) {
      const found = [];
      placesFor(item).forEach((place, n) => {
        const geo = lay(item, place, nowView, false);
        if (!good(item, geo, false, blocks)) return;
        if (geo.dir) place.dir = geo.dir;
        found.push({ place, looks: item.kind === 'along' ? geo.looks + 0.3 * place.middle : n });
      });
      if (!found.length) return null;
      if (filmed) {
        for (const f of found) f.life = lifeOf(item, f.place);
        const longest = Math.max(...found.map((f) => f.life));
        const seen = coming(), left = seen.length ? seen[seen.length - 1].inS : 0;   // s to the film's end
        if (!item.must && (longest < MIN_STAY_S || (!first && left < MIN_STAY_S))) return null;
        const ok = found.filter((f) => f.life >= LIFE_SHARE * longest);
        found.length = 0; found.push(...ok);
      }
      return found.reduce((a, b) => (b.looks < a.looks ? b : a)).place;
    }
    // A callout with no good place: its first place moved back inside the frame.
    function forced(item) {
      const p = placesFor(item)[0], geo = lay(item, p, nowView, true), b = geo.boxes[0].box;
      const sx = Math.min(0, W - b.x1) + Math.max(0, -b.x0), sy = Math.min(0, H - b.y1) + Math.max(0, -b.y0), dx = p.dx + sx, dy = p.dy + sy, m = geo.m;
      return { ...p, right: false, dx, dy, lx: Math.min(Math.max(0, dx), dx + m.room), ly: Math.min(Math.max(0, dy), dy + m.bh), id: 'forced' };
    }

    // The traced line gone from under a time label's point?
    function offLine(e, item) {
      if (e.on === item.it.on) return false;
      const [x, , z] = e.place.at; let bd = Infinity, near = null;
      for (const l of item.it.on) for (let q = 1; q < l.length; q++) {
        const a = l[q - 1], b = l[q], ux = b[0] - a[0], uz = b[2] - a[2], u = Math.min(1, Math.max(0, ((x - a[0]) * ux + (z - a[2]) * uz) / Math.max(1e-9, ux * ux + uz * uz)));
        const d = (a[0] + u * ux - x) ** 2 + (a[2] + u * uz - z) ** 2;
        if (d < bd) { bd = d; near = [a[0] + u * ux, e.place.at[1], a[2] + u * uz]; }
      }
      const p = opts.project(e.place.at), q = near && opts.project(near);
      if (!p || !q || Math.hypot(p[0] - q[0], p[1] - q[1]) > LINE_NEAR_PX * k) return true;
      e.on = item.it.on;   // still its line: the label stays at its own point
      return false;
    }

    // 1. The labels showing, in the order given: each keeps its place if it still works.
    const items = new Map();
    for (const it of kit.items) if (!items.has(it.key)) items.set(it.key, it);
    for (const e of list) { const item = items.get(e.item.key); if (item) e.item = item; else e.out = true; e.seeking = false; }
    const blocks = fixedIn(kit.fixed), soonFixed = opts.soon ? fixedIn([...kit.clockBoxes, kit.captionBox(opts.soon.caption)]) : null;
    const showing = (key) => list.find((e) => !e.out && e.item.key === key), seekers = [];
    // A callout whose anchor is about to leave the frame needs no other side.
    const sideToCome = (item) => { const a = opts.soon.project(anchorOf(item.it, opts.soon)); return a && a[0] >= 0 && a[1] >= 0 && a[0] <= W && a[1] <= H; };
    for (const item of items.values()) {
      const e = showing(item.key); if (!e) continue;
      const geo = lay(item, e.place, nowView, true);
      const ok = good(item, geo, true, blocks) && !(item.kind === 'time' && offLine(e, item));
      const lasts = ok && (!opts.soon || good(item, lay(item, e.place, opts.soon, true), true, soonFixed));
      if (item.must) {
        if (lasts || (ok && !sideToCome(item))) blocks.push(...geo.boxes);
        else if (!geo || geo.a[0] < 0 || geo.a[1] < 0 || geo.a[0] > W || geo.a[1] > H) e.out = true;   // its anchor has left the frame
        else { e.seeking = true; seekers.push(e); }
      } else if (lasts) blocks.push(...geo.boxes);
      else e.out = true;
    }
    // What is fading out still fills its room, but not for its own callout's new side.
    const leaving = list.filter((e) => e.out).map((e) => ({ key: e.item.key, boxes: lay(e.item, e.place, nowView, 'any')?.boxes ?? [] }));
    const blocksFor = (key) => [...blocks, ...leaving.filter((o) => o.key !== key).flatMap((o) => o.boxes)];
    const add = (item, place) => {
      const e = { item, place, alpha: first ? 1 : 0, out: false, on: item.it.on };
      list.push(e); changed = t;
      const geo = lay(item, place, nowView, true);
      if (geo) blocks.push(...geo.boxes);
      for (const v of views) if (v.blocks) v.blocks.push(...(lay(item, place, v, true)?.boxes ?? []));
    };
    // 2. Callouts whose side failed: to another side, the two cross-faded, or where they are if no side is better.
    for (const e of seekers) {
      const { item } = e, geo = lay(item, e.place, nowView, true), fits = good(item, geo, true, null);
      const wait = fits && (waits.get(item.key) ?? -Infinity) > t;
      const place = wait ? null : seek(item, blocksFor(item.key)) ?? (fits ? null : seek(item, null) ?? (e.place.id === 'forced' ? null : forced(item)));
      e.seeking = false;
      if (place) { e.out = true; add(item, place); } else { blocks.push(...geo.boxes); if (!wait) waits.set(item.key, t + RETRY_S); }
    }
    // 3. New labels, in the order given, in what room is left.
    let waiting = 0;
    for (const item of items.values()) {
      if (showing(item.key)) continue;
      if (!item.must) {
        if (list.some((e) => e.item.key === item.key) || (waits.get(item.key) ?? -Infinity) > t) { waiting++; continue; }
      } else { const a = opts.project(item.it.at); if (!a || a[0] < 0 || a[1] < 0 || a[0] > W || a[1] > H) continue; }
      const place = seek(item, blocksFor(item.key)) ?? (item.must ? seek(item, null) ?? forced(item) : null);
      if (place) add(item, place); else { waiting++; waits.set(item.key, t + RETRY_S); }
    }

    // 4. The fades, and the drawing.
    const step = dt / LABEL_FADE_S, drawn = { items: [], boxes: [], dropped: waiting };
    for (const e of list) {
      const was = e.alpha;
      e.alpha = e.out ? Math.max(0, was - step) : Math.min(1, was + step);
      if (e.alpha !== was) changed = t;
      if (e.out && e.alpha < 1e-6) { e.gone = true; waits.set(e.item.key, t + AWAY_S); }
    }
    list = list.filter((e) => !e.gone);
    const order = new Map([...items.keys()].map((key, n) => [key, n]));
    for (const e of list.slice().sort((a, b) => (order.get(a.item.key) ?? -1) - (order.get(b.item.key) ?? -1))) {
      const geo = e.alpha > 0 ? lay(e.item, e.place, nowView, 'any') : null;
      if (!geo) continue;
      if (!e.at || Math.hypot(geo.x - e.at[0], geo.y - e.at[1]) > 0.01) { changed = t; e.at = [geo.x, geo.y]; }
      kit.g.save(); kit.g.globalAlpha = e.alpha;
      if (e.item.kind === 'along') kit.drawAlong(geo.glyphs, geo.h, e.item.it);
      else if (e.item.kind === 'time') kit.drawTime(e.item.it, geo.a, geo.m);
      else kit.drawPoint(e.item.it, geo.a, geo.at, geo.m);
      kit.g.restore();
      drawn.boxes.push(...geo.boxes.map((b) => b.box));
      const r1 = (v) => +v.toFixed(2);
      drawn.items.push({ key: e.item.key, kind: e.item.kind, x: r1(geo.x), y: r1(geo.y), gx: r1((geo.held ?? geo.a)[0]), gy: r1((geo.held ?? geo.a)[1]), ...(geo.near === null || geo.near === undefined ? {} : { markerX: r1(geo.a[0]), markerY: r1(geo.a[1]), markerClear: r1(geo.near) }), alpha: +e.alpha.toFixed(3), out: e.out || undefined, place: e.place.id });
    }
    drawn.restless = t - changed < SETTLE_S;
    return drawn;
  }
  return { draw, clear };
}
