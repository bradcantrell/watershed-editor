// Labels stay at their place on the ground while the camera moves (view/labelMemory.js; Brad: "the
// labels ... jump around erratically. They should not do this"). On Doyles River in the cyanotype, at
// half of 1080p and a film's type:
// - a film's flood view (3D, slow), a film's map (moving and closing in) and a page's orbit (3D, a
//   quarter turn in 5 s, its coming views not known), each drawn frame by frame. What is measured is
//   what is drawn: every fillText's place and alpha is noted, so the check needs nothing from the code
//   it checks. Between two frames no label moves against its projected ground point by more than
//   MOVE_PX, and no alpha changes by more than one fade step. A label drawn in one frame and in no
//   place it could have moved to in the next must have been at most one step from gone, and one new in
//   a frame at most one step from nothing;
// - the flow callout, its words changing length on the way, is never less than fully shown (two
//   sides cross-fading count together);
// - a leaf on a stream full of bends, the camera following: its words glide. Their speed on the screen
//   changes by at most SHAKE_PX from one frame to the next, they are always fully shown, and they never
//   cover the marker, which stays on the stream;
// - by hand: a time line traced again 1 px away keeps its label where it is, 60 px away fades it out;
//   another label may not push out one showing; a cut starts the labels again, at once;
// - without a memory the same call twice draws the same places (stills do not change).
export const name = 'labels keep their place on the ground while the camera moves, and fade when they must move';
const W = 960, H = 540;          // px; chosen
const MOVE_PX = 2 * H / 1080;    // 2 px at 1080p (the job's limit)
const SHAKE_PX = 1;              // px a frame, a frame, at 960 wide (the job's limit)
const FPS = 30, FADE_S = 0.4;    // the fade the job asked for

