// Section cut drawn on a 2D canvas, crisp on black as the flume's section view: rock below, the
// loose soil on it (stippled), water (cyan), and since the landscape was made what was worn away
// (pink band above today's ground) and laid down (green band below it). The ground line is the
// flume's pink cut line.

import { SUMMER, BARE_EARTH } from './plants.js';

// Vegetation band over the ground line (stage 2 part 5): its colour the dominant community (bare
// earth where nothing grows; managed land gold, hatched), its height the years since the ground was
// last disturbed, on a log scale to a century (young growth thin, old forest full height).
const VEG_BAND_PX = 12;      // CSS px at full height; chosen
const VEG_FULL_YEARS = 100;  // years since disturbance drawn at full height; chosen
const MANAGED_GOLD = 'rgb(230,190,82)';
const SOIL_DRAW_MAX = 50;   // soil drawn at most this many times thicker than it is; chosen
function maxSoil(a, S) { let m = 0; for (let k = 0; k < S; k++) m = Math.max(m, a[4 * k + 1]); return m; }
const PINK = '#ff2e93', CYAN = 'rgba(0,229,255,0.85)', GREEN = 'rgba(62,207,142,0.85)';

export class SectionView {
  constructor(canvas) { this.canvas = canvas; this.ctx = canvas.getContext('2d'); }
  show(on) { this.canvas.hidden = !on; }

  // data: { S, ground: Float32Array of S x (ground, soil, depth, change), length (m), ok }
  draw(data, exaggeration = 1) {
    const c = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.font = `${11 * dpr}px 'Courier New', monospace`;
    if (!data?.ok || data.length < 1) {
      g.fillStyle = 'rgba(255,255,255,0.45)';
      g.fillText('drag across a valley to cut it open', 14 * dpr, 22 * dpr);
      return;
    }
    const { S, ground: a, length } = data;
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < S; k++) {
      const z = a[4 * k], d = a[4 * k + 2], ch = a[4 * k + 3];
      lo = Math.min(lo, z - a[4 * k + 1], z - Math.max(ch, 0)); hi = Math.max(hi, z + d, z - Math.min(ch, 0));
    }
    const pad = { l: 46 * dpr, r: 12 * dpr, t: (data.veg ? 34 : 20) * dpr, b: 22 * dpr };
    const span = Math.max(hi - lo, 1);
    lo -= span * 0.08; hi += span * 0.08;
    const X = (k) => pad.l + (W - pad.l - pad.r) * k / (S - 1);
    const Y = (z) => pad.t + (H - pad.t - pad.b) * (1 - (z - lo) / (hi - lo));
    const path = (f, back) => { g.beginPath(); for (let k = 0; k < S; k++) g[k ? 'lineTo' : 'moveTo'](X(k), Y(f(k))); if (back) for (let k = S - 1; k >= 0; k--) g.lineTo(X(k), Y(back(k))); };
    // Soil is a few metres on relief of hundreds: draw it thick enough to see (SOIL_DRAW_SCALE), and say so.
    const soilScale = Math.max(1, Math.min(SOIL_DRAW_MAX, (hi - lo) / 10 / Math.max(maxSoil(a, S), 0.1)));
    const ground = (k) => a[4 * k], rock = (k) => a[4 * k] - a[4 * k + 1] * soilScale, water = (k) => a[4 * k] + a[4 * k + 2], change = (k) => a[4 * k + 3];
    // Soil: a fine stipple between the rock and the ground surface.
    path(ground, rock); g.save(); g.clip();
    g.fillStyle = 'rgba(255,255,255,0.28)';
    for (let y = pad.t; y < H - pad.b; y += 4 * dpr) for (let x = pad.l + ((y / dpr) % 8 < 4 ? 0 : 2 * dpr); x < W - pad.r; x += 4 * dpr) g.fillRect(x, y, 0.9 * dpr, 0.9 * dpr);
    g.restore();
    // Worn away: the ground that was there, above today's surface. Laid down: below it.
    path((k) => ground(k) - Math.min(change(k), 0), ground); g.fillStyle = 'rgba(255,46,147,0.35)'; g.fill();
    path(ground, (k) => ground(k) - Math.max(change(k), 0)); g.fillStyle = 'rgba(62,207,142,0.35)'; g.fill();
    // Water.
    g.beginPath();
    for (let k = 0; k < S; k++) if (a[4 * k + 2] > 0.01) { g.rect(X(k) - 0.5, Y(water(k)), (W - pad.l - pad.r) / (S - 1) + 1, Y(ground(k)) - Y(water(k))); }
    g.fillStyle = 'rgba(0,229,255,0.35)'; g.fill();
    // Vegetation band (plants' age and kind) above the ground line.
    if (data.veg) {
      const v = data.veg, bw = (W - pad.l - pad.r) / (S - 1);
      const rgb = (c) => `rgb(${c.map((x) => Math.round(x * 255)).join(',')})`;
      for (let k = 0; k < S; k++) {
        const since = v[4 * k], land = v[4 * k + 1], dom = v[4 * k + 2], tot = v[4 * k + 3];
        const managed = land >= 0.5;
        const age = managed ? 0.35 : Math.min(1, Math.log10(1 + Math.max(0, since)) / Math.log10(1 + VEG_FULL_YEARS));
        const h = (dom < 0 && !managed ? 0.15 : Math.max(0.2, age)) * VEG_BAND_PX * dpr;
        g.fillStyle = managed ? MANAGED_GOLD : dom < 0 ? rgb(BARE_EARTH) : rgb(SUMMER[Math.round(dom)]);
        g.globalAlpha = managed ? 0.95 : 0.35 + 0.6 * Math.min(1, tot);
        const y0 = Y(ground(k)) - 1.5 * dpr;
        g.fillRect(X(k) - bw / 2, y0 - h, bw + 0.5, h);
        if (managed && k % 3 === 0) { g.globalAlpha = 0.9; g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(X(k), y0 - h, 1 * dpr, h); }
      }
      g.globalAlpha = 1;
    }
    // Rock top (thin white) and the ground: the pink cut line.
    path(rock); g.strokeStyle = 'rgba(255,255,255,0.32)'; g.lineWidth = 1 * dpr; g.stroke();
    path(ground); g.strokeStyle = PINK; g.lineWidth = 1.75 * dpr; g.stroke();
    // Axes: heights at the left, distance along the bottom.
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.strokeStyle = 'rgba(160,190,215,0.12)'; g.lineWidth = 1;
    const step = niceStep((hi - lo) / 4);
    for (let z = Math.ceil(lo / step) * step; z <= hi; z += step) {
      g.beginPath(); g.moveTo(pad.l, Y(z)); g.lineTo(W - pad.r, Y(z)); g.stroke();
      g.fillText(`${Math.round(z)} m`, 4 * dpr, Y(z) + 4 * dpr);
    }
    g.fillText('0', pad.l, H - 6 * dpr);
    const km = length / 1000;
    g.fillText(km >= 1 ? `${km.toFixed(2)} km` : `${Math.round(length)} m`, W - pad.r - 70 * dpr, H - 6 * dpr);
    g.fillStyle = PINK; g.fillText('ground', pad.l + 6 * dpr, 13 * dpr);
    g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillText('soil', pad.l + 70 * dpr, 13 * dpr);
    g.fillStyle = CYAN; g.fillText('water', pad.l + 120 * dpr, 13 * dpr);
    g.fillStyle = 'rgba(255,46,147,0.9)'; g.fillText('worn away', pad.l + 180 * dpr, 13 * dpr);
    g.fillStyle = GREEN; g.fillText('laid down', pad.l + 270 * dpr, 13 * dpr);
    if (data.veg) { g.fillStyle = 'rgba(160,200,140,0.9)'; g.fillText('plants, taller where older', pad.l + 6 * dpr, 27 * dpr); g.fillStyle = MANAGED_GOLD; g.fillText('kept as pasture', pad.l + 230 * dpr, 27 * dpr); }
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillText(soilScale > 1.05 ? `soil drawn ${Math.round(soilScale)}x thicker` : '', W - pad.r - 190 * dpr, 13 * dpr);
  }
}

