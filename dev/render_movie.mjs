// Renders a shot of the Watershed Editor to PNG frames, deterministically: a fixed number of water
// steps (or long-term years) per output frame, whatever the wall clock; the page's own loop, step
// governor and rest logic are off, and the script steps the models itself. Modelled on the flume
// interface's dev/render_movie.js.
//
//   node dev/render_movie.mjs <shot.json> --logon-guard=external [--gpu=<adapter text>] [--only=0,12,40] [--proof=4] [--headed]
//
// --proof=4 draws the shot at a quarter of its size, the labels' type and places to the same scale, to
// judge its motion quickly.
// --only renders just those frames (the simulation still runs through every frame before them, so
// a still is the same picture as that frame of the movie). Frames go to out/frames/<name>/
// (git-ignored) as f00000.png ..., with shot.json beside them: the spec as given, the commit, the
// adapter and the timings. The browser is Playwright's Chromium with WebGPU on the real GPU, on its
// own persistent profile, out/chromium-profile-render (pre-filled as the checks' profile is, see
// dev/harness.mjs; never a fresh or temporary one), so a render and the checks never share a lock.
// Run it in an interactive desktop session. On Windows an ssh login lands in session 0, which has
// no GPU adapter for Chromium, and the page stops with "no WebGPU: adapter".
//
// The shot spec (JSON). Positions are fractions of the grid: [x east, y south], 0 to 1.
// {
//   "name": "s01-doyles-opening",           // folder under out/frames; letters, digits, - and _
//   "landscape": "doyles" | "moormans" | "overview" | "scenes/<name>/scene.json" | { "grown": 2 } | { "generated": 3 },
//   "power": "full", "grid": 1024,           // as ?power= and ?grid= (the grid cap; 2048 needs full)
//   "plants": "nlcd" | "suitability" | "bare",   // default: nlcd where the scene has land cover
//   "fill": true,                            // the streams filled on base flow first (decision 96); default true
//   "fillMs": 5000,                          // its cap here (ms of GPU time); default 5000
//   "size": [3840, 2160], "fps": 30, "frames": 120,
//   "stepsPerFrame": 16,                     // water steps per output frame (0.25 s of water each)
//   "groundSpeed": 1,                        // erosion's speed-up (morph factor); "erosion": false stops it
//   "longTerm": { "yearsPerFrame": 100 },    // the long-term mode instead of storms (C.LT_DT_YEARS a step)
//   "warm": { "frames": 240, "stepsPerFrame": 256, "yearsPerFrame": 1000 },   // run before frame 0, not saved
//   "season": 196 | [{ "frame": 0, "day": 196 }, { "frame": 119, "day": 300 }],   // day of the year (keys eased)
//   "view": "3d" | "map", "overlay": "water", "exaggeration": 1.5, "trees": true,
//                                            // overlays: water depth speed cutfill soil suits moisture heat landuse under beavers ponds edgetime order channels
//   "readingEvery": 30,                      // frames between workings-out of the time to the edge, the stream order and the map's streams (the page's loop does it there); default 30
//   "lodges": false,                         // no lodge domes drawn (default true); dams are ground and still show
//   "contours": true | 20,                   // contour lines: the page's interval for the relief, or every this many m
//   "rain": { "on": true, "mmPerH": 40 },
//   "springs": [[0.42, 0.61]],
//   "events": [                              // at a frame (negative: during the warm-up, -1 its last frame)
//     { "frame": -240, "rain": { "on": true, "mmPerH": 40 } }, { "frame": -120, "rain": { "on": false } },
//     { "frame": 0, "beavers": [0.4, 0.55] },   // beavers on, a family released at the best site near there (what the page said is logged)
//     { "frame": 10, "wall": { "from": [0.3, 0.5], "to": [0.32, 0.52], "height": 8, "width": 30 } },
//     { "frame": 10, "channel": { "from": [..], "to": [..], "depth": 3, "width": 20 } },
//     { "frame": 0, "plantBrush": { "at": [0.5, 0.5], "radiusM": 200, "strength": 1, "mode": "clear" | "plant" | "pasture" | "wild", "community": "cove", "seconds": 2 } },
//     { "frame": 0, "spring": [0.4, 0.6] }, { "frame": 0, "drain": true },
//     { "frame": 0, "overlay": "cutfill" }, { "frame": 0, "view": "map" }, { "frame": 0, "trees": false },
//     { "frame": 0, "section": { "from": [0.2, 0.5], "to": [0.8, 0.5] } },  // the cut, in 3D; "panel": true draws its panel in
//     { "frame": 0, "leaf": [0.4, 0.6], "frames": 60 },   // a leaf dropped there; its line and marker drawn over that many frames
//                                            // (setLeafProgress); the last trip from about the same spot stays as a ghost; its end, time and distance go in the notes
//     { "frame": 0, "card": [0.4, 0.6] },     // the stream card there, drawn into the frame (top right) as the panel is; its lines go in the notes ("card": null takes it away)
//     { "frame": 0, "profile": [0.4, 0.6] }   // the long profile from there down, drawn in the panel's place, its path drawn in 3D as the leaf's line ("profile": null takes it away)
//   ],
//   "streams": true,                         // the streams drawn by their flow on the map (the page's "streams" button); also an event field
//   "cutfillWindowYears": 10000,             // cut and fill as the change over the last this many ground years, at full
//                                            // strength at that window's 98th percentile each frame (also an event field)
//   "cutfillStrength": 1,                    // cut and fill's tint in the looks times this (default 1; also an event field)
//   "beaverYearsPerFrame": 0.02,             // the beavers' own clock: beaver years a frame while beavers or their dams are on the
//                                            // land, rain or not, on top of the rain's (default 0; also an event field; decision 126)
//   "anchors": { "Doyles River": [0.45, 0.6] },   // points for labels added later: each one's place on the output, in pixels, logged every frame
//                                            // (the ground there, drawn, plus "anchorHeightM"; null while behind the camera)
// Every frame written is logged in shot.json's "log": the water time (s), the date, the ground years,
// the long-term years, the beaver years and the season's day, the anchors' places on the output and the leaf's on the map.
//   "camera": [                              // keys; each field eased between keys ("ease": "inOut" (default) | "linear")
//     { "frame": 0, "target": [0.5, 0.5], "targetHeightM": 0, "azimuth": 0, "elevation": 35, "distanceKm": 9, "fov": 40 },
//     { "frame": 119, "azimuth": 360 }       // a key gives only what changes; azimuth 0 looks north, 90 east
//   ],                                       // the map view uses "target" and "widthKm" (the width shown)
//   "cameraSmoothS": 0.8,                   // the camera's keys rounded: every field averaged over this many s each side (a raised
//                                            // cosine), the ground under the target too, so its speed never jumps at a key. It passes near
//                                            // the keys, not through them. A start or stop is gentle where the first or last key is at least
//                                            // this far from the clip's end. Default 0: the keys as given, each key's ease
//   "panel": true,                           // the section panel drawn in, bottom left
//   "furniture": true,                       // on the map: the scale bar, north arrow and legend drawn in
//   "look": "venice" | "cyanotype" | "prussian",   // a map look (decision 125; as ?look=); without one, the editor's own colours (?look=colour)
//   "annotations": { "flowAt": [0.45, 0.6], "clock": "date" }   // in a look: its annotations drawn in (view/annotations.js
//                                            // through the page's drawLookAnnotations); flowAt: the live flow callout on the
//                                            // stream nearest there, read again every readingEvery frames;
//                                            // clock: "date" (the default; with keyed seasons it follows the season's day),
//                                            //   "month" (its name only), { "years": "ground" | "longTerm" | "beaver",
//                                            //   "format": "year {n}" | "{n} years" } (a counter, thousands separated), or false;
//                                            // caption: [{ "text": "...", "from": 0, "to": 90 }] (frames) drawn top left,
//                                            //   fading in and out over CAPTION_FADE_S;
//                                            // hide: kinds left out: streams, landforms, outlet, leaf, legend, credit, callouts, frame
//                                            // scale: every label tier times this (the page's 1; films about 1.8);
//                                            // captionScale: the caption's (scale's when not given; films about 2.5);
//                                            // leafScale: the leaf's marker's least size on screen times this
// }
// The labels keep their places on the ground as the camera moves (view/labelMemory.js), each new place
// chosen to last over the coming camera. With --only the frames between are not drawn, but their labels
// are followed, so a still has the labels where the film has them. "drawn".items in the log: each label's
// key, its place x, y and its ground point's gx, gy (px), alpha, and which place it has taken.
// Each frame's log also has renderMs (the GPU's drawing and its readback) and annotateMs (the
// annotations drawn in), for the looks' cost a frame. "timing": n draws each written frame n more
// times with the look, n times without it (the editor's own) and its annotations n times, and logs
// the medians (timing: { lookMs, plainMs, annotateMs }), so a look's cost is read on the same picture.
// The target's height is the ground there (drawn, with the exaggeration) plus targetHeightM.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.f32': 'application/octet-stream' };
const PROFILE_DIR = path.join(ROOT, 'out', 'chromium-profile-render');   // its own; never the checks' profile, never a fresh one
const FRAMES_DIR = path.join(ROOT, 'out', 'frames');
const READY_TIMEOUT_MS = 120000;
const WINDOWS_EPOCH_OFFSET_US = 11644473600000000n;   // as dev/harness.mjs

