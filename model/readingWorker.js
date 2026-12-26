// The time to the edge and the stream order for the map (stage 4 part 2), worked out off the page's
// thread so the frames go on meanwhile. In: { id, N, dx, open, ground, and for the times (times:
// true) depth, vel, coverA, coverW, use, lc, chan, the channel field as Channel.readField gives
// it, or none, and flux, the pipes' flows as model/leaf.js's pond takes them, or none } (arrays as read back). Out: { id, time (Float32Array, s;
// null without times), order (Uint8Array), ms }. With card: k (and names, the scene's u16 names or
// null), it answers the stream card for cell k instead (streamCard in model/leaf.js; stage 4 part 3):
// { id, card (null off the streams), ms }. With profile: [x, z] m (and change, the ground's change
// since the landscape was made), the long profile from there (longProfile; stage 4 part 5):
// { id, profile, ms }.
// The filled ground and its routing are kept, and used again while the ground does not change.
import { streamsWithLines, filledGround, drainageArea, edgeTimes, strahler, sheetNAt, pavedAt, streamCard, longProfile } from './leaf.js';

let last = null;   // { N, ground, filled, area, rec, order }

const same = (a, b) => { if (a.length !== b.length) return false; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false; return true; };

self.onmessage = (e) => {
  const { id, N, dx, open, ground, times, card, profile, change, names, depth, velRaw, coverA, coverW, use, lc, chan, chanArea, velKnown, flux, lines } = e.data, ms = {};
  // The velocity as read back, four floats a cell: x and z taken out here, off the page's thread (open item 36).
  let vel = e.data.vel;
  if (velRaw) { vel = new Float32Array(2 * N * N); for (let k = 0; k < N * N; k++) { vel[2 * k] = velRaw[4 * k]; vel[2 * k + 1] = velRaw[4 * k + 1]; } }
  try {
    let t = performance.now();
    const openKey = JSON.stringify(open);
    if (!last || last.N !== N || last.openKey !== openKey || !same(last.ground, ground)) {
      const filled = filledGround(ground, N, open); ms.fill = performance.now() - t; t = performance.now();
      const { area, rec } = drainageArea(filled, N, dx); ms.area = performance.now() - t; t = performance.now();
      const order = strahler(rec, area, N); ms.order = performance.now() - t; t = performance.now();
      last = { N, openKey, ground, filled, area, rec, order };
    } else ms.reused = true;
    const { filled, area, rec, order } = last;
    if (card !== undefined || profile !== undefined) {
      // The streams with the scene's lines (open item 58), kept while the lines and the ground do not change.
      if (lines && !(last.streams && same(last.streams.lines.area, lines.area) && same(last.streams.lines.way, lines.way))) last.streams = streamsWithLines(rec, lines, N, dx);
      if (lines) last.streams.lines = lines;
      const g = { N, dx, ground, filled, area, rec, order, streams: lines ? last.streams : null, depth, vel, open, chan, chanArea, velKnown, flux, sheetN: (k) => sheetNAt(coverA, coverW, use, lc, k), paved: (k) => pavedAt(lc, k) };
      if (profile !== undefined) {
        const p = longProfile(g, profile, change); ms.profile = performance.now() - t;
        self.postMessage({ id, profile: p, ms }, ['along', 'x', 'z', 't', 'ground', 'depth', 'change', 'flow'].map((key) => p[key].buffer));
        return;
      }
      const c = streamCard(g, card, names); ms.card = performance.now() - t;
      self.postMessage({ id, card: c, ms });
      return;
    }
    const time = times ? edgeTimes({ N, dx, ground, filled, area, rec, depth, vel, open, chan, flux, sheetN: (k) => sheetNAt(coverA, coverW, use, lc, k), paved: (k) => pavedAt(lc, k) }) : null;
    if (times) ms.times = performance.now() - t;
    self.postMessage({ id, time, order: order.slice(), ms }, time ? [time.buffer] : []);
  } catch (err) {
    self.postMessage({ id, error: String(err?.stack || err) });
  }
};
