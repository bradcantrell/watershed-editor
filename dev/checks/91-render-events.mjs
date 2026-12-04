// dev/render_movie.mjs's events for the videos (dev only): a short shot on Doyles River at 512 with
// a leaf (twice from the same spot, so the second keeps the first as a ghost), the stream card, the
// long profile, the streams on the map and two anchors, rendered small; then shot.json's notes and
// per-frame log are read back:
// 1. the leaf's notes give its end, time and distance; the second's says the ghost is kept;
// 2. the card's notes give its lines (a name or "unnamed stream" first), as text, not HTML;
// 3. the profile's notes give where it ends, its length and its samples;
// 4. every frame written is in the log with the water time rising, the date, the ground, long-term
//    and beaver years and the season's day, and each anchor's place: on the output for the one in
//    view, and it moves as the camera turns;
// 5. the frames are PNGs of the size asked.
// The render runs in its own browser on its own profile (out/chromium-profile-render), as Claude
// (video) runs it. Its frames are deleted after.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const name = 'the video renderer\'s leaf, card, profile, streams, log and anchors';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHOT = 'check-render-events';
const RENDER_TIMEOUT_MS = 300000;   // ms; chosen

export async function run(page, env) {
  // The main stem's middle on Doyles River: the cell with the median drainage area of those over 20 km2, from the page.
  const spot = await page.evaluate(async () => {
    const w = window.watershed, keep = w.state.gridCap;
    w.state.gridCap = 512;
    try {
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json' });
      const q = await w.longTerm.readDischarge(), r = w.longTerm.u.runoff.value, N = w.terrain.size, big = [];
      for (let k = 0; k < q.length; k++) if (q[k] / r > 2e7) big.push(k);
      big.sort((a, b) => q[a] - q[b]);
      const k = big[Math.floor(big.length / 2)];
      return [+((k % N + 0.5) / N).toFixed(4), +((Math.floor(k / N) + 0.5) / N).toFixed(4)];
    } finally { w.state.gridCap = keep; }
  });
  const hill = [Math.min(0.95, spot[0] + 0.03), Math.max(0.05, spot[1] - 0.03)];
  const spec = {
    name: SHOT, landscape: 'doyles', grid: 512, fill: false, size: [480, 270], fps: 30, frames: 12, stepsPerFrame: 4, erosion: false,
    view: '3d', trees: false, anchors: { stem: spot, behind: [spot[0], Math.min(0.99, spot[1] + 0.45)] },
    events: [
      { frame: 0, leaf: hill, frames: 4 }, { frame: 4, leaf: hill, frames: 4 },
      { frame: 2, card: spot }, { frame: 6, card: null },
      { frame: 6, profile: spot }, { frame: 9, view: 'map', streams: true },
    ],
    camera: [{ frame: 0, target: spot, azimuth: 0, elevation: 40, distanceKm: 3 }, { frame: 8, azimuth: 60 }],
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watershed-render-')), file = path.join(dir, 'shot.json'), frames = path.join(ROOT, 'out', 'frames', SHOT);
  try {
    fs.writeFileSync(file, JSON.stringify(spec));
    const gpu = process.argv.find((a) => a.startsWith('--gpu='));
    const r = spawnSync(process.execPath, [path.join(ROOT, 'dev', 'render_movie.mjs'), file, '--logon-guard=external', ...(gpu ? [gpu] : [])], { cwd: ROOT, encoding: 'utf8', timeout: RENDER_TIMEOUT_MS });
    if (r.status !== 0) throw new Error(`the render failed (${r.status ?? r.signal}): ${(r.stderr || r.stdout).trim().split('\n').slice(-4).join(' | ')}`);
    const shot = JSON.parse(fs.readFileSync(path.join(frames, 'shot.json'), 'utf8'));
    const out = {}, notes = shot.notes ?? [], log = shot.log ?? [];
    // 1. The leaf.
    const leaves = notes.filter((n) => n.leaf);
    if (leaves.length !== 2) throw new Error(`${leaves.length} leaf notes, want 2`);
    for (const l of leaves) if (!['edge', 'pond', 'hollow', 'cap'].includes(l.end) || !(l.metres > 0) || !(l.seconds > 0)) throw new Error(`a leaf's note lacks its end, time or distance: ${JSON.stringify(l)}`);
    if (leaves[0].ghost || !leaves[1].ghost) throw new Error(`the ghost: first ${leaves[0].ghost}, second ${leaves[1].ghost} (want false, true)`);
    out.leaf = `${leaves[1].end} after ${leaves[1].time}, ${leaves[1].metres} m; the second kept the first as a ghost`;
    // 2. The card.
    const cards = notes.filter((n) => n.card !== undefined);
    if (cards.length !== 2 || !cards[0].lines?.length || cards[1].lines !== null) throw new Error(`the card's notes: ${JSON.stringify(cards)}`);
    if (cards[0].lines.some((l) => /&[a-z]+;|<[a-z]/i.test(l))) throw new Error(`the card's lines are drawn as HTML, not text: ${cards[0].lines.join(' / ')}`);
    out.card = cards[0].lines.join(' / ');
    // 3. The profile.
    const prof = notes.find((n) => n.profile);
    if (!prof || !prof.end || !(prof.metres > 0) || !(prof.samples > 1)) throw new Error(`the profile's note: ${JSON.stringify(prof)}`);
    out.profile = `${prof.samples} samples over ${prof.metres} m, ending at the ${prof.end}`;
    // 4. The log.
    if (log.length !== spec.frames) throw new Error(`${log.length} frames logged of ${spec.frames}`);
    for (let k = 0; k < log.length; k++) {
      const e = log[k];
      if (e.frame !== k || !(typeof e.date === 'string' && /\d{2}:\d{2}$/.test(e.date)) || ![e.groundYears, e.longTermYears, e.beaverYears, e.seasonDay].every(Number.isFinite)) throw new Error(`frame ${k}'s log: ${JSON.stringify(e)}`);
      if (k && !(e.waterTime > log[k - 1].waterTime)) throw new Error(`the water time did not rise at frame ${k}: ${log[k - 1].waterTime} then ${e.waterTime}`);
    }
    const [W, H] = spec.size, a0 = log[0].anchors.stem, a8 = log[8].anchors.stem;
    if (!a0 || !(a0[0] > 0 && a0[0] < W && a0[1] > 0 && a0[1] < H)) throw new Error(`the anchor at the camera's target is not on the frame at frame 0: ${JSON.stringify(a0)}`);
    if (Math.abs(a0[0] - W / 2) > 0.1 * W || Math.abs(a0[1] - H / 2) > 0.1 * H) throw new Error(`the anchor at the camera's target is at ${a0}, not near the middle of ${W} x ${H}`);
    const b0 = log[0].anchors.behind, b8 = log[8].anchors.behind;
    if (!b0 || !b8 || Math.hypot(b8[0] - b0[0], b8[1] - b0[1]) < 5) throw new Error(`the other anchor did not move as the camera turned: ${JSON.stringify(b0)} then ${JSON.stringify(b8)}`);
    out.log = `${log.length} frames, water ${log[0].waterTime}-${log.at(-1).waterTime} s, ${log[0].date}, season day ${log[0].seasonDay}; anchors ${JSON.stringify(a0)} (target) and ${JSON.stringify(b0)} to ${JSON.stringify(b8)} as the camera turned`;
    // 5. The frames.
    const pngs = fs.readdirSync(frames).filter((f) => f.endsWith('.png'));
    if (pngs.length !== spec.frames) throw new Error(`${pngs.length} frames written of ${spec.frames}`);
    const b = fs.readFileSync(path.join(frames, pngs[3]));
    if (b.readUInt32BE(16) !== W || b.readUInt32BE(20) !== H) throw new Error(`frame 3 is ${b.readUInt32BE(16)} x ${b.readUInt32BE(20)}`);
    out.frames = `${pngs.length} PNGs of ${W} x ${H}`;
    return out;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(frames, { recursive: true, force: true });
  }
}