const args = process.argv.slice(2);
const specFile = args.find((a) => !a.startsWith('--'));
if (!specFile) { console.error('usage: node dev/render_movie.mjs <shot.json> --logon-guard=external [--gpu=<text>] [--only=0,12] [--headed]'); process.exit(1); }
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',').map(Number) ?? null;
const requiredGpu = args.find((a) => a.startsWith('--gpu='))?.slice(6) ?? null;
const headed = args.includes('--headed');
const proof = Number(args.find((a) => a.startsWith('--proof='))?.slice(8) ?? 1);
if (!(proof >= 1)) { console.error('--proof=<n>: the size divided by n, 1 or more'); process.exit(1); }
const spec = JSON.parse(await fs.readFile(specFile, 'utf8'));
if (!/^[A-Za-z0-9_-]+$/.test(spec.name ?? '')) { console.error('the shot needs a "name" of letters, digits, - and _'); process.exit(1); }
const outDir = path.join(FRAMES_DIR, spec.name);

// Failed-logon guard, as the harness: count Windows event 4625 before and after, stop on a new one.
function failedLogons() {
  if (process.platform !== 'win32') return 0;
  const ps = "try { (Get-WinEvent -LogName Security -FilterXPath '*[System[EventID=4625]]' -ErrorAction Stop | Measure-Object).Count } " +
    "catch { if ($_.FullyQualifiedErrorId -like 'NoMatchingEventsFound*') { 0 } else { 'UNREADABLE' } }";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' });
  const n = Number(r.stdout.trim());
  return Number.isFinite(n) && r.stdout.trim() !== '' ? n : null;
}
const logonsBefore = failedLogons();
if (logonsBefore === null && !args.includes('--logon-guard=external')) {
  console.error('Cannot read the Windows Security log to count failed logons (event 4625). Pass --logon-guard=external when someone else counts before and after.');
  process.exit(1);
}