// The long profile (stage 4 part 5): a stream's path from a clicked point down to where the water
// leaves the map, in the section's style. Distance along the path on x, heights at the left, the
// flow on a second axis at the right, the time from the start marked along the top.
const FLOW_LINE = 'rgba(190,225,255,0.9)';
const TIME_MARKS_S = [60, 300, 600, 1800, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86400, 2 * 86400, 7 * 86400, 30 * 86400];   // s; the marks' spacings tried, smallest first; chosen
const TIME_MARKS_MAX = 6;          // marks at most along the top; chosen
const TIME_LABEL_GAP_PX = 8;       // CSS px; a mark's label nearer the last one than this is left out; chosen
export const PROFILE_TEXT = {
  ground: 'ground', water: 'water', worn: 'worn away', laid: 'laid down', flow: 'flow, m³/s',
  time: 'time from here',
  toEdge: (len) => `${len} to the edge`, stops: (len) => `${len}, then it stops in a pond or hollow`,
  none: 'no path downstream from here',
};
function lengthText(m) { return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`; }
function timeText(s) {
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  const d = Math.round(s / 86400);
  return d === 1 ? '1 day' : `${d} days`;
}

SectionView.prototype.drawProfile = function drawProfile(p) {
  const c = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const g = this.ctx;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.font = `${11 * dpr}px 'Courier New', monospace`;
  if (!p || p.n < 2 || !(p.metres > 0)) {
    g.fillStyle = 'rgba(255,255,255,0.45)'; g.fillText(PROFILE_TEXT.none, 14 * dpr, 22 * dpr); return;
  }
  const n = p.n;
  let lo = Infinity, hi = -Infinity, qMax = 0;
  for (let k = 0; k < n; k++) {
    const z = p.ground[k], ch = p.change[k];
    lo = Math.min(lo, z - Math.max(ch, 0)); hi = Math.max(hi, z + p.depth[k], z - Math.min(ch, 0)); qMax = Math.max(qMax, p.flow[k]);
  }
  const pad = { l: 46 * dpr, r: 58 * dpr, t: 40 * dpr, b: 22 * dpr };
  const span = Math.max(hi - lo, 1);
  lo -= span * 0.08; hi += span * 0.08;
  const qStep = niceStep(Math.max(qMax, 1e-3) / 3), qTop = Math.max(qStep * Math.ceil(Math.max(qMax, 1e-3) / qStep), qStep);
  const X = (d) => pad.l + (W - pad.l - pad.r) * d / p.metres;
  const Y = (z) => pad.t + (H - pad.t - pad.b) * (1 - (z - lo) / (hi - lo));
  const YQ = (q) => pad.t + (H - pad.t - pad.b) * (1 - q / qTop);
  const path = (f, back) => { g.beginPath(); for (let k = 0; k < n; k++) g[k ? 'lineTo' : 'moveTo'](X(p.along[k]), Y(f(k))); if (back) for (let k = n - 1; k >= 0; k--) g.lineTo(X(p.along[k]), Y(back(k))); };
  const ground = (k) => p.ground[k], change = (k) => p.change[k];
  // Grid and heights at the left.
  g.fillStyle = 'rgba(255,255,255,0.5)'; g.strokeStyle = 'rgba(160,190,215,0.12)'; g.lineWidth = 1;
  const step = niceStep((hi - lo) / 4);
  for (let z = Math.ceil(lo / step) * step; z <= hi; z += step) {
    g.beginPath(); g.moveTo(pad.l, Y(z)); g.lineTo(W - pad.r, Y(z)); g.stroke();
    g.fillText(`${Math.round(z)} m`, 4 * dpr, Y(z) + 4 * dpr);
  }
  // Worn away and laid down, the water, the ground.
  path((k) => ground(k) - Math.min(change(k), 0), ground); g.fillStyle = 'rgba(255,46,147,0.35)'; g.fill();
  path(ground, (k) => ground(k) - Math.max(change(k), 0)); g.fillStyle = 'rgba(62,207,142,0.35)'; g.fill();
  g.beginPath();
  for (let k = 0; k < n - 1; k++) if (p.depth[k] > 0.01) { const x0 = X(p.along[k]), x1 = X(p.along[k + 1]); g.rect(x0 - 0.5, Y(ground(k) + p.depth[k]), x1 - x0 + 1, Y(ground(k)) - Y(ground(k) + p.depth[k])); }
  g.fillStyle = 'rgba(0,229,255,0.35)'; g.fill();
  path(ground); g.strokeStyle = PINK; g.lineWidth = 1.75 * dpr; g.stroke();
  // The flow, on its own axis at the right.
  g.beginPath(); for (let k = 0; k < n; k++) g[k ? 'lineTo' : 'moveTo'](X(p.along[k]), YQ(p.flow[k]));
  g.strokeStyle = FLOW_LINE; g.lineWidth = 1 * dpr; g.stroke();
  g.fillStyle = FLOW_LINE;
  for (let q = 0; q <= qTop + 1e-9; q += qStep) g.fillText(q === 0 ? '0' : q >= 10 ? q.toFixed(0) : q >= 1 ? q.toFixed(1) : q >= 0.01 ? q.toFixed(2) : q.toFixed(3), W - pad.r + 6 * dpr, YQ(q) + 4 * dpr);
  // The time from the start along the top: at most TIME_MARKS_MAX marks, labels kept apart.
  const total = p.seconds, u = TIME_MARKS_S.find((m) => total / m <= TIME_MARKS_MAX) ?? total / TIME_MARKS_MAX;
  g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillText(PROFILE_TEXT.time, pad.l, 28 * dpr);
  let lastX = pad.l + g.measureText(PROFILE_TEXT.time).width + 6 * dpr, k = 0;
  for (let m = u; m <= total; m += u) {
    while (k < n - 1 && p.t[k] < m) k++;
    const x = X(p.along[k]);
    g.strokeStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.moveTo(x, 31 * dpr); g.lineTo(x, H - pad.b); g.stroke();
    const label = timeText(m), w = g.measureText(label).width;
    if (x - w / 2 >= lastX + TIME_LABEL_GAP_PX * dpr && x + w / 2 <= W - 4 * dpr) { g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillText(label, x - w / 2, 28 * dpr); lastX = x + w / 2; }
  }
  // The legend and the length.
  const legend = [[PINK, PROFILE_TEXT.ground], [CYAN, PROFILE_TEXT.water], ['rgba(255,46,147,0.9)', PROFILE_TEXT.worn], [GREEN, PROFILE_TEXT.laid], [FLOW_LINE, PROFILE_TEXT.flow]];
  let lx = pad.l + 6 * dpr;
  for (const [col, text] of legend) { g.fillStyle = col; g.fillText(text, lx, 13 * dpr); lx += g.measureText(text).width + 14 * dpr; }
  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.fillText('0', pad.l, H - 6 * dpr);
  const len = (p.end === 'edge' ? PROFILE_TEXT.toEdge : PROFILE_TEXT.stops)(lengthText(p.metres));
  g.fillText(len, W - pad.r - g.measureText(len).width, H - 6 * dpr);
};

function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(Math.max(x, 1e-6))), f = x / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}
