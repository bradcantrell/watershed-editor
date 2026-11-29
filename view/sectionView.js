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

function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(Math.max(x, 1e-6))), f = x / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}
