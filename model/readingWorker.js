// The time to the edge and the stream order for the map (stage 4 part 2), worked out off the page's
// thread so the frames go on meanwhile. In: { id, N, dx, open, ground, and for the times (times:
// true) depth, vel, coverA, coverW, use, lc } (arrays as read back). Out: { id, time (Float32Array, s;
// null without times), order (Uint8Array), ms }.
// The filled ground and its routing are kept, and used again while the ground does not change.
import { filledGround, drainageArea, edgeTimes, strahler, sheetNAt, pavedAt } from './leaf.js';

let last = null;   // { N, ground, filled, area, rec, order }

const same = (a, b) => { if (a.length !== b.length) return false; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false; return true; };

self.onmessage = (e) => {
  const { id, N, dx, open, ground, times, depth, vel, coverA, coverW, use, lc } = e.data, ms = {};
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
    const time = times ? edgeTimes({ N, dx, ground, filled, area, rec, depth, vel, open, sheetN: (k) => sheetNAt(coverA, coverW, use, lc, k), paved: (k) => pavedAt(lc, k) }) : null;
    if (times) ms.times = performance.now() - t;
    self.postMessage({ id, time, order: order.slice(), ms }, time ? [time.buffer] : []);
  } catch (err) {
    self.postMessage({ id, error: String(err?.stack || err) });
  }
};
