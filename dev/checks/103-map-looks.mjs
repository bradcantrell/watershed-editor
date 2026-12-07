// The map looks of the visual study (decision 125, behind ?look=, off by default): on Doyles River,
// each look drawn in 3D and as a map, with the scene's GNIS summits labelled by view/annotations.js
// on the still at its own size. Judged:
// - Venice: the ground grey (Brad's palette carries one accent, cyan, for water only): at least
//   GREY_SHARE of the pixels have their channels within GREY_SPREAD of each other;
// - the cyanotype: dark (mean of the channels under DARK_MEAN); the Prussian variant bluer than it;
// - the scene's NHD flowlines inked as lines (decision 125), the main stem at least INK_RATIO times
//   as wide as the least line;
// - the stream names set along their lines (Doyles River the largest), some labels placed, and the look put back to the editor's own afterwards.
// The pictures are saved to out/ (look-<look>-<view>.png) for a person to look at.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'the map looks: grey Venice, dark cyanotypes, labels on the still';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');
const W = 960, H = 540;          // px, the stills; chosen (small: a check, not the study)
const GREY_SHARE = 0.8;          // chosen
const GREY_SPREAD = 24;          // of 255, chosen
const DARK_MEAN = 60;            // of 255, chosen
const INK_RATIO = 5;             // the main stem's least width over the least line's; chosen ("several times", Claude (hub) 2026-12-07)

