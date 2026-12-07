// The visual study's sheet (decision 125): three views of Doyles River, each in the two map looks,
// plus the flood in the Prussian-blue variant, rendered by dev/render_movie.mjs with their
// annotations drawn in, then laid out by tools/study_sheet.py into one sheet with the cost a frame.
//
//   W1  the leaf on the hillside above the main stem, 1.2 km away in 3D, with the main stem's flow
//   W5  the flood at its peak, 3D, the water's streaks moving, the main stem's flow and the date
//   W2  the time for water to reach the edge, on the map, its lines at 1 h, 6 h, 1 day, 3 days
//
//   node dev/study_sheet.mjs [--size=1920x1080] [--timing=9] [--looks=cyanotype,...] [--only=w1-venice,...] [--no-render]
//
// Each shot's frames and shot.json go to out/frames/study-<view>-<look>/; the specs to out/study/;
// the sheet to out/study/sheet.png and the costs to out/study/costs.json. A long GPU run: take the
// GPU lease first where the machine's rules ask for one.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out', 'study');
const args = process.argv.slice(2);
const opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const [W, H] = opt('size', '1920x1080').split('x').map(Number);
const TIMING = +opt('timing', 9);
const ONLY = opt('only', null)?.split(',') ?? null;

// Places as fractions of Doyles' square (x east, y south), from its NHD lines: the main stem runs
// from (0.43, 0) to the outlet at (0.72, 1).
const LEAF_FROM = [0.70, 0.575];          // the hillside east of it, about 800 m away
const FLOOD_AT = [0.65, 0.78];            // the main stem's floodplain, 80 % of the way down

const base = { landscape: 'doyles', power: 'full', grid: 1024, size: [W, H], fps: 30, erosion: false, timing: TIMING, readingEvery: 1000 };
const VIEWS = {
  w1: {
    frames: 50, last: 49,
    events: [{ frame: 0, leaf: LEAF_FROM, frames: 400 }],   // the still at 1/8 of its trip: still on the hillside (the trip runs 7 km to the map's edge)
    camera: [{ frame: 0, target: [0.66, 0.585], azimuth: 80, elevation: 35, distanceKm: 1.2, fov: 40 }],   // from the stream's side, looking east up the hillside
    annotations: { flowAt: [0.635, 0.59], clock: true },   // the main stem below the hillside, in the frame
  },
  w5: {
    frames: 1, last: 0,
    warm: { frames: 90, stepsPerFrame: 256 },
    events: [{ frame: -90, rain: { on: true, mmPerH: 60 } }, { frame: -6, rain: { on: false } }],
    camera: [{ frame: 0, target: FLOOD_AT, azimuth: 340, elevation: 38, distanceKm: 2.5, fov: 40 }],
    annotations: { flowAt: FLOOD_AT, clock: true },
  },
  w2: {
    frames: 1, last: 0, view: 'map', overlay: 'edgetime',
    camera: [{ frame: 0, target: [0.5, 0.5] }],
    annotations: { clock: false },
  },
};
const ALL_SHOTS = [
  ['w1', 'venice'], ['w5', 'venice'], ['w2', 'venice'],
  ['w1', 'cyanotype'], ['w5', 'cyanotype'], ['w2', 'cyanotype'],
  ['w5', 'prussian'],
];
const LOOKS = opt('looks', null)?.split(',') ?? null;   // only these looks' rows (the C3 sheet: cyanotype)
const SHOTS = ALL_SHOTS.filter(([, look]) => !LOOKS || LOOKS.includes(look));

await fs.mkdir(OUT, { recursive: true });
const manifest = { size: [W, H], timing: TIMING, shots: [] };
for (const [view, look] of SHOTS) {
  const v = VIEWS[view], name = `study-${view}-${look}`;
  const { last, ...rest } = v;
  const spec = { ...base, ...rest, name, look };
  const file = path.join(OUT, `${name}.json`);
  await fs.writeFile(file, JSON.stringify(spec, null, 2));
  manifest.shots.push({ view, look, name, frame: last });
  if (args.includes('--no-render') || (ONLY && !ONLY.includes(`${view}-${look}`))) continue;
  console.log(`rendering ${name} ...`);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'dev', 'render_movie.mjs'), file, `--only=${last}`], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) { console.error(`${name} failed (${r.status})`); process.exit(r.status || 1); }
}
await fs.writeFile(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
const py = path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const r = spawnSync(py, ['-I', path.join(ROOT, 'tools', 'study_sheet.py'), path.join(OUT, 'manifest.json')], { cwd: ROOT, stdio: 'inherit' });
process.exit(r.status ?? 1);