export async function run(page) {
  const r = await page.evaluate(async ({ W, H, MOVE_PX, SHAKE_PX, FPS, FADE_S }) => {
    const { drawAnnotations } = await import('/view/annotations.js');
    const make = await import('/view/labelMemory.js').then((m) => m.createLabelMemory, () => () => null);
    const w = window.watershed, v = w.view, st = w.state, keep = { gridCap: st.gridCap, mode: v.mode };
    const STEP = 1 / (FPS * FADE_S) + 0.002;
    // A canvas that notes the words drawn: { s, x0, x1, y, alpha }, letters turned one by one joined into their name.
    const recorder = (names) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d'); let said = [], part = null;
      g.fillText = (s, x, y) => {
        const m = g.getTransform(), turned = m.e !== 0 || m.f !== 0;
        if (!turned) { said.push({ s, x0: x, x1: x + g.measureText(s).width, y, alpha: g.globalAlpha }); return; }
        part ??= { s: '', x: 0, y: 0, n: 0, alpha: g.globalAlpha };
        part.s += s; part.x += m.e; part.y += m.f; part.n++;
        if (names.has(part.s)) { said.push({ s: part.s, along: true, x0: part.x / part.n, x1: part.x / part.n, y: part.y / part.n, alpha: part.alpha }); part = null; }
      };
      return { g, take: () => { const o = said; said = []; if (part) throw new Error(`letters that make no name: ${part.s}`); return o; } };
    };
    const out = { runs: {}, hand: {} };
    st.gridCap = 512;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      await w.setMapLook('cyanotype');
      const L = w.terrain.extent, N = w.terrain.size, dx = w.terrain.cellSize, ground = await w.terrain.readGround(), ex = v.exaggeration.value;
      const mix = (a, b, f) => a + (b - a) * f, ease = (f) => f * f * (3 - 2 * f);
      const orbit = (tx, tz, az, el, d, under = null) => {   // under: the target's height, m (else the ground there)
        const x = tx * L, z = tz * L, y = (under ?? ground[Math.floor(z / dx) * N + Math.floor(x / dx)]) * ex, A = az * Math.PI / 180, E = el * Math.PI / 180, cam = v.orbitCamera;
        cam.fov = 40; cam.position.set(x - d * Math.sin(A) * Math.cos(E), y + d * Math.sin(E), z + d * Math.cos(A) * Math.cos(E));
        v.orbitControls.target.set(x, y, z); cam.lookAt(x, y, z); cam.updateProjectionMatrix();
      };
      const map = (tx, tz, widthM) => { v.planCamera.position.set(tx * L, 100000, tz * L); v.planControls.target.set(tx * L, 0, tz * L); v.planCamera.lookAt(tx * L, 0, tz * L); v.setMapWidth(widthM, W / H); };
      const main = st.streamNames[0], near = (fx, fz) => main.path.reduce((b, p) => (Math.hypot(p[0] - fx * L, p[2] - fz * L) < Math.hypot(b[0] - fx * L, b[2] - fz * L) ? p : b));
      const RUNS = {
        flood: { mode: 'orbit', frames: 510, film: true, hide: ['landforms', 'outlet'], camera: (f) => orbit(mix(0.63, 0.64, ease(f)), mix(0.7, 0.76, ease(f)), 190, 30, mix(1500, 1700, ease(f))) },
        map: { mode: 'plan', frames: 360, film: true, hide: [], camera: (f) => map(mix(0.63, 0.64, ease(f)), mix(0.65, 0.72, ease(f)), mix(3000, 2600, ease(f))) },
        orbit: { mode: 'orbit', frames: 150, film: false, hide: [], camera: (f) => orbit(0.6, 0.65, 90 * f, 40, 5000) },
      };
      for (const [which, R] of Object.entries(RUNS)) {
        w.setView(R.mode);
        const names = new Set(st.streamNames.map((e) => e.text)), rec = recorder(names), memory = make(), at = near(0.615, 0.7);
        const anchors = [...(st.landforms ?? []), ...(st.outlet ? [{ text: 'outlet', at: st.outlet.at }] : [])].map((e) => ({ s: e.text.toUpperCase(), at: e.at }));
        const cam = (f) => R.camera(f / (R.frames - 1));
        const view = (f, from) => { cam(f); return { project: w.lookProjector(W, H), inS: (f - from) / FPS }; };
        const o = { worst: 0, worstAt: null, jumps: 0, steps: 0, seen: {}, callout: 1, first: null };
        let before = null;
        for (let f = 0; f < R.frames; f++) {
          st.flowCallout = { at, text: f % 100 < 50 ? '9.8 m³/s, 80 times normal, a flood' : '112 m³/s, 900 times normal, a flood' };
          const soon = R.film && memory ? view(Math.min(R.frames - 1, f + 12), f) : null;
          cam(f);
          const ahead = R.film && memory ? () => { const a = []; for (let q = f + 10; q < R.frames + 9; q += 10) a.push(view(Math.min(q, R.frames - 1), f)); cam(f); return a; } : null;
          w.drawLookAnnotations(rec.g, W, H, { clock: false, hide: R.hide, typeScale: 1.8, dpr: 0.5, memory, time: f / FPS, soon, ahead });
          cam(f); v._fitCameras(W / H); v.camera.updateMatrixWorld();
          const P = v.camera.position.clone(), project = (p) => { P.set(p[0], p[1] * ex, p[2]).project(v.camera); return P.z > 1 ? null : [(P.x + 1) / 2 * W, (1 - P.y) / 2 * H]; };
          // Each label with its ground point: a name's nearest point of its line, a label's anchor.
          const labels = [];
          for (const t of rec.take()) {
            if (!(t.alpha > 0)) continue;
            const flow = / m³\/s/.test(t.s);
            let pts = null;
            if (t.along) pts = st.streamNames.find((e) => e.text === t.s).path;
            else if (flow) pts = [at]; else { pts = anchors.filter((a) => a.s === t.s).map((a) => a.at); if (!pts.length) continue; }
            let best = null, bd = Infinity;
            for (const p of pts) { const q = project(p); if (!q) continue; const d = Math.hypot(q[0] - t.x0, q[1] - t.y); if (d < bd) { bd = d; best = { p, q }; } }
            if (best) labels.push({ key: flow ? 'flow' : t.s, ...t, ...best });
          }
          const shown = labels.filter((l) => l.key === 'flow').reduce((s, l) => s + l.alpha, 0), aq = project(at);
          if (f > 0 && aq && aq[0] > 0 && aq[1] > 0 && aq[0] < W && aq[1] < H) o.callout = Math.min(o.callout, shown);
          for (const l of labels) o.seen[l.key] = (o.seen[l.key] ?? 0) + 1;
          if (before) {
            const free = new Set(labels);
            for (const b of before) {
              const q = project(b.p); let best = null, bd = Infinity;
              if (q) for (const l of free) if (l.key === b.key) {
                const my = (l.y - b.y) - (q[1] - b.q[1]), m0 = (l.x0 - b.x0) - (q[0] - b.q[0]), m1 = (l.x1 - b.x1) - (q[0] - b.q[0]), d = Math.hypot(Math.min(Math.abs(m0), Math.abs(m1)), my);
                if (d < bd) { bd = d; best = l; }
              }
              if (best && (bd <= MOVE_PX || (b.alpha > STEP && best.alpha > STEP))) {
                free.delete(best);
                if (bd > o.worst) { o.worst = bd; o.worstAt = `${b.key} at frame ${f}`; }
                if (bd > MOVE_PX) o.jumps++;
                if (Math.abs(best.alpha - b.alpha) > STEP) { o.steps++; o.first ??= `${b.key} ${b.alpha.toFixed(2)} -> ${best.alpha.toFixed(2)} at frame ${f}`; }
              } else if (b.alpha > STEP) { o.steps++; o.first ??= `${b.key} gone from alpha ${b.alpha.toFixed(2)} at frame ${f}`; }
            }
            for (const l of free) if (l.alpha > STEP) { o.steps++; o.first ??= `${l.key} new at alpha ${l.alpha.toFixed(2)} at frame ${f}`; }
          }
          before = labels;
        }
        out.runs[which] = o;
      }
      // The leaf: 6 km in 200 frames down a made path, a sharp bend every 130 m and a long swing.
      {
        w.setView('orbit'); st.flowCallout = null;
        const path = Array.from({ length: 401 }, (_, q) => { const x = (0.3 + 0.0011 * q) * L + (q % 24 < 12 ? 45 : -45), z = 0.55 * L + 200 * Math.sin(q / 45); return { x, y: ground[Math.floor(z / dx) * N + Math.floor(x / dx)], z, t: 60 * q }; });
        const level = path.reduce((a, p) => a + p.y, 0) / path.length;   // the camera level, so what shakes is the label
        v.setLeafPaths(path);
        const rec = recorder(new Set(st.streamNames.map((e) => e.text))), memory = make(), frames = 260, from = 20, over = 200, last = (f) => Math.min(1, Math.max(0, (f - from + 1) / over));
        const show = (f) => { orbit(0.3 + 0.44 * ease(Math.min(1, f / (frames - 1))), 0.55, 0, 45, 2500, level); v.setLeafProgress(last(f)); return v.leafEased?.((f - from + 1) / over, FPS / over); };
        const view = (f, now) => { const leafText = show(f); return { project: w.lookProjector(W, H), inS: (f - now) / FPS, leafAt: v.leafHead().at, leafText }; };
        const o = { frames: 0, shake: 0, shakes: 0, at: null, shown: 1, covered: 0, markerShake: 0 }; let b1 = [], b2 = [], m1 = null, m2 = null;
        for (let f = from; f < frames; f++) {
          const soon = view(Math.min(frames - 1, f + 12), f), leafText = show(f), project = w.lookProjector(W, H);
          const ahead = () => { const a = []; for (let q = f + 5; q < frames + 4; q += 5) a.push(view(Math.min(q, frames - 1), f)); show(f); return a; };
          w.drawLookAnnotations(rec.g, W, H, { clock: false, hide: ['landforms', 'outlet'], typeScale: 1.8, dpr: 0.5, memory, time: f / FPS, soon, ahead, leafText });
          const words = rec.take().filter((t) => / so far$/.test(t.s)), m = project(v.leafHead().at);
          o.frames += words.length > 0; o.shown = Math.min(o.shown, words.reduce((a, t) => a + t.alpha, 0));
          for (const t of words) {
            if (m[0] > t.x0 - 2 && m[0] < t.x1 + 2 && m[1] > t.y - 14 && m[1] < t.y + 4) o.covered++;
            // The same words in the two frames before: the pair that makes the least change of speed.
            let d = Infinity;
            for (const p of b1) for (const q of b2) for (const e of ['x0', 'x1']) d = Math.min(d, Math.hypot(t[e] - 2 * p[e] + q[e], t.y - 2 * p.y + q.y));
            if (d < Infinity && t.alpha > 0.17) { if (d > o.shake) { o.shake = d; o.at = f; } if (d > SHAKE_PX) o.shakes++; }
          }
          if (m2) o.markerShake = Math.max(o.markerShake, Math.hypot(m[0] - 2 * m1[0] + m2[0], m[1] - 2 * m1[1] + m2[1]));
          b2 = b1; b1 = words; m2 = m1; m1 = m;
        }
        v.setLeafPaths(null);
        out.leaf = o;
      }
      // By hand: x and z are the drawing's own px.
      const rec = recorder(new Set()), project = (p) => [p[0], p[2]], line = (y) => [Array.from({ length: 41 }, (_, q) => [80 + 20 * q, 0, y])];
      const draw = (memory, time, o) => { drawAnnotations(rec.g, W, H, { style: 'cyanotype', project, memory, time, ...o }); return rec.take(); };
      const times = (y) => ({ contours: [{ lines: [], on: line(y), label: '1 hour', labelAlong: [[480, 0, y]] }] }), hour = (a) => a.filter((t) => t.s === '1 HOUR');
      const m1 = make(), a0 = hour(draw(m1, 0, times(270))), a1 = hour(draw(m1, 1 / FPS, times(271))), a2 = hour(draw(m1, 2 / FPS, times(331)));
      out.hand.near = a0.length === 1 && a1.length === 1 && a0[0].y === a1[0].y && a1[0].alpha === 1;
      out.hand.far = a2.length === 1 && a2[0].y === a0[0]?.y && a2[0].alpha < 1 && a2[0].alpha > 0.8;
      const A = { text: 'Alpha', tier: 'minor', at: [480, 0, 270] }, B = { text: 'Beta', tier: 'region', marker: false, at: [505, 0, 257] }, of = (a, s) => a.filter((t) => t.s === s);
      const m2 = make(), b0 = draw(m2, 0, { labels: [A] });
      let kept = true; for (let f = 1; f < 60; f++) { const d = draw(m2, f / FPS, { labels: [B, A] }); const l = of(d, 'ALPHA'); kept &&= l.length === 1 && l[0].alpha === 1 && of(d, 'BETA').length === 0; }
      out.hand.kept = of(b0, 'ALPHA').length === 1 && kept;
      const m3 = make(), seenFrom = (off) => ({ labels: [A], project: (p) => [p[0] + off, p[2]], probes: [[480, 0, 270]] });
      draw(m3, 0, seenFrom(0)); const cut = of(draw(m3, 1 / FPS, seenFrom(300)), 'ALPHA');
      out.hand.cut = cut.length === 1 && cut[0].alpha === 1;
      out.hand.still = JSON.stringify(draw(undefined, 0, { labels: [A, B] })) === JSON.stringify(draw(undefined, 0, { labels: [A, B] }));
    } finally {
      st.flowCallout = null; v.setLeafPaths(null);
      await w.setMapLook('');
      w.setView(keep.mode); v.resetView();
      st.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    return out;
  }, { W, H, MOVE_PX, SHAKE_PX, FPS, FADE_S });

  const problems = [], res = {};
  for (const [which, o] of Object.entries(r.runs)) {
    if (!(o.seen['Doyles River'] > 0) || !(o.seen.flow > 0)) problems.push(`${which}: Doyles River or its flow was never drawn, so nothing was measured (${JSON.stringify(o.seen)})`);
    if (o.jumps) problems.push(`${which}: ${o.jumps} moves over ${MOVE_PX} px against the ground, the largest ${o.worst.toFixed(1)} px (${o.worstAt})`);
    if (o.steps) problems.push(`${which}: ${o.steps} labels came, went or changed by more than a fade step (first: ${o.first})`);
    if (!(o.callout >= 0.99)) problems.push(`${which}: the flow callout was down to alpha ${o.callout.toFixed(2)}`);
    res[which] = `largest move against the ground ${o.worst.toFixed(2)} px of ${H} high (${o.worstAt}); frames shown ${JSON.stringify(o.seen)}`;
  }
  const lf = r.leaf;
  if (lf.frames !== 240) problems.push(`the leaf's words were drawn in ${lf.frames} of 240 frames`);
  if (!(lf.markerShake > 3 * SHAKE_PX)) problems.push(`the made path is too smooth to test with (its marker's speed changes by ${lf.markerShake.toFixed(1)} px at most)`);
  if (lf.shakes) problems.push(`the leaf's words shake in ${lf.shakes} frames, their speed changing by up to ${lf.shake.toFixed(1)} px a frame (frame ${lf.at})`);
  if (lf.covered) problems.push(`the leaf's words cover its marker in ${lf.covered} frames`);
  if (!(lf.shown >= 0.99)) problems.push(`the leaf's words were down to alpha ${lf.shown.toFixed(2)}`);
  res.leaf = `its words' speed changes by at most ${lf.shake.toFixed(2)} px a frame, its marker's by ${lf.markerShake.toFixed(1)}`;
  for (const [what, ok] of Object.entries(r.hand)) if (!ok) problems.push(`by hand, "${what}" failed`);
  if (problems.length) throw new Error(problems.join('; '));
  return { ...res, byHand: Object.keys(r.hand).join(', ') };
}
