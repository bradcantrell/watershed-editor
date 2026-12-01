// Map furniture for the map view and saved map images: a scale bar and a north arrow, drawn on a
// 2D canvas (the family's Courier, light on the dark page). North is up in the map view.

export function drawMapFurniture(ctx, w, h, metresPerPixel, scale = 1, legend = null) {
  if (!(metresPerPixel > 0)) return;
  const s = scale;
  // Scale bar: a round length near a fifth of the width, in two halves.
  const target = w * 0.2 * metresPerPixel;
  const p = 10 ** Math.floor(Math.log10(target)), f = target / p;
  const len = (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p, px = len / metresPerPixel;
  const x0 = 24 * s, y0 = h - 30 * s;
  ctx.save();
  ctx.fillStyle = 'rgba(8,8,16,0.55)';
  ctx.fillRect(x0 - 10 * s, y0 - 26 * s, px + 20 * s + 40 * s, 40 * s);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillRect(x0, y0, px / 2, 5 * s);
  ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 1.2 * s;
  ctx.strokeRect(x0, y0, px, 5 * s);
  ctx.font = `${12 * s}px 'Courier New', monospace`;
  const label = (m) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
  ctx.fillText('0', x0 - 3 * s, y0 - 6 * s);
  ctx.fillText(label(len / 2), x0 + px / 2 - 10 * s, y0 - 6 * s);
  ctx.fillText(label(len), x0 + px - 10 * s, y0 - 6 * s);
  // North arrow, top left.
  const ax = 34 * s, ay = 30 * s;
  ctx.fillStyle = 'rgba(8,8,16,0.55)';
  ctx.beginPath(); ctx.arc(ax, ay + 10 * s, 20 * s, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath(); ctx.moveTo(ax, ay - 4 * s); ctx.lineTo(ax + 7 * s, ay + 18 * s); ctx.lineTo(ax, ay + 13 * s); ctx.lineTo(ax - 7 * s, ay + 18 * s); ctx.closePath(); ctx.fill();
  ctx.fillText('N', ax - 4 * s, ay + 34 * s);
  // Plant cover legend, bottom right: a swatch per community as drawn on the map.
  const entries = legend?.entries ?? legend;
  if (entries?.length) {
    // As wide as its longest line (at least the 196 px it always was), so long names are not cut off.
    const row = 18 * s, pad = 10 * s, sw = 22 * s, bh = pad * 2 + row * (entries.length + 1);
    const textW = Math.max(ctx.measureText(legend.title ?? 'plant cover').width, ...entries.map((e) => sw + 8 * s + ctx.measureText(e.name).width));
    const bw = Math.max(196 * s, textW + pad * 2);
    const bx = w - bw - 16 * s, by = h - bh - 16 * s;
    ctx.fillStyle = 'rgba(8,8,16,0.62)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText(legend.title ?? 'plant cover', bx + pad, by + pad + 12 * s);
    entries.forEach((e, k) => {
      const y = by + pad + row * (k + 1);
      ctx.fillStyle = `rgb(${e.rgb.map((c) => Math.round(Math.min(1, c) * 255)).join(',')})`;
      ctx.fillRect(bx + pad, y + 3 * s, sw, 12 * s);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1 * s; ctx.strokeRect(bx + pad, y + 3 * s, sw, 12 * s);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillText(e.name, bx + pad + sw + 8 * s, y + 13 * s);
    });
  }
  ctx.restore();
}