// The project folder over HTTP, and POST /__frame?file=<name> to write a frame into outDir.
function serve() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (req.method === 'POST' && url.pathname === '/__frame') {
        const file = url.searchParams.get('file') ?? '';
        if (!/^[A-Za-z0-9_.-]+\.(png|json)$/.test(file)) { res.writeHead(400); res.end(); return; }
        const chunks = []; for await (const c of req) chunks.push(c);
        await fs.writeFile(path.join(outDir, file), Buffer.concat(chunks));
        res.writeHead(200); res.end('ok'); return;
      }
      let file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
      if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html');
      const body = await fs.readFile(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
async function prepareProfile() {
  await fs.mkdir(PROFILE_DIR, { recursive: true });
  const file = path.join(PROFILE_DIR, 'Local State');
  let state = {};
  try { state = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* new profile */ }
  const pm = (state.password_manager ??= {});
  if (pm.os_password_last_changed === undefined) {
    pm.os_password_blank = false;
    pm.os_password_last_changed = String(BigInt(Date.now()) * 1000n + WINDOWS_EPOCH_OFFSET_US);
    await fs.writeFile(file, JSON.stringify(state));
  }
}
const git = (a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
const commit = git(['rev-parse', 'HEAD']), dirty = git(['status', '--porcelain', '--untracked-files=no']) !== '';

await fs.mkdir(outDir, { recursive: true });
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
await prepareProfile();
const browser = await chromium.launchPersistentContext(PROFILE_DIR, {
  channel: 'chromium', headless: !headed, viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu'],
});
let code = 0;
try {
  for (const p of browser.pages()) await p.close();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') console.error(`console: ${m.text()}`); });
  // ?start=noise: no opening spin-up of its own; the shot's landscape is made below.
  const q = new URLSearchParams({ start: 'noise', look: 'colour', ...(spec.power ? { power: spec.power } : {}), ...(spec.grid ? { grid: String(spec.grid) } : {}) });
  await page.goto(`${base}/index.html?${q}`);
  await page.waitForFunction(() => window.watershedReady || window.watershedError || window.watershedNoGpu, null, { timeout: READY_TIMEOUT_MS });
  const err = await page.evaluate(() => window.watershedError || (window.watershedNoGpu ? `no WebGPU: ${window.watershedNoGpu}` : null));
  if (err) throw new Error(`the page did not start: ${err}`);
  const adapter = await page.evaluate(() => window.watershed.adapterInfo);
  const desc = JSON.stringify(adapter ?? {});
  if (requiredGpu && !desc.toLowerCase().includes(requiredGpu.toLowerCase())) throw new Error(`the adapter is not "${requiredGpu}": ${desc}`);
  const t0 = Date.now();
  const result = await page.evaluate(renderShot, { spec, only, proof });
  const sidecar = { spec, only, proof, commit, dirty, adapter, frames: result.written, setup: result.setup, notes: result.notes, end: result.end, renderMs: Date.now() - t0, made: new Date().toISOString() };
  sidecar.log = result.log;
  for (const n of result.notes) {
    if (n.beavers) console.log(`frame ${n.frame}: beavers at ${JSON.stringify(n.beavers)}: "${n.said}" (${n.families} families now)`);
    else if (n.leaf) console.log(`frame ${n.frame}: a leaf at ${JSON.stringify(n.leaf)}: ${n.end}, ${n.time} (${n.seconds} s of water), ${n.metres} m${n.ghost ? ', the last trip kept as a ghost' : ''}`);
    else if (n.card !== undefined) console.log(`frame ${n.frame}: the stream card at ${JSON.stringify(n.card)}: ${n.lines ? n.lines.join(' / ') : 'no stream there'}`);
    else if (n.profile !== undefined) console.log(`frame ${n.frame}: the long profile from ${JSON.stringify(n.profile)}: ${n.end ?? 'none'}${n.metres !== undefined ? `, ${n.metres} m, ${n.seconds} s of water` : ''}`);
  }
  if (result.notes.some((n) => n.beavers)) console.log(`at the end: ${result.end.families} families, ${result.end.dams} dams standing, ${result.end.pondCells} pond cells, ${result.end.meadowCells} meadow cells; lodges at ${JSON.stringify(result.end.lodges)}${result.end.lodgesDrawn ? '' : ' (not drawn)'}`);
  await fs.writeFile(path.join(outDir, 'shot.json'), JSON.stringify(sidecar, null, 2));
  console.log(`wrote ${result.written.length} frames to ${path.relative(ROOT, outDir)} in ${((Date.now() - t0) / 1000).toFixed(1)} s${dirty ? ' (uncommitted changes in tracked files)' : ''}`);
} catch (e) {
  console.error(String(e?.stack || e)); code = 1;
} finally {
  await browser.close();
  server.close();
  const after = logonsBefore === null ? null : failedLogons();
  if (after !== null && after > logonsBefore) { console.error(`failed-logon guard: ${after - logonsBefore} new failed logons (event 4625) during the render`); code = 1; }
}
process.exit(code);

// ---- in the page -------------------------------------------------------------------------
async function renderShot({ spec, only, proof }) {
  const w = window.watershed, C = w.constants, state = w.state, view = w.view, q = w.renderer.backend.device.queue;
  const notes = [];   // what the page said to events (a beaver release), for the log and shot.json
  // "lodges": false draws no lodges (the beavers' only marks; their dams are ground and stay).
  if (spec.lodges === false) { const setLodges = view.setLodges.bind(view); view.setLodges = () => setLodges([]); view.setLodges([]); }
  const { pickDown } = await import('/dev/lib/helpers.js');
  const { drawMapFurniture } = await import('/view/mapFurniture.js');
  const { clockDate, seasonDate, yearsText } = await import('/interface/clock.js');
  const { tripTime, LEAF_KNOWN_AFTER_S } = await import('/model/leaf.js');
  const { Vector3 } = await import('three');
  const { createLabelMemory, LABEL_FADE_S, LEAF_WORDS_S } = await import('/view/labelMemory.js');
  const SCENES = { doyles: 'scenes/rivanna-doyles/scene.json', moormans: 'scenes/rivanna-moormans/scene.json', overview: 'scenes/rivanna-overview/scene.json' };
  const PLANT_KINDS = ['cove', 'oak', 'meadow', 'riparian', 'wetland'];
  const fail = (m) => { throw new Error(m); };
  w.pause();   // the page's loop does nothing; this function steps and draws
  const L0 = spec.landscape ?? 'doyles';
  const opts = typeof L0 === 'string' ? { kind: 'scene', scene: SCENES[L0] ?? L0 }
    : L0.grown !== undefined ? { kind: 'grown', seed: L0.grown, size: spec.grid ?? C.DEFAULT_GRID_SIZE }
    : L0.generated !== undefined ? { kind: 'generated', seed: L0.generated, size: spec.grid ?? C.DEFAULT_GRID_SIZE } : fail(`unknown landscape ${JSON.stringify(L0)}`);
  await w.newLandscape(opts);
  if (spec.plants) { const sel = document.querySelector(`[data-group="plantStart"] [data-value="${spec.plants}"]`); if (!sel) fail(`no plant start "${spec.plants}"`); sel.click(); await q.onSubmittedWorkDone(); }
  if (spec.erosion === false) w.erosion.setEnabled(false);
  if (spec.groundSpeed) w.erosion.setMorphFactor(spec.groundSpeed);
  if (spec.exaggeration) view.setExaggeration(spec.exaggeration);
  if (spec.trees !== undefined) view.plantsDrawn = !!spec.trees;   // not setTrees: that times them and remembers the choice
  w.setView(spec.view === 'map' ? 'plan' : 'orbit');
  if (spec.overlay) view.setOverlay(spec.overlay);
  if (spec.cutfillWindowYears) view.setCutFillWindow(spec.cutfillWindowYears, w.groundYearsNow());
  view.setCutFillStrength(spec.cutfillStrength ?? 1);
  const checkedBeaverPace = (v) => { if (!(v >= 0 && Number.isFinite(v))) fail(`beaverYearsPerFrame must be a number 0 or more, not ${JSON.stringify(v)}`); return v; };
  let beaverYearsPerFrame = checkedBeaverPace(spec.beaverYearsPerFrame ?? 0);
  const contours = (c) => { state.contours = c === true ? w.contourInterval() : +c || 0; view.setContours(state.contours); };
  if (spec.contours) contours(spec.contours);
  if (spec.streams !== undefined) w.setStreams(!!spec.streams);
  if (spec.look) { if (!w.constants || !['venice', 'cyanotype', 'prussian'].includes(spec.look)) fail(`unknown look "${spec.look}"`); await w.setMapLook(spec.look); }
  else if (spec.annotations) fail('"annotations" needs a "look"');
  w.setTool('look');
  const T = () => w.terrain, L = () => T().extent, at = (f) => [f[0] * L(), f[1] * L()];
  let ground = await T().readGround();
  const groundAt = (x, z) => { const N = T().size, i = Math.min(N - 1, Math.max(0, Math.floor(x / T().cellSize))), j = Math.min(N - 1, Math.max(0, Math.floor(z / T().cellSize))); return ground[j * N + i]; };
  let fill = null;
  if (spec.fill !== false && !spec.longTerm) { state.filled = null; fill = await w.fillStreams({ capMs: spec.fillMs ?? 5000 }); }
  if (spec.rain) setRain(spec.rain);
  for (const s of spec.springs ?? []) await spring(s);
  if (spec.longTerm) w.setGroundMode('longterm');
  // A spun-up start's water is put down at rest: run it past the leaf's not-yet-known time, so a
  // leaf, card or time to the edge at frame 0 reads the water's own flow (logged in the setup).
  let settle = 0;
  while (w.water.sinceDepthSet < LEAF_KNOWN_AFTER_S) { w.water.step(200); settle += 200 * w.water.dt; await q.onSubmittedWorkDone(); }

  function setRain(r) {
    if (r.mmPerH !== undefined) { w.water.setRain({ mmPerH: r.mmPerH }); w.water.settings.rainMmPerH = r.mmPerH; }
    if (r.on !== undefined) { w.setRain(!!r.on); state.firstRainUntil = 0; }   // no first-rain boost: the steps are the shot's
  }
  async function spring(f) { const [x, z] = at(f); await pickDown(T(), x, z); w.water.addSpringAtPick(x, z); state.springMarkers.push({ x, y: groundAt(x, z), z }); view.setSprings(state.springMarkers); }
  async function line(tool, e) {
    T().setLine({ height: e.height, depth: e.depth, width: e.width });
    T().saveUndo();
    const [ax, az] = at(e.from), [bx, bz] = at(e.to);
    await pickDown(T(), ax, az); T().lineBegin();
    await pickDown(T(), bx, bz); T().lineStep(tool);
    await q.onSubmittedWorkDone();
    w.beaver.afterGroundEdit?.();
    ground = await T().readGround();
  }
  async function applyEvent(e) {
    if (e.rain) setRain(e.rain);
    if (e.spring) await spring(e.spring);
    if (e.beavers) {
      // Beavers on (the page's "beavers on"), then a family released at the best site nearby; what the
      // page said goes in the log and in shot.json, so a release that misses a stream shows.
      w.sidebar.choose('beavers', 'on');
      const [x, z] = at(e.beavers), said = await w.releaseAt(x, z);
      notes.push({ frame: e.frame, beavers: e.beavers, said, families: w.beaver.colonies.filter((c) => c.active).length });
    }
    if (e.wall) await line('wall', e.wall);
    if (e.channel) await line('channel', e.channel);
    if (e.plantBrush) {
      const b = e.plantBrush, [x, z] = at(b.at);
      w.setBrush({ radius: b.radiusM ?? 200, strength: b.strength ?? 1 });
      await pickDown(T(), x, z);
      const n = Math.max(1, Math.round((b.seconds ?? 1) * 60)), k = PLANT_KINDS.indexOf(b.community ?? 'cove');
      if (k < 0) fail(`unknown community "${b.community}"`);
      for (let s = 0; s < n; s++) w.ecology.applyBrush(b.mode ?? 'clear', k, 1 / 60);
      await q.onSubmittedWorkDone();
    }
    if (e.drain) w.water.reset();
    if (e.overlay) view.setOverlay(e.overlay);
    if (e.cutfillWindowYears !== undefined) view.setCutFillWindow(e.cutfillWindowYears, w.groundYearsNow());
    if (e.cutfillStrength !== undefined) view.setCutFillStrength(e.cutfillStrength);
    if (e.beaverYearsPerFrame !== undefined) beaverYearsPerFrame = checkedBeaverPace(e.beaverYearsPerFrame);
    if (e.contours !== undefined) contours(e.contours);
    if (e.view) w.setView(e.view === 'map' ? 'plan' : 'orbit');
    if (e.trees !== undefined) view.plantsDrawn = !!e.trees;
    if (e.season !== undefined) w.setSeasonDay(e.season);
    if (e.longTerm !== undefined) w.setGroundMode(e.longTerm ? 'longterm' : 'storm');
    if (e.streams !== undefined) w.setStreams(!!e.streams);
    if (e.leaf) {
      // A leaf, as the page drops one (the last trip from about the same spot becomes the ghost); drawn over e.frames frames.
      const [x, z] = at(e.leaf), tr = await w.dropLeafAt(x, z);
      state.leafAnim = null;   // the page's own animation is off: the frames draw it
      leafAnim = { from: e.frame, frames: Math.max(1, e.frames ?? 60) };
      view.setLeafProgress(0);
      notes.push({ frame: e.frame, leaf: e.leaf, end: tr.end, seconds: Math.round(tr.seconds), time: Number.isFinite(tr.seconds) ? tripTime(tr.seconds) : null, metres: Math.round(tr.metres), ghost: !!state.leaf.before });
    }
    if (e.card !== undefined) {
      card = null;
      if (e.card) { const [x, z] = at(e.card), c = await w.cardAt(x, z); card = c ? { lines: c.lines.map((l) => new DOMParser().parseFromString(l, 'text/html').documentElement.textContent) } : null; }   // the card's lines are HTML (km&sup2;): as text
      notes.push({ frame: e.frame, card: e.card, lines: card?.lines ?? null });
    }
    if (e.profile !== undefined) {
      profile = null;
      if (e.profile) {
        const [x, z] = at(e.profile), p = await w.profileAt(x, z);
        if (p) {
          profile = p;
          const path = Array.from({ length: p.n }, (_, k) => ({ x: p.x[k], y: p.ground[k] + Math.max(0, p.depth[k]), z: p.z[k] }));
          view.setLeafPaths(path); view.setLeafProgress(1);   // its path in 3D, drawn as the leaf's line
        }
        notes.push({ frame: e.frame, profile: e.profile, end: p?.end ?? null, metres: p ? Math.round(p.metres) : undefined, seconds: p ? Math.round(p.seconds) : undefined, samples: p?.n ?? 0 });
      } else { view.setLeafPaths(null); notes.push({ frame: e.frame, profile: null }); }
    }
    if (e.section) {
      const [ax, az] = at(e.section.from), [bx, bz] = at(e.section.to);
      w.setTool('section');
      await pickDown(T(), ax, az); T().lineBegin();
      await pickDown(T(), bx, bz); w.section.sample();
      state.sectionData = await w.section.read();
      w.sectionView.draw(state.sectionData, view.exaggeration.value);
    }
  }
  // One frame of simulation: storms (water, plants, the ground below, beavers) or the long term.
  async function advance(steps, yearsPerFrame) {
    if (state.groundMode === 'longterm') {
      const n = Math.max(1, Math.round(yearsPerFrame / C.LT_DT_YEARS));
      for (let k = 0; k < n; k++) { w.longTerm.step(1); w.renderer.compute(w.ecology.k.twi); w.ecology.grow(C.LT_DT_YEARS, C.ECO_LT_STEP_YR); if (k % 50 === 49) await q.onSubmittedWorkDone(); }
      await q.onSubmittedWorkDone();
      return;
    }
    if (!(steps > 0)) return;
    w.water.step(steps);
    const sec = steps * w.water.dt, years = w.erosion.enabled ? w.erosion.lifeYearsFor(sec) : 0;
    w.ecology.afterWater(sec, years);
    w.subsurface.afterWater(sec);
    w.beaver.afterWater(sec);
    if (state.beaversOn) {
      state.beaverYears = (state.beaverYears ?? 0) + years;
      // The beavers' own clock (decision 126): beaverYearsPerFrame on top of the rain's, while beavers
      // or their dams are on the land (the page's beaver-years control, by the frame).
      const present = w.beaver.colonies.some((c) => c.active) || w.beaver.dams.some((d) => d.standing);
      if (present && beaverYearsPerFrame > 0) state.beaverYears += beaverYearsPerFrame;
      if (w.beaver.yearAcc + state.beaverYears >= 1) { const y = state.beaverYears; state.beaverYears = 0; await w.beaver.advance(y); view.setLodges(w.beaver.lodges()); }
    }
    await q.onSubmittedWorkDone();
  }
  // Keys: each field eased between the keys that give it.
  const ease = (f, kind) => (kind === 'linear' ? f : f * f * (3 - 2 * f));
  function keyed(keys, frame, field) {
    const ks = keys.filter((k) => k[field] !== undefined).sort((a, b) => a.frame - b.frame);
    if (!ks.length) return undefined;
    if (frame <= ks[0].frame) return ks[0][field];
    for (let i = 1; i < ks.length; i++) {
      if (frame <= ks[i].frame) {
        const a = ks[i - 1], b = ks[i], f = ease((frame - a.frame) / Math.max(1e-9, b.frame - a.frame), b.ease);
        const mix = (u, v) => u + (v - u) * f;
        return Array.isArray(a[field]) ? a[field].map((u, j) => mix(u, b[field][j])) : mix(a[field], b[field]);
      }
    }
    return ks[ks.length - 1][field];
  }
  const camKeys = spec.camera ?? [], seasonKeys = Array.isArray(spec.season) ? spec.season.map((k) => ({ frame: k.frame, day: k.day, ease: k.ease })) : null;
  if (typeof spec.season === 'number') w.setSeasonDay(spec.season);
  const [W, H] = (spec.size ?? [1920, 1080]).map((v) => Math.round(v / proof)), aspect = W / H;
  let mapWidthM = null;   // metres across the output on the map (its frustum is refitted after each render)
  const smoothFrames = (spec.cameraSmoothS ?? 0) * (spec.fps ?? 30), SMOOTH_SAMPLES = 4;   // samples a frame of the average; chosen
  if (!(smoothFrames >= 0)) fail(`cameraSmoothS must be seconds, 0 or more, not ${JSON.stringify(spec.cameraSmoothS)}`);
  // A keyed value (a number or a list) averaged over smoothFrames each side of a frame.
  function rounded(frame, value) {
    if (!smoothFrames) return value(frame);
    const n = Math.ceil(smoothFrames * SMOOTH_SAMPLES); let sum = null, all = 0;
    for (let q = 1 - n; q < n; q++) {
      const v = value(frame + q / n * smoothFrames), weight = 1 + Math.cos(Math.PI * q / n);
      if (v === undefined) return undefined;
      const a = Array.isArray(v) ? v : [v];
      sum = a.map((x, j) => (sum?.[j] ?? 0) + weight * x); all += weight;
      if (q === n - 1) return Array.isArray(v) ? sum.map((x) => x / all) : sum[0] / all;
    }
  }
  function placeCamera(frame) {
    const get = (f, d) => rounded(frame, (q) => keyed(camKeys, q, f)) ?? d;
    const [tx, tz] = at(get('target', [0.5, 0.5]));
    if (view.mode === 'plan') {
      const cam = view.planCamera, km = get('widthKm', null);
      cam.position.set(tx, 100000, tz); view.planControls.target.set(tx, 0, tz);
      cam.lookAt(tx, 0, tz);
      mapWidthM = view.setMapWidth(km === null ? null : km * 1000, aspect);   // widthKm: the frame's width, in every look
      return;
    }
    const e = view.exaggeration.value, under = rounded(frame, (q) => groundAt(...at(keyed(camKeys, q, 'target') ?? [0.5, 0.5]))), ty = (under + get('targetHeightM', 0)) * e;
    const az = get('azimuth', 0) * Math.PI / 180, el = get('elevation', 35) * Math.PI / 180, d = get('distanceKm', L() / 1000) * 1000;
    const cam = view.orbitCamera;
    cam.fov = get('fov', 40);
    cam.position.set(tx - d * Math.sin(az) * Math.cos(el), ty + d * Math.sin(el), tz + d * Math.cos(az) * Math.cos(el));
    view.orbitControls.target.set(tx, ty, tz);
    cam.lookAt(tx, ty, tz); cam.updateProjectionMatrix();
  }
  let leafAnim = null, card = null, profile = null, flowAt = null, lastDrawn = null, frameCost = null;
  // The annotations' clock, caption and hidden kinds at a frame (spec.annotations).
  const CAPTION_FADE_S = 0.5;   // s of the film a caption takes to fade in, and out; chosen (Claude (hub))
  const KINDS = ['streams', 'landforms', 'outlet', 'leaf', 'legend', 'credit', 'callouts', 'frame'];
  if (spec.annotations) {
    const a = spec.annotations, c = a.clock;
    for (const k of a.hide ?? []) if (!KINDS.includes(k)) fail(`annotations.hide: no kind "${k}" (${KINDS.join(', ')})`);
    if (!(c === undefined || c === true || c === false || c === 'date' || c === 'month' || (c && ['ground', 'longTerm', 'beaver'].includes(c.years) && /\{n\}/.test(c.format ?? '{n}'))))
      fail(`annotations.clock: "date", "month", false or { years: "ground" | "longTerm" | "beaver", format: "... {n} ..." }, not ${JSON.stringify(c)}`);
    for (const cp of a.caption ?? []) if (!(typeof cp.text === 'string' && cp.from <= cp.to)) fail(`annotations.caption: { text, from, to } with from <= to, not ${JSON.stringify(cp)}`);
  }
  function dateNow() {
    // With keyed seasons the date follows the season's day (its time of day the water clock's);
    // otherwise the water clock from its start.
    return seasonKeys ? seasonDate(state.clockStart, w.water.time, +state.seasonDay) : clockDate(state.clockStart, w.water.time);
  }
  function clockText() {
    const c = spec.annotations?.clock;
    if (c === false) return false;
    if (c === 'month') return dateNow().text.replace(/^\d+ /, '').replace(/,.*$/, '');
    if (c && typeof c === 'object') {
      const n = c.years === 'ground' ? w.erosion.years ?? 0 : c.years === 'longTerm' ? w.longTerm.years ?? 0 : (w.beaver.years ?? 0) + (w.beaver.yearAcc ?? 0);
      return yearsText(n, c.format ?? '{n}');
    }
    return dateNow().text;
  }
  function captionAt(frame) {
    const a = spec.annotations ?? {}, fade = CAPTION_FADE_S * (spec.fps ?? 30);
    const cp = (a.caption ?? []).find((c) => frame >= c.from && frame <= c.to);
    return cp ? { text: cp.text, alpha: Math.min(1, (frame - cp.from + 1) / fade, (cp.to - frame + 1) / fade) } : null;
  }
  function lookOpts(frame) {
    const a = spec.annotations ?? {};
    return { clock: clockText(), hide: a.hide ?? [], caption: captionAt(frame), typeScale: a.scale ?? 1, captionScale: a.captionScale ?? null,
      dpr: Math.max(1, H * proof / 1080) / proof };   // the type of the full size, scaled down with a proof
  }
  // The labels: their memory, and the coming views they choose their places by.
  const AHEAD_EVERY = 5;   // frames between the coming views; chosen
  const labels = createLabelMemory(), fps = spec.fps ?? 30, lastFrame = (spec.frames ?? 1) - 1;
  const leafProgress = (frame) => Math.min(1, Math.max(0, (frame - leafAnim.from + 1) / leafAnim.frames));
  const leafText = (frame) => (leafAnim ? view.leafEased((frame - leafAnim.from + 1) / leafAnim.frames, LEAF_WORDS_S * fps / leafAnim.frames) : null);
  // What a coming frame will show: its camera, its caption and where its leaf will be.
  function viewAt(frame, from) {
    placeCamera(frame);
    if (leafAnim) view.setLeafProgress(leafProgress(frame));
    return { project: w.lookProjector(W, H), inS: (frame - from) / fps, caption: captionAt(frame), leafAt: view.leafHead()?.at, leafText: leafText(frame) };
  }
  function backTo(frame) { placeCamera(frame); if (leafAnim) view.setLeafProgress(leafProgress(frame)); }
  // The annotations of a frame, drawn on g. The camera and the leaf are at that frame before and after.
  function annotate(g, frame) {
    const soon = viewAt(Math.min(lastFrame, frame + Math.ceil(LABEL_FADE_S * fps)), frame);
    backTo(frame);
    const ahead = () => {
      const views = [];
      for (let f = frame + AHEAD_EVERY; f < lastFrame + AHEAD_EVERY; f += AHEAD_EVERY) views.push(viewAt(Math.min(f, lastFrame), frame));
      backTo(frame);
      return views;
    };
    return w.drawLookAnnotations(g, W, H, { ...lookOpts(frame), memory: labels, time: frame / fps, soon, ahead, leafText: leafText(frame) });
  }
  async function freshFlow(frame) {
    const a = spec.annotations;
    if (a.flowAt && (flowAt === null || frame - flowAt >= (spec.readingEvery ?? 30))) { await w.setFlowCallout(at(a.flowAt)); flowAt = frame; if (!state.flowCallout) fail(`no flow callout at ${JSON.stringify(a.flowAt)} (frame ${frame})`); }
  }
  // A frame between the ones --only asks for: its labels followed on a canvas of one pixel.
  async function followLabels(frame) {
    await freshFlow(frame);
    backTo(frame);
    const c = document.createElement('canvas'); c.width = c.height = 1;
    annotate(c.getContext('2d'), frame);
  }
  view.setLeafLineScale(W / 1600);   // the leaf's line as wide as on a 1600-pixel-wide screen
  view.leafMarkerScale = spec.annotations?.leafScale ?? 1;   // the marker's least size on screen, larger in a film (V2: lost among the crowns)
  // The reading overlays (the time to the edge, the stream order, streams on the map) are worked out
  // by the page's loop, which is paused here: so they are worked out here, before the first frame
  // that draws one and every readingEvery frames after (the water moves under them).
  let readingAt = null, readingFor = null;
  async function freshReading(frame) {
    const ov = view.overlayName, times = ov === 'edgetime', net = ov === 'order' || (state.streams && view.mode === 'plan');
    if (!times && !net) return;
    if (times && w.water.sinceDepthSet < LEAF_KNOWN_AFTER_S) return;   // the water just put down is at rest: its times are not known yet
    const kind = times ? 'times' : 'network';
    if (readingFor === kind && readingAt !== null && frame - readingAt < (spec.readingEvery ?? 30)) return;
    const r = await w.updateReading({ times });
    if (!r) fail(`the ${times ? 'time to the edge' : 'stream network'} could not be worked out at frame ${frame}`);
    readingAt = frame; readingFor = kind;
  }
  // The leaf's place on the map, as the spec's positions; undefined with none.
  function leafPlace() { const h = leafAnim ? view.leafHead() : null; return h ? [+(h.at[0] / L()).toFixed(4), +(h.at[2] / L()).toFixed(4)] : undefined; }
  // Where each anchor falls on the output (pixels from the top left), or null behind the camera.
  function anchorsAt() {
    const out = {};
    if (!spec.anchors) return out;
    view._fitCameras(W / H);
    const e = view.exaggeration.value;
    for (const [name, f] of Object.entries(spec.anchors)) {
      const [x, z] = at(f), v = new Vector3(x, (groundAt(x, z) + (spec.anchorHeightM ?? 0)) * e, z);
      const cam = view.camera, inFront = view.mode === 'plan' || v.clone().sub(cam.position).dot(cam.getWorldDirection(new Vector3())) > 0;
      v.project(cam);
      out[name] = inFront ? [+((v.x + 1) / 2 * W).toFixed(1), +((1 - v.y) / 2 * H).toFixed(1)] : null;
    }
    view._fitCameras(view._w / view._h);
    return out;
  }
  // The stream card's lines in a box at the top right, as the page's card (its colours and font).
  function drawCard(g, lines, k) {
    const el = document.getElementById('stream-card'), cs = el ? getComputedStyle(el) : null, font = cs?.fontFamily || 'sans-serif';
    const pad = Math.round(12 * k), lh = Math.round(18 * k), m = Math.round(24 * k), size = Math.round(13 * k);
    g.save();
    g.font = `600 ${size}px ${font}`;
    const bw = Math.max(...lines.map((l) => g.measureText(l).width)) + 2 * pad, bh = lines.length * lh + 2 * pad, x0 = W - bw - m, y0 = m;
    g.fillStyle = cs && cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : 'rgba(250, 248, 242, 0.95)';
    g.fillRect(x0, y0, bw, bh);
    g.fillStyle = cs?.color || '#222'; g.textBaseline = 'top';
    lines.forEach((l, q) => { g.font = `${q === 0 ? '600 ' : ''}${size}px ${font}`; g.fillText(l, x0 + pad, y0 + pad + q * lh); });
    g.restore();
  }
  async function writeFrame(frame) {
    placeCamera(frame);
    if (leafAnim) view.setLeafProgress(leafProgress(frame));
    view.time.value = frame / (spec.fps ?? 30);   // the water's shimmer on the shot's clock, not the wall's
    if (view.plants) view.plants.frameDt = 1 / (spec.fps ?? 30);   // the trees' ease on the shot's clock too (view/plants.js TREE_EASE_S)
    const t0 = performance.now();
    const px = await view.renderToPixels(W, H);
    const t1 = performance.now();
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), W, H), 0, 0);
    let annotateMs = null;
    if (spec.look && spec.annotations) {
      await freshFlow(frame);
      const t2 = performance.now();
      lastDrawn = annotate(g, frame);
      annotateMs = performance.now() - t2;
    }
    frameCost = { renderMs: +(t1 - t0).toFixed(1), annotateMs: annotateMs === null ? null : +annotateMs.toFixed(2), drawn: lastDrawn };
    if (spec.timing > 0) {
      const med = (a) => { const b = a.slice().sort((x, y) => x - y); return +b[Math.floor(b.length / 2)].toFixed(2); };
      const time = async (n) => { const ms = []; for (let r = 0; r < n; r++) { const a = performance.now(); await view.renderToPixels(W, H); ms.push(performance.now() - a); } return ms; };
      const lookMs = await time(spec.timing);
      let ann = [];
      if (spec.look && spec.annotations) { const sc = document.createElement('canvas'); sc.width = W; sc.height = H; const sg = sc.getContext('2d'); for (let r = 0; r < spec.timing; r++) { sg.clearRect(0, 0, W, H); const a = performance.now(); annotate(sg, frame); ann.push(performance.now() - a); } }
      let plainMs = null;
      if (spec.look) { const keepFlow = state.flowCallout, keepEpoch = state.lookEpoch; await w.setMapLook(''); placeCamera(frame); plainMs = med(await time(spec.timing)); await w.setMapLook(spec.look); state.flowCallout = keepFlow; state.lookEpoch = keepEpoch; placeCamera(frame); }
      frameCost.timing = { n: spec.timing, lookMs: med(lookMs), plainMs, annotateMs: ann.length ? med(ann) : null };
    }
    const k = W / 1600;   // drawn-in parts scaled as on a 1600-pixel-wide screen
    if (view.mode === 'plan' && spec.furniture) {
      drawMapFurniture(g, W, H, mapWidthM / W, k, view.mapLegend());
    }
    if (profile || (spec.panel && state.sectionData)) {
      const s = w.sectionView.canvas;
      if (profile) { w.sectionView.show(true); w.sectionView.drawProfile(profile); } else w.sectionView.draw(state.sectionData, view.exaggeration.value);
      const pw = Math.round(s.width * k / Math.min(window.devicePixelRatio || 1, 2)), ph = Math.round(s.height * k / Math.min(window.devicePixelRatio || 1, 2)), m = Math.round(24 * k);
      g.drawImage(s, m, H - ph - m, pw, ph);
    }
    if (card?.lines) drawCard(g, card.lines, k);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const file = `f${String(frame).padStart(5, '0')}.png`;
    const res = await fetch(`/__frame?file=${file}`, { method: 'POST', body: blob });
    if (!res.ok) fail(`could not write ${file}: ${res.status}`);
    return file;
  }

  const warm = spec.warm ?? {}, warmFrames = warm.frames ?? 0, frames = spec.frames ?? 1, last = only ? Math.max(...only) : frames - 1;
  if (only && only.some((f) => !(f >= 0 && f < frames))) fail(`--only frames must be within 0..${frames - 1}`);
  const events = spec.events ?? [];
  const written = [], log = [];
  for (let f = -warmFrames; f <= last; f++) {
    for (const e of events.filter((x) => x.frame === f)) await applyEvent(e);
    if (seasonKeys) w.setSeasonDay(keyed(seasonKeys, f, 'day'));
    const inWarm = f < 0;
    await advance(inWarm ? (warm.stepsPerFrame ?? spec.stepsPerFrame ?? C.WATER_STEPS_PER_FRAME) : (spec.stepsPerFrame ?? C.WATER_STEPS_PER_FRAME),
      inWarm ? (warm.yearsPerFrame ?? spec.longTerm?.yearsPerFrame ?? 0) : (spec.longTerm?.yearsPerFrame ?? 0));
    view.tickCutFill(w.groundYearsNow());
    if (!inWarm && (!only || only.includes(f))) {
      await freshReading(f);
      if (view.cfWindow && view.overlayName === 'cutfill') await w.updateCutFillScale();   // the window's 98th percentile, a frame
      written.push(await writeFrame(f));
      log.push({ frame: f, waterTime: +w.water.time.toFixed(2), date: dateNow().text, groundYears: +(w.erosion.years ?? 0).toFixed(3), longTermYears: +(w.longTerm.years ?? 0).toFixed(1), beaverYears: +(w.beaver.years + (w.beaver.yearAcc ?? 0)).toFixed(3), seasonDay: +(+state.seasonDay).toFixed(2), anchors: anchorsAt(), leaf: leafPlace(), ...frameCost, flow: state.flowCallout?.text ?? undefined });
    } else if (!inWarm && spec.look && spec.annotations) { await freshReading(f); await followLabels(f); }
  }
  const lodges = w.beaver.lodges().map((l) => [+(l.x / L()).toFixed(3), +(l.z / L()).toFixed(3)]);   // as fractions of the map, as the spec's positions
  const end = { families: w.beaver.colonies.filter((c) => c.active).length, dams: w.beaver.dams.filter((d) => d.standing).length, pondCells: w.beaver.stats.pondCells, meadowCells: w.beaver.stats.meadowCells, lodges, lodgesDrawn: spec.lodges !== false };
  return { written, notes, log, end, setup: { fill, settleS: settle, size: T().size, cellSize: T().cellSize, waterTime: w.water.time, groundYears: w.erosion.years, longTermYears: w.longTerm.years } };
}