export async function run(page) {
  const r = await page.evaluate(async ({ W, H }) => {
    const w = window.watershed, v = w.view, keep = { gridCap: w.state.gridCap, mode: v.mode };
    const { drawAnnotations, streamPaths } = await import('/view/annotations.js');
    w.state.gridCap = 512;
    const out = {};
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      const meta = await (await fetch('scenes/rivanna-doyles/scene.json')).json();
      if (!meta.gnisLandforms) throw new Error('the scene has no GNIS landforms');
      const lf = (await (await fetch(`scenes/rivanna-doyles/${meta.gnisLandforms.file}`)).json()).landforms;
      const T = w.terrain, N = T.size, dx = T.cellSize, L = T.extent, scale = meta.cellSize_m * meta.size / L;
      const g = await T.readGround();
      const summits = lf.filter((e) => e.class === 'Summit' || e.class === 'Gap').map((e) => {
        const [x, y] = e.points_m[0], gx = (x - meta.northWest_m[0]) / scale, gz = (meta.northWest_m[1] - y) / scale;
        const k = Math.min(N - 1, Math.max(0, Math.floor(gz / dx))) * N + Math.min(N - 1, Math.max(0, Math.floor(gx / dx)));
        return { text: e.name, tier: 'minor', at: [gx, g[k], gz] };
      });
      if (summits.length < 3) throw new Error(`only ${summits.length} summits to label`);
      const labels = summits;
      v.setCursorVisible(false);
      const project = (cam, ex) => (p) => {
        const q = new (v.orbitCamera.position.constructor)(p[0], p[1] * ex, p[2]);
        if (v.mode !== 'plan' && q.clone().sub(cam.position).dot(cam.getWorldDirection(q.clone())) <= 0) return null;
        q.project(cam);
        return [(q.x + 1) / 2 * W, (1 - q.y) / 2 * H];
      };
      for (const look of ['venice', 'cyanotype', 'prussian']) {
        await w.setMapLook(look);
        out.ink = Math.max(out.ink ?? 0, v.inkMesh?.visible ? v.inkMesh.geometry.userData.segments : 0);
        const streams = streamPaths(w.state.inkedStreams ?? []);
        if (streams.length < 2) throw new Error(`only ${streams.length} named streams`);
        if (streams[0].text !== 'Doyles River') throw new Error(`the largest named stream is ${streams[0].text}, not Doyles River`);
        // The inked widths: the main stem's several times the least line's (Claude (hub) 2026-12-07).
        const inkW = v.inkMesh.geometry.getAttribute('inkWidth');
        let wLo = Infinity, wHi = 0; for (let q = 0; q < inkW.count; q++) { const x = inkW.getY(q); wLo = Math.min(wLo, x); wHi = Math.max(wHi, x); }
        out.widths = [wLo, wHi];
        for (const mode of ['orbit', 'plan']) {
          w.setView(mode);
          const px = await v.renderToPixels(W, H);
          let grey = 0, sum = [0, 0, 0], n = 0;
          for (let k = 0; k < px.length; k += 4 * 5) {
            const a = px[k], b = px[k + 1], c = px[k + 2];
            if (Math.max(a, b, c) - Math.min(a, b, c) <= 24) grey++;
            sum[0] += a; sum[1] += b; sum[2] += c; n++;
          }
          const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
          const cx = cv.getContext('2d');
          cx.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, W * H * 4), W, H), 0, 0);
          v._fitCameras(W / H);
          const drawn = drawAnnotations(cx, W, H, { style: look === 'prussian' ? 'cyanotype' : look, project: project(v.camera, v.exaggeration.value), labels, streams,
            metresPerPixel: mode === 'plan' ? v.mapMetresPerPixel(W) : null, north: 0, credit: 'Names: GNIS (USGS). Ground: 3DEP (USGS).', frame: look !== 'venice' });
          v._fitCameras(v._w / v._h);
          out[`${look}-${mode}`] = { grey: grey / n, mean: sum.map((s) => s / n), drawn, png: cv.toDataURL('image/png') };
        }
      }
    } finally {
      await w.setMapLook('');
      w.setView(keep.mode);
      v.setCursorVisible(w.state.tool !== 'look');
      w.state.gridCap = keep.gridCap;
      await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED });
    }
    out.after = { look: w.state.mapLook, viewLook: v.mapLook, inkShown: !!v.inkMesh?.visible };
    return out;
  }, { W, H });

  if (!(r.ink > 1000)) throw new Error(`the streams were not inked (${r.ink} segments)`);
  if (r.after.look !== '' || r.after.viewLook !== '' || r.after.inkShown) throw new Error(`the look was not put back: ${JSON.stringify(r.after)}`);
  await fs.mkdir(OUT, { recursive: true });
  const res = {}, problems = [];
  for (const [key, s] of Object.entries(r)) {
    if (key === 'after' || key === 'ink' || key === 'widths') continue;
    await fs.writeFile(path.join(OUT, `look-${key}.png`), Buffer.from(s.png.split(',')[1], 'base64'));
    const m = s.mean.map((c) => c.toFixed(0)).join(',');
    res[key] = `grey ${(100 * s.grey).toFixed(0)} %, mean rgb ${m}, ${s.drawn.streams} stream names along their lines (${s.drawn.streamsDropped} left out), ${s.drawn.labels} labels (${s.drawn.dropped} left out for room)`;
    if (!(s.drawn.streams > 0)) problems.push(`${key}: no stream name set along its line`);
    if (key.startsWith('venice') && !(s.grey >= GREY_SHARE)) problems.push(`${key}: only ${(100 * s.grey).toFixed(0)} % grey`);
    if (key.startsWith('cyanotype') && !((s.mean[0] + s.mean[1] + s.mean[2]) / 3 < DARK_MEAN)) problems.push(`${key}: mean ${m}, not dark`);
    if (!(s.drawn.labels > 0)) problems.push(`${key}: no label placed`);
  }
  for (const mode of ['orbit', 'plan']) {
    const a = r[`cyanotype-${mode}`].mean, b = r[`prussian-${mode}`].mean;
    if (!(b[2] - b[0] > a[2] - a[0])) problems.push(`${mode}: the Prussian ground is not bluer than the black (${a} against ${b})`);
  }
  if (!(r.widths[1] >= INK_RATIO * r.widths[0])) problems.push(`the inked widths run only ${r.widths[0].toFixed(1)} to ${r.widths[1].toFixed(1)} px per 1000 (the main stem at least ${INK_RATIO} times the least wanted)`);
  if (problems.length) throw new Error(problems.join('; '));
  res.widths = `inked ${r.widths[0].toFixed(1)} to ${r.widths[1].toFixed(1)} px per 1000 of height`;
  res.ink = `${r.ink} segments of NHD flowlines inked`;
  return res;
}
