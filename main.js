// Wires the three layers together: model (terrain, water, erosion, long term on the GPU), view
// (drawing them, the section profile) and interface (sidebar, keys, pointer, guide, scene files).
// Also exposes window.watershed for the headless checks in dev/checks/.

import { WebGPURenderer, LinearSRGBColorSpace, Matrix4 } from 'three';
import { Terrain } from './model/terrain.js';
import { Water } from './model/water.js';
import { Erosion } from './model/erosion.js';
import { LongTerm } from './model/longterm.js';
import { Channel } from './model/channel.js';
import { Section } from './model/section.js';
import { Ecology } from './model/ecology.js';
import { Beaver } from './model/beaver.js';
import { Subsurface, groundwaterT0 } from './model/subsurface.js';
import { MIDSUMMER_DAY, COMMUNITY_NAMES } from './view/plants.js';
import { conditionDem } from './model/fill.js';
import { PIPES } from './model/pipes.js';
import { walkLeaf, filledGround, drainageArea, tripTime, sheetNAt, pavedAt, LEAF_KNOWN_AFTER_S, LEAF_STILL_M_PER_S } from './model/leaf.js';
import { SUB_START_RECHARGE_MM_PER_YR, SECONDS_PER_YEAR, BEAVER_Q2_EQ, M2_PER_MI2, M3S_PER_CFS } from './model/constants.js';
import { Reading } from './model/reading.js';
import { HEIGHTS_ENCODING, BYTES_ENCODING, planesToHeights, inflateRaw } from './interface/compact.js';
import * as C from './model/constants.js';
import { TerrainView, DEFAULT_VERTICAL_EXAGGERATION, MAP_LOOKS, LOOK_TIME_MARKS_S } from './view/terrainView.js';
import { inkLines, streamPaths, drawAnnotations, contourPolylines, ANNOTATION_STYLES } from './view/annotations.js';
import { createLabelMemory, LEAF_WORDS_S } from './view/labelMemory.js';
import { SectionView } from './view/sectionView.js';
import { drawMapFurniture } from './view/mapFurniture.js';
import { Sidebar, Pointer } from './interface/sidebar.js';
import { Guide } from './interface/guide.js';
import { GUIDE_STEPS } from './interface/guide-text.js';
import { makeZip, readZip } from './interface/zip.js';
import { Activity } from './interface/activity.js';
import { StepClock, SPEED_S_PER_S, SEASON_FOLLOWS_S_PER_S, SPEED_SHORT_SHARE, clockDate, clockStartFor, speedText } from './interface/clock.js';
import { classifyDevice, gridCap, POWER_MODES, FALLBACK_GRID, SMALL_GRID, UNKNOWN_FRAME_MS } from './interface/device.js';
import { spunKeyOf } from './model/spunKey.js';
import { downsampleHeights, downsampleClasses, downsampleChannels, downsampleLabels } from './model/resample.js';

const SCULPT_TOOLS = new Set(['raise', 'lower', 'smooth', 'flatten']);
const LINE_TOOLS = new Set(['wall', 'channel']);
const STROKE_TOOLS = new Set([...SCULPT_TOOLS, ...LINE_TOOLS, 'rain', 'section', 'plants']);
const CURSOR_TOOLS = new Set([...SCULPT_TOOLS, 'rain', 'spring', 'plants', 'beaver']);
const PICK_TOOLS = new Set([...CURSOR_TOOLS, ...LINE_TOOLS, 'section']);
const TOOL_KEYS = ['look', 'raise', 'lower', 'smooth', 'flatten', 'wall', 'channel', 'rain', 'spring'];   // keys 1-9
const TOOLS = [...TOOL_KEYS, 'section', 'plants', 'beaver', 'leaf'];
const PLANT_KINDS = ['cove', 'oak', 'meadow', 'riparian', 'wetland'];   // the plant brush's communities, in the model's order
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const GROWN_SEEDS = [1, 2, 3, 4];   // seeds with a landscape grown by erosion in scenes/grown-<seed>/ (decision 60)
const SCENES = {   // the landscape menu's real places (tools/rivanna_*.py)
  doyles: 'scenes/rivanna-doyles/scene.json',
  moormans: 'scenes/rivanna-moormans/scene.json',
  overview: 'scenes/rivanna-overview/scene.json',
};
const READOUT_INTERVAL_MS = 500;   // how often the readout is refreshed; chosen
const CUTFILL_SCALE_MS = 2000;     // how often the cut/fill colour scale is refreshed from the ground (a probe); chosen
const IMAGE_WIDTH_PX = 4096;       // saved stills are this wide; chosen (print and slides)
const SECTION_READ_MS = 120;       // how often the section profile is read back while drawing; chosen
const SCENE_FORMAT = 'watershed-editor-scene/1';
// Resting when settled (decision 63): with no rain, springs or tool at work, the water is settled
// when almost nothing leaves the map and nothing on it moves faster than SETTLED_SPEED.
const SETTLED_OUTFLOW_M3_PER_S = 0.05;   // m^3/s leaving at the edges; chosen (a trickle; a rained-on Doyles River sends out 3.5)
const SETTLED_SPEED_M_PER_S = 0.02;      // m/s, fastest water deeper than SETTLED_DEPTH_M; chosen (2 cm/s: still ponds, the last films seeping)
const SETTLED_DEPTH_M = 0.001;           // m; thinner films are ignored for the speed test; chosen
const SETTLED_READOUTS = 2;              // readouts in a row (READOUT_INTERVAL_MS apart) that must pass before the speed test; chosen
// ... or the water is only receding: after rain, Doyles River still sends out about 1 m^3/s for
// hours of water time (minutes on screen), so the page also rests once the water on the map changes
// by less than RECEDING_SHARE_PER_WATER_S each second of water time, over the last
// RECEDING_SPAN_WATER_S of water time. It is measured in water time, not on screen, so it does not
// depend on the frame rate or the steps a frame (check 49 failed under a busy GPU when it was per
// second on screen). It is judged over a span, not readout by readout: on base flow the ground hands
// its water up only every SUB_STEP_S, so the stored water saws up and down between readouts, and its
// trend while the streams still fill lies near the threshold (about 2.2e-5 a second on the opening at
// 880 s). Pairs of readouts a few water seconds apart (a slow or shared GPU) then fell under it four
// in a row by chance, and the opening rested before its streams had filled (2026-12-03, check 79).
const RECEDING_SHARE_PER_WATER_S = 0.005 / 240;   // share of the stored water per second of water time: the earlier 0.005 a second on screen at the default 4 s of water a frame and 60 frames/s (by half in about 9 hours of water time); chosen
const RECEDING_SPAN_WATER_S = 3600;      // s of water time the trend is judged over: 60 of the ground's hand-offs (SUB_STEP_S); chosen (Claude (hub))
const BEAVER_PACE_DEFAULT_YR_PER_MIN = 15;   // the beavers' own clock: beaver years a minute of watching while the water runs, rain or not (decision 126: "something like 1 beaver year every 4 s", Brad 2026-12-08); its control runs 0 (the rain's years alone) to 60
const BEAVER_FLOOD_LOOK_MS = 1000;       // ms between looks at the storm's power over the dams ("floods breach dams" on); chosen
// What "release beavers" says (stage 3 part 4), by the model's reason.
const BEAVER_NOTICES = {
  settled: 'Beavers settled here and built their first dam.',
  'not a stream': 'No stream here. Click on a stream to release beavers.',
  'too steep': 'Too steep here. Beavers build on gentle streams.',
  'no trees near': 'No trees close by for beavers to eat and build with.',
  'floods too strong': 'Floods here would wash a dam away.',
  'too much water to dam': 'Too much water here for beavers to dam.',
  'another colony lives here': 'Another family of beavers already lives on this stretch of stream.',
  'too many colonies': 'This map has as many beaver families as it can hold.',
  'too many dams': 'This map has as many dams as it can hold.',
  'no site': 'The beavers found no place to build here.',
  off: 'Turn the beavers on to release some.',
  longterm: 'Beavers need years to work. Set the ground clock to storms, then release them.',
};
const NOTICE_MS = 7000;                  // ms a one-line notice stays up; chosen
const GPU_ERROR_NOTICE_MS = 60000;       // ms the notice of a graphics card error stays up; chosen (long enough to read and copy the console)
const GPU_ERROR_NOTICE = `the graphics card reported an error, so part of the view may not be drawn. Please send the lines that start with "watershed GPU error" from the browser's console`;
const GPU_LOST_NOTICE = `the graphics card stopped working for this page. Reload it, and please send the text from the browser's console`;
const FILL_NOTICE = 'filling the streams with water seeping up from the ground';
const DEEP_LINE = (v) => `of that, from water held deep in the weathered rock <span class="hv">${v}</span> m&sup3;/s`;   // the groundwater zone (decision 123); prose-linted
const FILL_MS_GOVERNED = 1500;           // ms of wall time at most for the spin-up on balanced and saver; chosen (the hub, 2026-12-02)
const FILL_MS_FULL = 1000;               // ms at full power; chosen (the hub, 2026-12-02)
const FILL_CHUNK_MS = 150;               // ms of GPU work a chunk of the spin-up aims at, so its cap is kept; chosen
const FILL_FIRST_STEPS = 64;             // water steps in the first chunk, to time them; chosen
// The relaxed start over frames (decision 127): on the user's openings the water under the ground
// relaxes a slice a frame after the landscape shows (Subsurface.relaxTick), the water still meanwhile.
const RELAX_FRAME_MS = 30;               // ms between frames the slices aim at (about 33 frames/s while it relaxes); chosen
const RELAX_FIRST_SUBSTEPS = 8;          // sub-steps in the first slice; then 1.25 times more a frame under RELAX_FRAME_MS, 0.75 times over it; chosen
const READBACK_TIMEOUT_MS = 8000;       // ms a readback from the GPU may take before it is given up; chosen (a 2048 speed test takes about 0.1 s here; one hung in a full run of the checks with the GPU shared)
const RUNNING_LABEL = 'running';
const RESTING_LABEL = 'resting';
const RESTING_LINE = 'resting, nothing is changing, click or press space to run';
const RESTING_DRY_LINE = 'resting, the land is dry, turn on rain to see water flow';
const LEAF_LONGEST_S = 10 * 3600 + 58 * 60;   // s, a long trip's time, for the room the leaf's words are given in the looks; chosen
const LEAF_SCREEN_MS = 8000;             // ms a leaf takes to follow its path on screen, whatever the trip's length; chosen
const LEAF_NOTICE_MS = 12000;            // ms the leaf's trip stays said; chosen
const LEAF_SAME_SPOT_CELLS = 3;          // cells; a drop this near the last is the same spot, and the last trip is kept to compare; chosen
const LEAF_EDGE = (t, d) => `the leaf reached the edge of the map after ${t}, ${d} downstream`;
const LEAF_POND = (t, d) => `the leaf came to rest in a pond with no way out after ${t}, ${d} downstream`;
const LEAF_HOLLOW = (t, d) => `the leaf came to rest in a dry hollow after ${t}, ${d} downstream. Water stays here until the hollow fills`;
const LEAF_CAP = (d) => `the leaf was still going after ${d}`;
const LEAF_UNKNOWN = 'the water is only starting to move, so drop the leaf again in a moment';
const LEAF_BEFORE = (t) => `, against ${t} last time from here`;
// The words on the map looks (decision 125, a study): the live callouts, the time-to-the-edge lines
// and the furniture. Prose-linted by Claude (hub) before the study's stills.
const LOOK_FLOW_ALONE = (q) => `${q} m³/s`;   // a river with much of its basin off the map (streamsWithLines in model/leaf.js)
const LOOK_FLOW = (q, against) => `${q} m³/s, ${against}`;            // the main stem's flow, live
const LOOK_FLOW_DRY = 'dry now';
const LOOK_LEAF = (t, d) => `the leaf, ${t} and ${d} so far`;          // the leaf's time and distance so far, live
const LOOK_OUTLET = 'outlet';
const LOOK_OUTLET_NOTE = (n) => `where ${n} leaves the map`;          // a proper name as it stands: "where Doyles River leaves the map"
const LOOK_OUTLET_MEETS = (n, m) => `where the ${n} meets the ${m}`;   // the river's own name without "River": "where the Rivanna meets the James" (Claude (hub) 2026-12-07)
const riverShort = (n) => n.replace(/ River$/, '');
const LOOK_TIME_WORDS = ['1 hour', '6 hours', '1 day', '3 days'];     // LOOK_TIME_MARKS_S, in words
const LOOK_TIME_LEGEND = 'time for water to reach the edge';
const READOUT_CUTFILL_LOOK = (c, f) => `cut / fill at full strength for <span class="hv">${c}</span> worn away (magenta) and <span class="hv">${f}</span> laid down (white)`;   // the look's colours (V2)
const LARGE_SQUARE_M = 30000;           // m across: a square this large (the basin's overview) gets fewer names; chosen
const LARGE_SQUARE_NAME_SHARE = 0.03;   // there, streams named only where they drain this share of the first named (the Rivanna: 60 km2); chosen
const DEFAULT_LOOK = 'cyanotype';       // the page's look (Brad's pick, 2026-12-07)
const TIME_BAND_SMOOTH_M = 60;          // m; the time bands' edges smoothed over this either side before their lines are drawn (Claude (hub) 2026-12-07: the lines read as scattered bits); chosen
const TIME_LINE_MIN_M = 2000;           // m; time lines shorter than this left out; chosen
const TIME_LINE_WIDTH = 2.2;            // px per 1000 of height; chosen (heavier than the 1.4 before)
const FLOW_SNAP_CELLS = 5;               // cells searched round a flow callout's point for the one draining the most, so it lands on the main stem; chosen (Claude (hub) 2026-12-07)
const LOOK_CREDIT = 'Names from GNIS and NHDPlus HR, ground from 3DEP (USGS)';
// Reading the watershed on the map (stage 4 part 2): the time to the edge and the stream order are
// worked out off the page's thread (model/readingWorker.js) over one readback. The time to the edge
// when its overlay is chosen and then every READING_REFRESH_MS while the water runs; the stream
// network (the order overlay, and the streams on the map) when chosen and after the ground changes:
// an edit, a wall, or every READING_GROUND_REFRESH_MS while erosion runs.
const READING_REFRESH_MS = 5000;         // ms between refreshes of the time to the edge while the water runs; chosen
const READING_GROUND_REFRESH_MS = 30000; // ms between refreshes of the network while erosion changes the ground; chosen
const READING_SAMPLE = 16;               // every this many cells counted for the readout's half and farthest; chosen
const READING_LINE = (half, far) => `half the map reaches the edge within <span class="hv">${half}</span>, the farthest place in <span class="hv">${far}</span>`;
const READING_NO_WAY_LINE = (pc) => `, <span class="hv">${pc}</span> with no way out`;
const READING_WAIT_LINE = 'working out the time to the edge';
// The stream card (stage 4 part 3): a click with the look tool on a stream, or a long press on a
// phone. Against normal is the flow over R a, the steady base flow (R the steady recharge,
// SUB_START_RECHARGE_MM_PER_YR, decisions 81-82); a flood is the site's 2-year flood or more, Q2 from
// its drainage area by the Blue Ridge regression (BEAVER_Q2_EQ: Austin, Krstolic and Wiegand 2011,
// USGS SIR 2011-5144, Table 3) (Claude (hub)).
// The clock and its speed steps (stage 4 part 4, interface/clock.js). A speed step asks for water
// seconds per second on screen; each frame takes the whole steps that make up its share (StepClock),
// at most CLOCK_MAX_STEPS and what the governor allows. The slider under "more" still sets the steps
// a frame directly, and then no step is lit.
const CLOCK_MAX_STEPS = 512;            // water steps a frame at most from a speed step; chosen (1 h/s at 60 frames/s is 240)
const CLOCK_METER_MS = 1000;            // ms over which the speed reached is measured; chosen
const CLOCK_LINE = (date, since, paused) => `<span class="hv">${date}</span> &middot; ${since}${paused ? ' (paused)' : ''}`;
const CLOCK_SHORT_LINE = (asked, running) => `asked <span class="hv">${asked}</span>, running <span class="hv">${running}</span>`;
const CARD_DRY_M3_PER_S = 0.001;        // m^3/s; less is "dry now"; chosen
const CARD_NORMAL_BANDS = [0.5, 1.5];   // flow over R a: under the first below normal (CARD_LOW_BANDS), up to the second "about normal"; chosen
const CARD_LOW_BANDS = [[0.05, 'less than a twentieth of normal'], [0.15, 'about a tenth of normal'], [0.25, 'about a fifth of normal'], [0.4, 'about a third of normal'], [0.5, 'less than half of normal']];   // flow over R a under each bound; chosen (Claude (hub), 2026-12-03: at 0.11 "less than half" understated it)
const CARD_NAME = (n) => n;
const CARD_TRIBUTARY = (n) => `unnamed tributary of ${n}`;
const CARD_UNNAMED = 'unnamed stream';
const CARD_ON_LINE = 'stream';   // on a river's surveyed line with no name on it or below it, or a cell a larger river only clips
const CARD_AREA = (a) => `drains ${a} km&sup2;`;
const CARD_FLOW = (q, against) => `carrying ${q} m&sup3;/s, ${against}`;
const CARD_FLOW_ALONE = (q) => `carrying ${q} m&sup3;/s`;   // a river with much of its basin off the map, or a side channel: not set against normal
const CARD_OFF_MAP = 'part of its basin is off this map, so it carries less here than the real stream';
const CARD_DRY = 'dry now';
const CARD_SPEED = (v) => `flowing ${v} m/s where it is strongest`;
const CARD_ORDER = (o) => `stream order ${o}`;
const CARD_EDGE = (t) => `water from here reaches the edge in ${t}`;
const STORM_COUNTS = (n) => (n > 1 ? `each storm counts as ${n}` : 'each storm counts once');   // the ground speed (decision 146)
const OLD_SPEED_NOTICE = 'This landscape was saved with a faster ground speed. It opens at 1 now, with its ground as you saved it.';
const RAIN_FALLEN_LINE = (mm) => `rain fallen <span class="hv">${mm}</span> mm`;
const CARD_NO_WAY = 'water from here has no way out';
const CARD_FLOODED = 'flooded ground, not a stream';
const CARD_FLOODED_FLOW = (d, v) => `water ${d} m deep here, flowing ${v} m/s`;
const CARD_FLOODED_STILL = (d) => `still water ${d} m deep here`;
const CARD_UNKNOWN = 'the water is only starting to move, so its time to the edge is not known yet';
const AGAINST = { low: (ratio) => CARD_LOW_BANDS.find(([b]) => ratio < b)[1], normal: 'about normal', times: (n) => `${n} times normal`, flood: (n) => `${n} times normal, a flood` };
const GPU_ERRORS_LOGGED = 20;            // errors written to the console at most (one bad pipeline can report every frame); chosen
const TREES_COST_FRAMES = 10;            // frames drawn with and without trees to measure their cost; chosen
const GOVERNOR_WARMUP_MS = 2500;         // ms after a new landscape before the step governor acts: its first frames compile shaders and would read as slow; chosen (decision 76)
const FULL_WINDOW_MS = 2000;             // ms of frames full power's governor averages over (decision 84); chosen: a stray slow frame, about one a second, adds 0.2 ms to the mean, a grid over budget 1 ms or more
const FULL_SLOW_MS = 18;                 // ms, the mean interval between frames over FULL_WINDOW_MS above which full power cuts water steps (under 55 frames/s: a grid too big for the frame budget); chosen (decisions 69, 84)
const FULL_WORK_ROOM_MS = 16;            // ms: while a frame's GPU work (submit to done, state.workMs) takes less, full power gives steps back, in proportion to the room, at most FULL_CLIMB times at once (open item 40: one step at a time, and only under a 17.5 ms mean interval, it stuck at 15 steps for minutes with the display pacing the frames at 17.4-17.8 ms); chosen (just under a 60 Hz frame: at 2048 with 11 steps it reads 17.8 ms and the page runs at 56-58 frames/s, so it reads the frame's own GPU time)
const FULL_CLIMB = 1.5;                  // at most this times the steps at one give-back; chosen
const FULL_CLIMB_READOUTS = 2;           // readouts in a row (1 s) with room before a give-back; chosen
const FULL_CEILING_MS = 30000;           // ms a step count that ran slow just after it was given back is not tried again; chosen (decision 84)
const GOVERNOR_FPS = 30;                 // frames/s the balanced and saver modes hold by cutting water steps; chosen (the hub's phone target)
const SLOW_FRAME_FACTOR = 4;             // a frame this many times its budget (about 133 ms in balanced, 72 in full) cuts the water steps at once; chosen (frames this slow make the page look frozen)
const SLOW_FRAMES_IN_A_ROW = 2;          // such frames in a row before the cut; chosen (a shader compiling on an overlay change makes one)
const SLOW_FRAME_HOLD_FRAMES = 3;        // frames after a cut that are not judged: they were queued on the GPU at the old steps; chosen (a browser queues 2-3 frames)
const FRAME_MS_MAX = 250;                // ms; one frame counts at most this much in the frame-time average, so a few very slow frames do not hold the steps down for long; chosen (the old cut-off)
const DRAWER_SLIDE_MS = 300;             // ms; the drawer's 0.25 s slide (style.css) and a little more, before the guide measures it
const FIRST_RAIN_MS = 10000;             // ms; the first rain on a landscape, in balanced or saver, runs more water steps for this long; chosen (the hub: the first 10 s should look wet)
const FIRST_RAIN_BOOST = 4;              // times the water steps a frame during the first rain, as far as the step governor allows; chosen (2x makes up 30 frames/s against 60, 2x more for a visible first rain)
const GUIDE_GAP_PX = 10;                 // px between the guide card and the drawer below it, and above a control it points at; chosen

async function start() {
  const canvas = document.getElementById('view');
  const state = {
    tool: 'look', running: true, waterRunning: true, beaversOn: true, beaverPace: BEAVER_PACE_DEFAULT_YR_PER_MIN, damStorms: false, waterSteps: C.WATER_STEPS_PER_FRAME, groundMode: 'storm',
    groundwater: C.GROUNDWATER_ON, groundwaterOpts: { m: C.GROUNDWATER_M_M, cPerH: C.GROUNDWATER_C_PER_H, pattern: C.GROUNDWATER_PATTERN, dcM: C.GROUNDWATER_LEAK_DC_M },   // the groundwater zone under the layer (decision 123); checks set it, and the next landscape builds it
    last: performance.now(), frameMs: 0, readout: null, readoutAt: 0, readoutBusy: false, helpHidden: false,
    sectionAt: 0, sectionBusy: false, sectionData: null, recorder: null, gpuMs: null, gpuFrames: 0, gpuBusy: false,
    cutFillAt: 0, cutFillBusy: false, cutFillScale: null,
    reading: { gen: 0, at: -Infinity, groundAt: -Infinity, edits: -1, open: null, busy: false, force: false, worker: null, next: 0, waiting: new Map(), stats: null, ms: null },   // time to the edge and stream order (stage 4 part 2)
    streams: false,         // streams by their flow on the map
    groundEdits: 0,         // strokes and undos to the ground so far (the stream network is worked out again after one)
    clockSpeed: null,       // the speed step (a key of SPEED_S_PER_S), or null for the slider's steps a frame
    clock: null,            // its StepClock
    clockStart: 0,          // day of the year (fractional) the water clock started at
    meter: null,            // { wall, water, rate }: the speed reached, water s per s
    profile: null,          // the long profile shown (longProfile in model/leaf.js), or null
    names: null,            // the scene's stream names: { grid (u16 a cell, 0 none), table } (stage 4 part 3)
    card: null,             // the stream card shown: its data and lines
    readbackTimeouts: {},   // readbacks given up after READBACK_TIMEOUT_MS, by name (guarded())
    plantBrush: 'plant', plantKind: 'oak', plantStart: null,
    seasonDay: MIDSUMMER_DAY,   // day of the year the plants are drawn at in the storm mode (a setting, not a clock: decision 48)
    sim: { asleep: false, wokeAt: 0, passes: 0, testing: false },   // resting when settled (decision 63)
    relax: null, relaxed: null, fillAfterRelax: false,   // the relaxed start over frames: the slice size under way, the last one ended (decision 127)
    keepRunning: false,     // "running" pressed (or space): no rest until a pause, a new landscape or a hidden tab (decision 99)
    restSetting: null,      // "rest when settled": true, false, or null for the power mode's default (on for balanced and saver)
    power: 'full', stepsCap: null, fullOk: 0, slowFrames: 0, slowHold: 0, window: [], restoredTo: null, ceiling: null, ceilingUntil: 0, onBattery: false, gridCap: C.DEFAULT_GRID_SIZE, device: null,
  };

  const labelMemory = createLabelMemory();   // the page's labels in a look: where each one is kept (view/labelMemory.js)
  let labelsNext = 0;                        // the frame asked for to finish their fades (finishLabels)
  let activity = null;   // when to draw and when to rest (interface/activity.js), made before the first landscape
  // Without WebGPU, a plain page says what is needed, with a still of Doyles River.
  if (!navigator.gpu) return showNoGpu('none');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!adapter) return showNoGpu('adapter');
  const info = adapter.info ?? {};
  const adapterInfo = { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description, isFallbackAdapter: !!info.isFallbackAdapter };

  // Ask for the adapter's own buffer limits (the grid is sized from them, decision 63); if the
  // device cannot be made with them, try WebGPU's defaults.
  const wanted = {};
  for (const k of ['maxBufferSize', 'maxStorageBufferBindingSize']) if (adapter.limits?.[k]) wanted[k] = adapter.limits[k];
  const makeRenderer = (requiredLimits) => {
    const r = new WebGPURenderer({ canvas, antialias: true, powerPreference: 'high-performance', trackTimestamp: true, requiredLimits });
    // The colours in the shaders are authored as they should look (display values), and every look
    // since phase D was judged on stills read back from render targets, which three.js leaves
    // unconverted. So the canvas draws them unconverted too: the screen matches the stills
    // (decision 56; before, the screen was converted to sRGB and looked paler and greyer).
    r.outputColorSpace = LinearSRGBColorSpace;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    return r;
  };
  let renderer = makeRenderer(wanted);
  try { await renderer.init(); }
  catch (e) {
    console.warn(`WebGPU device with the adapter's limits failed (${e.message || e}); using the defaults`);
    renderer.dispose?.(); renderer = makeRenderer({});
    try { await renderer.init(); } catch (e2) { return showNoGpu('device', String(e2.message || e2)); }
  }
  if (!renderer.backend.isWebGPUBackend) return showNoGpu('webgl');
  // Errors the graphics card reports that nothing caught (a pipeline that would not build, a buffer
  // laid out differently on another GPU): written to the console with a clear prefix, kept for the
  // checks, and said once in the page, so a report from another machine says what failed.
  window.watershedGpuErrors = [];
  renderer.onError = (e) => {
    const list = window.watershedGpuErrors;
    list.push({ type: e.type, message: e.message });
    if (list.length <= GPU_ERRORS_LOGGED) console.error(`watershed GPU error ${list.length} (${e.type}): ${e.message}`);
    if (list.length === 1) showNotice(GPU_ERROR_NOTICE, GPU_ERROR_NOTICE_MS);
  };
  renderer.onDeviceLost = (info) => {
    if (info?.reason === 'destroyed') return;   // the page let it go itself
    console.error(`watershed GPU device lost (${info?.reason ?? 'no reason given'}): ${info?.message ?? ''}`);
    showNotice(GPU_LOST_NOTICE, GPU_ERROR_NOTICE_MS);
  };
  // What this device can carry, and its power mode (decision 63).
  state.device = classifyDevice(adapterInfo, renderer.backend.device.limits);
  const query0 = new URLSearchParams(location.search);
  const gridOverride = [256, 512, 1024, 2048].includes(+query0.get('grid')) ? +query0.get('grid') : null;
  let savedPower = null; try { savedPower = localStorage.getItem('watershed-power'); } catch { /* storage blocked */ }
  try { const t = localStorage.getItem('watershed-trees'); state.treesChoice = t === 'on' ? true : t === 'off' ? false : null; } catch { /* storage blocked */ }
  state.power = POWER_MODES[query0.get('power')] ? query0.get('power') : POWER_MODES[savedPower] ? savedPower : state.device.defaultPower;
  state.gridOverride = gridOverride;
  state.gridCap = gridCap(state.device, state.power, gridOverride);
  // A map look for the visual study (decision 125): ?look=venice|cyanotype|prussian. Off by default.
  // The look (decision 125, stage C2): the cyanotype unless ?look= says otherwise (?look=colour: the
  // editor's own colours; venice and prussian, the study's others).
  const lookAsked = query0.get('look');
  state.mapLook = lookAsked === 'colour' ? '' : MAP_LOOKS.includes(lookAsked) && lookAsked ? lookAsked : DEFAULT_LOOK;

  const view = new TerrainView(renderer, canvas);
  const sectionView = new SectionView(document.getElementById('section'));
  let terrain = null, water = null, erosion = null, longTerm = null, section = null, ecology = null, subsurface = null, beaver = null, reading = null, channel = null, sidebar = null;
  const erosionSettings = { on: true, morph: C.MORPH_FACTOR_DEFAULT, annualRainMm: C.ANNUAL_RAINFALL_DEFAULT_MM, law: 'shear' };
  function applyErosionLaw() {
    if (erosionSettings.law === 'classic') { erosion.setCapacityLaw({ law: 0 }); erosion.setCapacityCoeff(C.CAPACITY_COEFF_S_PER_M); }
    else erosion.setCapacityLaw({ law: 1, tauC: C.CRITICAL_SHEAR_PA, kT: C.SHEAR_TRANSPORT_COEFF });
  }
  const lineSettings = { height: C.LINE_DEFAULT_HEIGHT_M, depth: C.LINE_DEFAULT_DEPTH_M, width: C.LINE_DEFAULT_WIDTH_M };

  // Water settings survive a new landscape.
  const waterSettings = {
    rainOn: false, rainMmPerH: C.RAIN_DEFAULT_MM_PER_H, rainWhere: 'everywhere',
    infiltration: C.INFILTRATION_DEFAULT_MM_PER_H, evaporation: C.EVAPORATION_DEFAULT_MM_PER_DAY, springQ: C.SPRING_DEFAULT_M3_PER_S,
  };
  function applyWaterSettings() {
    water.setRain({ on: waterSettings.rainOn, mmPerH: waterSettings.rainMmPerH });
    water.setRainWhere(waterSettings.rainWhere);
    water.setInfiltration(waterSettings.infiltration);
    water.setEvaporation(waterSettings.evaporation);
    water.setSpringDischarge(waterSettings.springQ);
    view.setRainMapVisible(waterSettings.rainWhere === 'painted');
  }

  // A scene made by tools/rivanna_import.py: scenes/<name>/scene.json and its float32 heights.
  async function loadScene(url) {
    const base = new URL(url, location.href);
    const res = await fetch(base);
    if (!res.ok) throw new Error(`scene ${url}: ${res.status}${res.status === 404 ? ' (the big scenes are not in the repository; build them with tools/rivanna_scenes.py or tools/rivanna_overview.py)' : ''}`);
    const meta = await res.json();
    if (meta.format !== 'watershed-scene/1') throw new Error(`scene ${url}: unknown format "${meta.format}"`);
    const hr = await fetch(new URL(meta.heights, base));
    if (!hr.ok) throw new Error(`scene ${url}: heights ${hr.status}${hr.status === 404 ? ' (not in the repository; build it with tools/rivanna_scenes.py or tools/rivanna_overview.py)' : ''}`);
    // The compact form (interface/compact.js): lossless, deflated; else plain float32.
    const heights = meta.heightsEncoding
      ? (meta.heightsEncoding === HEIGHTS_ENCODING ? planesToHeights(await inflateRaw(new Uint8Array(await hr.arrayBuffer())), meta.size) : null)
      : new Float32Array(await hr.arrayBuffer());
    if (!heights) throw new Error(`scene ${url}: unknown heights encoding "${meta.heightsEncoding}"`);
    if (heights.length !== meta.size * meta.size) throw new Error(`scene ${url}: ${heights.length} heights for a ${meta.size} grid`);
    // Land cover (NLCD), if the scene has it (stage 2 part 4).
    let landcover = null;
    if (meta.landcover) {
      const lr = await fetch(new URL(meta.landcover.file, base));
      if (!lr.ok) throw new Error(`scene ${url}: land cover ${lr.status}${lr.status === 404 ? ' (not in the repository; build it with tools/rivanna_nlcd.py)' : ''}`);
      landcover = new Uint8Array(await lr.arrayBuffer());
      if (meta.landcover.encoding === BYTES_ENCODING) landcover = await inflateRaw(landcover);
      else if (meta.landcover.encoding) throw new Error(`scene ${url}: unknown land cover encoding "${meta.landcover.encoding}"`);
      if (landcover.length !== meta.size * meta.size) throw new Error(`scene ${url}: ${landcover.length} land cover cells for a ${meta.size} grid`);
    }
    // Stream names (stage 4 part 3, tools/nhd_names.mjs), if the scene has them.
    let names = null;
    if (meta.names) {
      const nr = await fetch(new URL(meta.names.file, base));
      if (!nr.ok) throw new Error(`scene ${url}: names ${nr.status}`);
      let b = new Uint8Array(await nr.arrayBuffer());
      if (meta.names.encoding === BYTES_ENCODING) b = await inflateRaw(b);
      else if (meta.names.encoding) throw new Error(`scene ${url}: unknown names encoding "${meta.names.encoding}"`);
      const grid = new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2).slice();
      if (grid.length !== meta.size * meta.size) throw new Error(`scene ${url}: ${grid.length} name cells for a ${meta.size} grid`);
      names = { grid, table: meta.names.table };
    }
    return { meta, heights, landcover, names };
  }

  // Age generated hills with the long-term mode, erosion sped up, then bake the result into the heights.
  async function ageTerrain(years, speedup = C.GEN_AGE_SPEEDUP) {
    if (!(years > 0)) return;
    longTerm.reset(); longTerm.setStepYears(C.GEN_AGE_STEP_YEARS); longTerm.setProduction(false);   // soil production at nature's rate does not belong with erosion sped up (decision 117); the hills age as before
    longTerm.setErodibility({ kBr: C.LT_K_BR * speedup, kSed: C.LT_K_SED * speedup });
    const steps = Math.ceil(years / C.GEN_AGE_STEP_YEARS);
    for (let s = 0; s < steps; s += 10) { longTerm.step(Math.min(10, steps - s)); await renderer.backend.device.queue.onSubmittedWorkDone(); }
    const g = await terrain.readGround();
    conditionDem(g, terrain.size, terrain.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
    terrain.setHeights(g);
    longTerm.reset(); longTerm.setErodibility({ kBr: C.LT_K_BR, kSed: C.LT_K_SED }); longTerm.setStepYears(C.LT_DT_YEARS); longTerm.setProduction(true);
  }

  // kind: generated | flat | scene (a URL) | heights (from a saved file: { heights, size, cellSize }).
  // plants: 'nlcd' (real scenes with land cover: today's cover; the default there), 'suitability'
  // (each cell's best-suited community, settled; the default elsewhere) or 'bare' (bare ground).
  // Put a map look on (decision 125; '' for the editor's own): its greys need the ground's range
  // (read back once each time).
  // The look's toggle: cyanotype or colour (Venice and Prussian, by ?look= only, mark neither).
  function showLook() {
    const v = state.mapLook === '' ? 'colour' : state.mapLook;
    if (!sidebar) return;
    if (v === 'cyanotype' || v === 'colour') sidebar.show('look', v);
    else for (const b of document.querySelectorAll('.ctrl-toggles[data-group="look"] button')) b.classList.remove('tg-on');
  }
  async function setMapLook(name) {
    state.mapLook = name ?? '';
    showLook();
    let lowHigh = null, ink = null;
    if (state.mapLook && terrain) {
      const g = await terrain.readGround();
      let lo = Infinity, hi = -Infinity; for (const v of g) { if (v < lo) lo = v; if (v > hi) hi = v; }
      lowHigh = [lo, hi];
      // A scene's NHD flowlines, inked (generated landscapes have none: open item).
      const sc = state.scene, file = sc?.meta.nhdFlowlines?.file;
      if (file) {
        const fl = await (await fetch(new URL(file, new URL(sc.url, location.href)))).json();
        ink = inkLines(fl, sc.meta.downsampled?.from ?? sc.meta.size, terrain.size, terrain.cellSize, g);
      }
      // The scene's GNIS landforms, in metres on the model's grid: summits and gaps on a dot, valleys
      // (hollows, coves) as regions, between their mouth and head.
      const lf = sc?.meta.gnisLandforms?.file;
      state.landforms = []; state.lookGround = g;
      if (lf) {
        const N = terrain.size, dx = terrain.cellSize, f = terrain.extent / (sc.meta.size * sc.meta.cellSize_m), [west, north] = sc.meta.northWest_m;
        const on = ([x, y]) => { const gx = (x - west) * f, gz = (north - y) * f; if (!(gx >= 0 && gz >= 0 && gx < terrain.extent && gz < terrain.extent)) return null; return [gx, g[Math.floor(gz / dx) * N + Math.floor(gx / dx)], gz]; };
        for (const e of (await (await fetch(new URL(lf, new URL(sc.url, location.href)))).json()).landforms) {
          const pts = e.points_m.map(on).filter(Boolean);
          if (!pts.length) continue;
          // On a large square (the basin's overview) the ridges and ranges alone: its hundreds of summits bury it.
          if ((e.class === 'Summit' || e.class === 'Gap') && terrain.extent <= LARGE_SQUARE_M) state.landforms.push({ text: e.name, tier: 'minor', at: pts[0] });
          else if (e.class === 'Ridge' || e.class === 'Range' || (e.class === 'Valley' && terrain.extent <= LARGE_SQUARE_M)) state.landforms.push({ text: e.name, tier: 'region', marker: false, at: pts.length > 1 ? pts[0].map((v, q) => (v + pts[1][q]) / 2) : pts[0] });
        }
      }
    }
    view.setMapLook(state.mapLook, lowHigh);
    view.setInkedStreams(ink);
    state.inkedStreams = ink;   // for the names set along them (view/annotations.js streamPaths)
    state.streamNames = ink ? streamPaths(ink) : [];
    state.lookEpoch = (state.lookEpoch ?? 0) + 1;   // another look or landscape: the labels start again (view/labelMemory.js)
    // A scene drawn round a basin (its outline in scene.json: the overview) names the basin's own
    // streams alone (not the James beyond the Rivanna's mouth, nor its neighbours' rivers), and puts
    // the outlet where the basin's largest line leaves it.
    const sc = state.scene, ol = sc?.meta.outline;
    let inBasin = () => true;
    if (ol && terrain) {
      const f = terrain.extent / (sc.meta.size * sc.meta.cellSize_m), [west, north] = sc.meta.northWest_m;
      inBasin = (p) => {
        const x = west + p[0] / f, y = north - p[2] / f;
        let inside = false;
        for (let a = 0, b = ol.length - 1; a < ol.length; b = a++) if ((ol[a][1] > y) !== (ol[b][1] > y) && x < (ol[b][0] - ol[a][0]) * (y - ol[a][1]) / (ol[b][1] - ol[a][1]) + ol[a][0]) inside = !inside;
        return inside;
      };
      const mid = (e) => e.path[Math.floor(e.path.length / 2)];
      state.streamNames = state.streamNames.filter((e) => inBasin(mid(e))).sort((p, q) => q.area - p.area);   // the basin's own names (its ink, all round, stays)
    }
    // On a large square, only the streams draining LARGE_SQUARE_NAME_SHARE of the first named.
    if (terrain && terrain.extent > LARGE_SQUARE_M && state.streamNames.length) {
      const top = state.streamNames[0].area;
      state.streamNames = state.streamNames.filter((e) => e.area >= LARGE_SQUARE_NAME_SHARE * top);
    }
    // The outlet: where the line draining the most (in the basin, where there is one) leaves the map.
    const main = ink?.filter((l) => inBasin(l.pts[Math.floor(l.pts.length / 2)])).reduce((a, l) => (!a || l.area > a.area ? l : a), null);
    // Where the basin's river joins a larger named one inside the square, the outlet is that meeting.
    let meets = null;
    if (main?.name) {
      const byId = new Map(ink.map((l) => [l.id, l])), seen = new Set();
      for (let c = byId.get(main.next); c && !seen.has(c); c = byId.get(c.next)) { seen.add(c); if (c.name && c.name !== main.name) { if (c.area > main.area) meets = c.name; break; } }
    }
    state.outlet = main ? { at: main.pts[main.pts.length - 1], name: main.name ?? state.streamNames[0]?.text ?? null, meets } : null;
    state.flowCallout = null;
    drawFurniture();
  }
  // The live callout of a stream's flow (the looks): the stream card's reading on the named stream
  // (the main stem unless named), taken first to the nearest point of its inked line, then to the
  // model's channel of that name (decision 111) at its cell nearest there within
  // FLOW_SNAP_CELLS, so it lands on the main stem and not a side channel; with no name, or none
  // there, the cell draining the most within FLOW_SNAP_CELLS. null takes it away.
  async function setFlowCallout(xz, name = state.streamNames?.[0]?.text ?? null) {
    if (!xz) { state.flowCallout = null; return null; }
    const N = terrain.size, dx = terrain.cellSize;
    // First onto the named stream's inked line (its nearest point), then onto the model's channel.
    const line = state.streamNames?.find((e) => e.text === name);
    if (line) { let bd = Infinity, bp = xz; for (const p of line.path) { const d = (p[0] - xz[0]) ** 2 + (p[2] - xz[1]) ** 2; if (d < bd) { bd = d; bp = [p[0], p[2]]; } } xz = bp; }
    const i0 = Math.floor(xz[0] / dx), j0 = Math.floor(xz[1] / dx), R = FLOW_SNAP_CELLS;
    const id = name && state.names?.grid.length === N * N ? state.names.table.indexOf(name) + 1 : 0;
    let best = -1, bq = -Infinity;
    if (id > 0) {
      for (let j = j0 - R; j <= j0 + R; j++) for (let i = i0 - R; i <= i0 + R; i++) {
        if (i < 0 || j < 0 || i >= N || j >= N || state.names.grid[j * N + i] !== id) continue;
        const d = -((i - i0) ** 2 + (j - j0) ** 2);
        if (d > bq) { bq = d; best = j * N + i; }
      }
    }
    if (best < 0) {
      const qa = await guarded('flow', longTerm.readDischarge());
      for (let j = j0 - R; j <= j0 + R; j++) for (let i = i0 - R; i <= i0 + R; i++) {
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        if (qa[j * N + i] > bq) { bq = qa[j * N + i]; best = j * N + i; }
      }
    }
    if (best < 0) return null;
    const x = (best % N + 0.5) * dx, z = (Math.floor(best / N) + 0.5) * dx, c = await cardAt(x, z);
    if (!c || c.flooded || c.flowUnknown) { state.flowCallout = null; return c; }
    const fix = (v) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v >= 0.01 ? v.toFixed(2) : v.toFixed(3));
    const ratio = c.discharge / c.normal, n = Math.round(ratio);
    const against = c.discharge >= c.q2 ? AGAINST.flood(n) : ratio < CARD_NORMAL_BANDS[0] ? AGAINST.low(ratio) : ratio < CARD_NORMAL_BANDS[1] ? AGAINST.normal : AGAINST.times(n);
    const ground = await terrain.readGround();
    state.flowCallout = { at: [x, ground[best], z], text: c.discharge < CARD_DRY_M3_PER_S ? LOOK_FLOW_DRY : c.fromBeyond || c.aside ? LOOK_FLOW_ALONE(fix(c.discharge)) : LOOK_FLOW(fix(c.discharge), against), discharge: c.discharge, ratio };
    return c;
  }
  // Where a ground point falls on a w x h px drawing with the camera as it is now ([x, y], or null
  // behind it). It holds that view: the camera may move on (render_movie's coming views).
  function lookProjector(w, h) {
    const cam = view.camera, ex = view.exaggeration.value;
    view._fitCameras(w / h);
    cam.updateMatrixWorld();
    const m = new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
    view._fitCameras(view._w / view._h);
    return ([x, y, z]) => {
      const Y = y * ex, W = m[3] * x + m[7] * Y + m[11] * z + m[15];
      if (W <= 0) return null;
      return [((m[0] * x + m[4] * Y + m[8] * z + m[12]) / W + 1) / 2 * w, (1 - (m[1] * x + m[5] * Y + m[9] * z + m[13]) / W) / 2 * h];
    };
  }
  // The depth, speed and stream order overlays' legend in a look (view's lookLegend), as entries.
  function lookLegendEntries() {
    const L = view.lookLegend();
    if (!L) return null;
    const css = (c) => `rgb(${c.map((v) => Math.round(255 * v)).join(',')})`;
    return [{ title: true, name: L.title }, ...L.entries.map((e) => ({ line: true, colour: css(e.rgb), name: e.name }))];
  }
  // Everything the look draws over the view (view/annotations.js), at w x h px: the live callouts
  // (the main stem's flow, the leaf), the stream names along their lines, the landforms, the outlet,
  // the time-to-the-edge lines' labels on that overlay, the date, scale, north and credit.
  // clock: true (the date), false, or the words to draw in its place (render_movie's counters);
  // hide: kinds left out (streams, landforms, outlet, leaf, legend, credit, callouts, frame);
  // caption: { text, alpha } drawn top left; typeScale, captionScale: a film's larger type (render_movie's shots).
  // memory (view/labelMemory.js) and time (s): the labels keep their places as the camera moves;
  // ahead() and soon: a film's coming views. dpr: the pixel ratio the type is sized for (a film's
  // proofs at a smaller size), else the drawing's own. leafText: where the leaf's words are held, when
  // not at its marker (view.leafEased).
  function drawLookAnnotations(g, w, h, { clock = true, page = false, hide = [], caption = null, typeScale = 1, captionScale = null, memory = null, time = 0, ahead = null, soon = null, dpr = null, leafText = null } = {}) {
    if (!state.mapLook) return null;
    const hidden = new Set(hide);
    const cam = view.camera, plan = view.mode === 'plan', ex = view.exaggeration.value, project = lookProjector(w, h);
    view._fitCameras(w / h);
    const callouts = [];
    if (state.flowCallout && !hidden.has('callouts')) callouts.push({ key: `flow ${state.flowCallout.at[0]},${state.flowCallout.at[2]}`, text: state.flowCallout.text, at: state.flowCallout.at });
    const head = hidden.has('leaf') ? null : view.leafHead();
    if (head && Number.isFinite(head.seconds)) {
      const km = head.metres >= 1000 ? `${(head.metres / 1000).toFixed(1)} km` : `${Math.round(head.metres)} m`;
      callouts.push({ key: `leaf ${state.leaf?.trips}`, text: LOOK_LEAF(tripTime(head.seconds), km), at: head.at, longest: LOOK_LEAF(tripTime(LEAF_LONGEST_S), '88.8 km'), textAt: leafText ?? undefined, ahead: 'leafAt', textAhead: 'leafText' });
    }
    const labels = [];
    if (state.outlet && !hidden.has('outlet')) labels.push({ text: LOOK_OUTLET, note: state.outlet.meets ? LOOK_OUTLET_MEETS(riverShort(state.outlet.name), riverShort(state.outlet.meets)) : state.outlet.name ? LOOK_OUTLET_NOTE(state.outlet.name) : undefined, tier: 'minor', at: state.outlet.at });
    if (!hidden.has('landforms')) labels.push(...(state.landforms ?? []));
    let contours = [];
    const R = state.reading;
    if (view.overlayName === 'edgetime' && R.time && R.timeN === terrain.size) {
      // The lines traced once per working-out (view/annotations.js contourPolylines); drawn here on the
      // map (in 3D the ground draws them, view/terrainView.js), each mark labelled once, on one of
      // its longer lines where the label fits in the frame.
      const N = terrain.size, dx = terrain.cellSize;
      R.contourLines ??= LOOK_TIME_MARKS_S.map((m) => contourPolylines(R.time, N, dx, state.lookGround, m, { bandCells: Math.max(1, Math.round(TIME_BAND_SMOOTH_M / dx)), minLengthM: TIME_LINE_MIN_M }));
      const colour = ANNOTATION_STYLES[state.mapLook === 'prussian' ? 'cyanotype' : state.mapLook].contourLine;
      R.contourLines.forEach((lines, m) => {
        // Places to try along the five longest lines: each one's middle first, then out from it.
        const along = [];
        for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) for (const l of lines.slice(0, 5)) along.push(l[Math.floor(f * (l.length - 1))]);
        contours.push({ lines: plan ? lines : [], colour, width: TIME_LINE_WIDTH, label: LOOK_TIME_WORDS[m], labelAlong: along, on: lines });
      });
    }
    // The dams on the ponds overlay (V2b): a short white stroke across the stream at each standing dam.
    const strokes = [];
    if (view.overlayName === 'ponds' && beaver) {
      const dx = terrain.cellSize;
      for (const d of beaver.dams) {
        if (!d.standing) continue;
        const cx = (d.x + 0.5) * dx, cz = (d.y + 0.5) * dx, ax = -d.fz * d.half, az = d.fx * d.half;
        strokes.push({ a: [cx - ax, d.crest, cz - az], b: [cx + ax, d.crest, cz + az] });
      }
    }
    // North on the screen: the map's north is up; in 3D, the screen direction of a step north from the target.
    let north = 0;
    if (!plan) { const t = view.orbitControls.target, a = project([t.x, t.y / ex, t.z]), b = project([t.x, t.y / ex, t.z - 100]); if (a && b) north = Math.atan2(b[0] - a[0], a[1] - b[1]); }
    const mpp = plan ? view.mapMetresPerPixel(w) : (() => { const t = view.orbitControls.target; return 2 * t.distanceTo(cam.position) * Math.tan(cam.fov * Math.PI / 360) / h; })();
    // Ground near the middle of the view, to tell a cut from a moving camera.
    const t = plan ? view.planControls.target : view.orbitControls.target, far = plan ? mpp * w / 4 : t.distanceTo(cam.position) / 4;
    const probes = memory ? [[0, 0], [far, 0], [0, far]].map(([dx, dz]) => [t.x + dx, plan ? 0 : t.y / ex, t.z + dz]) : null;
    const drawn = drawAnnotations(g, w, h, {
      memory, time, ahead, soon, probes, scene: `${state.lookEpoch} ${view.mode}`,
      style: state.mapLook === 'prussian' ? 'cyanotype' : state.mapLook, project, callouts, streams: hidden.has('streams') ? [] : state.streamNames ?? [], labels, contours, strokes,
      legend: hidden.has('legend') ? null : contours.length ? [{ line: true, colour: ANNOTATION_STYLES[state.mapLook === 'prussian' ? 'cyanotype' : state.mapLook].contourLine, name: LOOK_TIME_LEGEND }] : lookLegendEntries(),
      metresPerPixel: mpp, north, credit: !hidden.has('credit') && (state.inkedStreams?.length || state.landforms?.length) ? LOOK_CREDIT : null, frame: !page && !hidden.has('frame') && state.mapLook !== 'venice',
      clock: typeof clock === 'string' ? clock : clock ? clockDate(state.clockStart, water.time).text : null, caption, typeScale, captionScale: captionScale ?? undefined,
      dpr: dpr ?? (page ? Math.min(window.devicePixelRatio || 1, 2) : undefined),   // the page's canvas is drawn at its pixel ratio
    });
    view._fitCameras(view._w / view._h);
    return drawn;
  }

  // relax: 'now' (the checks; the relaxed start before it returns) or 'frames' (the user's openings:
  // the landscape shows at once and the water under the ground relaxes over the first frames).
  async function newLandscape({ kind = 'generated', seed = C.DEFAULT_SEED, size = C.DEFAULT_GRID_SIZE, scene = null, ageYears = C.GEN_AGE_YEARS, data = null, plants = null, spun = true, relax = 'now', beds = C.CHANNEL_NHD_BEDS } = {}) {
    if (relax !== 'now' && relax !== 'frames') throw new Error(`newLandscape: relax must be 'now' or 'frames', not "${relax}"`);
    let loaded = null, cellSize = C.CELL_SIZE_M;
    const askedSize = size;
    // Made-up ground: 512 and 1024 cells span 10 km, 2048 spans 20 km; on a smaller grid cap the
    // same span is drawn with coarser cells (decision 63).
    if (kind === 'generated' || kind === 'flat') {
      const extent = Math.max(size, C.DEFAULT_GRID_SIZE) * C.CELL_SIZE_M;
      size = Math.min(size, state.gridCap); cellSize = extent / size;
    }
    // Grown hills: landscapes grown by erosion offline (dev/analysis/grow-landscapes.mjs), shipped for
    // the seeds in GROWN_SEEDS (decision 60); loaded like a real scene.
    if (kind === 'grown') { if (!GROWN_SEEDS.includes(seed)) throw new Error(`no grown landscape for seed ${seed}`); scene = `scenes/grown-${seed}/scene.json`; }
    if (kind === 'scene' || kind === 'grown') { loaded = shrinkScene(await loadScene(scene), state.gridCap); size = loaded.meta.size; cellSize = loaded.meta.cellSize_m; }
    // The rivers' beds along NHD's lines, if the scene ships them (decision 137), or a saved scene's own.
    let bedOver = kind === 'heights' ? data.beds ?? null : null, bedsId = null, lineNames = null;
    if (kind === 'scene' && beds) {
      const b = await loadBeds(scene, loaded.meta, size);
      if (b) { bedOver = bedsUnder(loaded.heights, b); bedsId = b.id; const grid = new Uint16Array(size * size); b.cell.forEach((k, q) => { grid[k] = b.name[q]; }); lineNames = { grid, table: b.table }; }
    }
    state.scene = kind === 'scene' && loaded ? { url: scene, meta: loaded.meta } : null;   // for the map looks' inked streams (decision 125)
    if (kind === 'heights') { size = data.size; cellSize = data.cellSize; }
    if (!terrain || terrain.size !== size || terrain.cellSize !== cellSize || !!subsurface?.below !== state.groundwater || (state.groundwater && (subsurface.below.m0 !== state.groundwaterOpts.m || subsurface.cGw !== state.groundwaterOpts.cPerH / 3600 || subsurface.pattern !== state.groundwaterOpts.pattern || subsurface.dcM !== state.groundwaterOpts.dcM))) {
      const brush = terrain?.brush;
      section?.dispose();
      reading?.dispose();
      channel?.dispose();
      beaver?.dispose();
      ecology?.dispose();
      subsurface?.dispose();
      longTerm?.dispose();
      erosion?.dispose();
      water?.dispose();
      terrain?.dispose();
      terrain = new Terrain(renderer, size, cellSize);
      if (brush) terrain.setBrush(brush);
      water = new Water(renderer, terrain);
      if (state.groundwater) {   // the groundwater zone under the layer (decision 123), built first: the layer reads its deficit
        const gw = state.groundwaterOpts;
        const zone = new Subsurface(renderer, terrain, water, { T0: groundwaterT0(cellSize), form: 'exponential', m: gw.m });
        zone.m0 = gw.m;
        subsurface = new Subsurface(renderer, terrain, water, { below: zone, cPerH: gw.cPerH, pattern: gw.pattern, dcM: gw.dcM });
        zone.attachAbove(subsurface);
      } else subsurface = new Subsurface(renderer, terrain, water);
      erosion = new Erosion(renderer, terrain, water);
      longTerm = new LongTerm(renderer, terrain, erosion, water);
      channel = new Channel(renderer, terrain, water, longTerm, subsurface);
      subsurface.channel = channel;
      section = new Section(renderer, terrain, water);
      ecology = new Ecology(renderer, terrain, water, longTerm, subsurface);
      section.attachEcology(ecology);
      beaver = new Beaver(renderer, terrain, water, longTerm, ecology, erosion);
      beaver.setFloodsBreach(state.damStorms);
      channel.setStreams(erosion.stream);
      channel.setDams(beaver.damCell); beaver.channel = channel;   // no channel cut through a dam (decision 113)
      reading = new Reading(renderer, terrain, water, ecology);
      channel.overlayTarget = ecology.overlayData;
      view.beaver = beaver; view.reading = reading; view.channel = channel;
      view.attach(terrain, water, ecology);
      view.setBrushRadius(terrain.brush.radius);
    }
    setWalls({});   // a new landscape starts with every edge open
    let range = null;
    terrain.setSoilStart(loaded?.meta?.soilStart ?? null);   // a scene may say how its soil starts (decision 66)
    if (kind === 'flat') { terrain.makeFlat(); range = [C.FLAT_SLAB_HEIGHT_M, C.FLAT_SLAB_HEIGHT_M]; }
    else if (kind === 'generated') { await terrain.generate(seed); await ageTerrain(ageYears); }
    else if (kind === 'scene' || kind === 'grown') { terrain.setHeights(loaded.heights); range = loaded.meta.heightRange_m; if (loaded.meta.walls) setWalls(loaded.meta.walls); }
    else if (kind === 'heights') terrain.setHeights(data.heights);
    else throw new Error(`unknown landscape "${kind}"`);
    if (!range) { const h = await terrain.readHeights(); let lo = Infinity, hi = -Infinity; for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v; } range = [lo, hi]; }
    view.setHeightRange(range[0], range[1]);
    state.heightRange = range;
    if (state.contours) { state.contours = contourInterval(); view.setContours(state.contours); }
    terrain.setLine(lineSettings);
    terrain.clearUndo();
    water.reset();
    subsurface.reset();
    erosion.reset();
    longTerm.reset();
    state.groundMode = 'storm';
    sidebar?.show('groundMode', 'storm');
    erosion.setEnabled(erosionSettings.on);
    erosion.setMorphFactor(erosionSettings.morph);
    erosion.setAnnualRainfall(erosionSettings.annualRainMm);
    applyErosionLaw();
    water.clearSprings();
    state.springMarkers = [];
    view.setSprings([]);
    applyWaterSettings();
    state.sectionData = null;
    beaver.resetDams(); view.setLodges([]);
    // Plants: wetness from the flow routing, then cover from suitability.
    ecology.reset();
    await ecology.refreshWetness();
    subsurface.startSteady(ecology.env, undefined, { deferred: relax === 'frames' });   // water under the ground at its steady state (decision 81), relaxed now or over the first frames (decision 127)
    state.relax = subsurface.relaxing ? { n: RELAX_FIRST_SUBSTEPS, t0: performance.now() } : null; state.fillAfterRelax = false;
    // Relaxed at once, the start is only queued on the GPU (with the zone, about 40,000 sub-steps):
    // done before this returns, so what follows (a check's timing, the first frames) does not wait behind it.
    if (relax === 'now') await renderer.backend.device.queue.onSubmittedWorkDone();
    channel.frozen = false; channel.setBedOver(bedOver); channel.seed();   // the channel cells from the steady start's base flow (decision 112); a check's frozen field ends with its landscape
    state.underReadout = null;
    state.landcover = loaded?.landcover ?? null;
    state.names = loaded?.names ?? lineNames;   // the scene's own names, else its rivers' lines' (open item 60)
    hideCard();
    await startPlants(plants ?? (loaded?.landcover ? 'nlcd' : 'suitability'), { fresh: true });
    view.setPlants(true);
    // A shipped scene's spun-up start, if it has one for this grid (dev/analysis/spin-scenes.mjs):
    // the water on the land, under the ground and in the soil after SPIN days without rain from the
    // relaxed steady start, so its streams carry the model's own base flow from the first frame.
    state.spun = null;
    if (spun && loaded && !plants) {
      const s = await loadSpun(scene, loaded.meta, size, bedsId);
      if (s) { water.setDepth(s.depth); if (s.zoneDeficit) subsurface.below.setDeficit(s.zoneDeficit); subsurface.setDeficit(s.deficit); ecology.setBucket(s.bucket); await channel.restoreField(s.channel); ecology.keepOffChannels(); state.spun = s.info; }
    }
    const tbl = document.getElementById('tb-landscape');
    if (tbl) tbl.value = kind === 'scene' ? (Object.keys(SCENES).find((k) => scene && scene.replace(/^\//, '') === SCENES[k]) ?? tbl.value) : kind === 'flat' ? 'flat' : kind === 'generated' || kind === 'grown' ? 'generated' : tbl.value;
    state.landscape = { kind, seed, size, askedSize, cellSize, scene, meta: loaded?.meta ?? null, title: loaded?.meta?.title ?? data?.title ?? (kind === 'generated' ? `hills, seed ${seed}` : kind), downsampled: loaded?.meta?.downsampled ?? null };
    state.firstRainUsed = false; state.firstRainUntil = 0;   // each landscape gets its own first rain
    state.keepRunning = false;   // a new landscape may rest again once settled
    state.leaf = null; state.leafAnim = null; view.setLeafPaths(null);
    reading.clear(); state.reading.gen++; state.reading.at = -Infinity; state.reading.stats = null;
    state.stepsCap = null; state.ceiling = null; state.restoredTo = null;   // and the governor starts again from its full steps
    state.governFrom = performance.now() + GOVERNOR_WARMUP_MS;
    state.clockStart = clockStartFor(state.seasonDay); state.clock?.reset(); state.meter = null;   // the clock starts at the season's day, 06:00 (decision 7)
    state.reading.time = null; state.reading.contourLines = null;   // the time-to-the-edge lines of the last landscape
    // The look last, on the landscape's own ground (put on before its heights were set, its ink and
    // greys took the last landscape's: found when the cyanotype became the page's look, stage C2).
    if (state.mapLook) await setMapLook(state.mapLook);
    wakeSim();
  }

  // A shipped scene's spun-up state for an n grid (meta.spun[n]): one deflated file of the water's
  // depth (float32), the deficit under the ground and the soil buckets' water (uint16 over the
  // entry's deficitMax_m and bucketMax_m), with the groundwater zone its deficit (uint16 over
  // zoneDeficitMax_m), and the channel field as the spin left it, so the water opens in step with its
  // channels (open item 45): its smoothed flow (float32), width (uint16 over channelWidthMax_m) and
  // 2 x direction + on (uint8); n x n each. Null if the scene has none for this grid, or if the zone the page
  // would build is not the one the state was made with (a check's own zone settings), or if the rivers' beds are
  // not those it was made on (bedsId: their file's id in meta.nhdBeds, null without beds).
  // The key covers the constants, not a check's setGroundwater: the zone is compared on its own.
  const spunKey = () => spunKeyOf(C);   // the constants a state depends on (model/spunKey.js)
  const FT_M = 0.3048;   // m per foot (the bankfull curves are in feet, as model/channel.js)
  async function loadSpun(url, meta, n, bedsId = null) {
    const e = meta.spun?.[String(n)];
    if (!e) return null;
    if (e.key !== spunKey()) { console.warn(`watershed: ${url}'s spun-up state for ${n} was made under other water constants (key ${e.key}, now ${spunKey()}); starting from the relaxed steady start instead. Regenerate it with dev/analysis/spin-scenes.mjs.`); return null; }
    if (e.encoding !== BYTES_ENCODING) throw new Error(`scene ${url}: unknown spun-up encoding "${e.encoding}"`);
    const zone = e.zoneDeficitMax_m !== undefined, gw = state.groundwaterOpts;
    const zoneNow = state.groundwater && gw.m === C.GROUNDWATER_M_M && gw.cPerH === C.GROUNDWATER_C_PER_H && gw.pattern === C.GROUNDWATER_PATTERN && gw.dcM === C.GROUNDWATER_LEAK_DC_M;
    if (zone !== zoneNow) { console.warn(`watershed: ${url}'s spun-up state for ${n} was made ${zone ? 'with' : 'without'} the groundwater zone, and the page now builds ${!state.groundwater ? 'none' : zone ? 'one with other settings' : 'one'}; starting from the relaxed steady start instead.`); return null; }
    if ((e.beds ?? null) !== bedsId) { console.warn(`watershed: ${url}'s spun-up state for ${n} was made on other river beds (${e.beds ?? 'none'}, now ${bedsId ?? 'none'}); starting from the relaxed steady start instead. Regenerate it with dev/analysis/spin-scenes.mjs.`); return null; }
    const r = await fetch(new URL(e.file, new URL(url, location.href)));
    if (!r.ok) throw new Error(`scene ${url}: spun-up state ${r.status}`);
    const b = await inflateRaw(new Uint8Array(await r.arrayBuffer())), c = n * n, at = c * (zone ? 10 : 8);
    if (b.byteLength !== at + 7 * c) throw new Error(`scene ${url}: spun-up state has ${b.byteLength} bytes for a ${n} grid`);
    if (!(e.channelWidthMax_m > 0)) throw new Error(`scene ${url}: spun-up state for ${n} has no channelWidthMax_m`);
    const depth = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 4 * c));
    const u = new Uint16Array(b.buffer.slice(b.byteOffset + 4 * c, b.byteOffset + 8 * c));
    const deficit = new Float32Array(c), bucket = new Float32Array(c);
    for (let k = 0; k < c; k++) { deficit[k] = u[k] / 65535 * e.deficitMax_m; bucket[k] = u[c + k] / 65535 * e.bucketMax_m; }
    let zoneDeficit = null;
    if (zone) {
      const z = new Uint16Array(b.buffer.slice(b.byteOffset + 8 * c, b.byteOffset + 10 * c));
      zoneDeficit = new Float32Array(c); for (let k = 0; k < c; k++) zoneDeficit[k] = z[k] / 65535 * e.zoneDeficitMax_m;
    }
    // The channel field (format 2): float32 smoothed flow (m^3/s), uint16 width (x channelWidthMax_m / 65535), uint8 2 x direction + on.
    const flow = new Float32Array(b.buffer.slice(b.byteOffset + at, b.byteOffset + at + 4 * c));
    const wq = new Uint16Array(b.buffer.slice(b.byteOffset + at + 4 * c, b.byteOffset + at + 6 * c)), code = b.subarray(at + 6 * c, at + 7 * c);
    const width = new Float32Array(c), on = new Uint8Array(c), dir = new Uint8Array(c);
    for (let k = 0; k < c; k++) { width[k] = wq[k] / 65535 * e.channelWidthMax_m; on[k] = code[k] & 1; dir[k] = code[k] >> 1; if (dir[k] > 7) throw new Error(`scene ${url}: spun-up state's channel direction ${dir[k]} at a cell`); }
    return { depth, deficit, bucket, zoneDeficit, channel: { flow, on, dir, width }, info: { size: n, days: e.days, file: e.file } };
  }
  // A scene's beds for an n grid (meta.nhdBeds[n], tools/nhd_beds.py; decision 137): each cell on an
  // NHD line, its bed's low line on the 10 m ground (m, falling downstream), its
  // drainage area and its way down along the line (the pipe's index; 255 none), and the line's Strahler
  // order (0 on a side channel) and name (0 none, k the k-th of meta.nhdBeds.names).
  async function loadBeds(url, meta, n) {
    const e = meta.nhdBeds?.[String(n)];
    if (!e) return null;
    if (meta.nhdBeds.encoding !== BYTES_ENCODING) throw new Error(`scene ${url}: unknown beds encoding "${meta.nhdBeds.encoding}"`);
    const r = await fetch(new URL(e.file, new URL(url, location.href)));
    if (!r.ok) throw new Error(`scene ${url}: beds ${r.status}`);
    const b = await inflateRaw(new Uint8Array(await r.arrayBuffer())), m = new DataView(b.buffer, b.byteOffset).getUint32(0, true);
    if (m !== e.cells || b.byteLength !== 4 + 16 * m) throw new Error(`scene ${url}: beds for ${n} hold ${b.byteLength} bytes for ${e.cells} cells`);
    const cell = new Uint32Array(b.buffer.slice(b.byteOffset + 4, b.byteOffset + 4 + 4 * m)), line = new Float32Array(b.buffer.slice(b.byteOffset + 4 + 4 * m, b.byteOffset + 4 + 8 * m)), km2 = new Float32Array(b.buffer.slice(b.byteOffset + 4 + 8 * m, b.byteOffset + 4 + 12 * m)), way = b.subarray(4 + 12 * m, 4 + 13 * m), order = b.slice(4 + 13 * m, 4 + 14 * m), name = new Uint16Array(b.buffer.slice(b.byteOffset + 4 + 14 * m, b.byteOffset + 4 + 16 * m)), table = meta.nhdBeds.names;
    if (!Array.isArray(table)) throw new Error(`scene ${url}: the beds have no table of names`);
    for (const v of name) if (v > table.length) throw new Error(`scene ${url}: beds for ${n} give a name ${v} of ${table.length}`);
    for (const k of cell) if (k >= n * n) throw new Error(`scene ${url}: beds for ${n} name cell ${k}`);
    for (const v of way) if (v > 7 && v !== 255) throw new Error(`scene ${url}: beds for ${n} give a way down ${v}`);
    if (!e.id) throw new Error(`scene ${url}: beds for ${n} have no id`);
    return { cell, line, km2, way, order, name, table, id: e.id };
  }
  // The beds under the ground (decision 137). The 10 m ground's low line along a stream lies the DEM's
  // cut, CHANNEL_DEM_CUT_M, under the channel's banks (decision 113), so the bed lies the bankfull
  // depth less the cut under that line. Where the cell's ground is lower than the line (NHD's line a
  // little off the low ground), it lies that far under the ground, so every channel keeps its depth;
  // then the lowest bed so far is carried down the line, so the bed never rises downstream. The ground
  // stays as it is. Returns the bed's depth below the ground, the way down along the line and its
  // drainage area (-1 off the lines).
  function bedsUnder(h, b) {
    const n = Math.sqrt(h.length), bed = new Float64Array(h.length).fill(NaN), into = new Uint8Array(h.length);
    const over = { depth: new Float32Array(h.length).fill(-1), way: new Int8Array(h.length).fill(-1), area: new Float32Array(h.length).fill(-1), order: new Uint8Array(h.length) };
    for (let q = 0; q < b.cell.length; q++) {
      const k = b.cell[q], da = Math.max(b.km2[q], 1e-6) * 1e6 / C.M2_PER_MI2, dbf = C.CHANNEL_BF_DEPTH[0] * FT_M * da ** C.CHANNEL_BF_DEPTH[1];
      bed[k] = Math.min(h[k], b.line[q]) - Math.max(dbf - C.CHANNEL_DEM_CUT_M, 0);
      over.way[k] = b.way[q] === 255 ? -1 : b.way[q];
      over.area[k] = Math.max(b.km2[q], 1e-6) * 1e6;
      over.order[k] = b.order[q];
    }
    const next = (k) => { if (over.way[k] < 0) return -1; const p = PIPES[over.way[k]], i = k % n + p.ox, j = Math.floor(k / n) + p.oy, m = j * n + i; return i < 0 || j < 0 || i >= n || j >= n || Number.isNaN(bed[m]) ? -1 : m; };
    for (const k of b.cell) { const m = next(k); if (m >= 0) into[m]++; }
    const ready = []; let done = 0;
    for (const k of b.cell) if (!into[k]) ready.push(k);
    while (ready.length) {
      const k = ready.pop(), m = next(k); done++;
      over.depth[k] = h[k] - bed[k];
      if (m >= 0) { bed[m] = Math.min(bed[m], bed[k]); if (!--into[m]) ready.push(m); }
    }
    if (done !== b.cell.length) throw new Error(`the beds' ways down run in a circle through ${b.cell.length - done} cells`);
    return over;
  }
  // A scene on a coarser grid than it was made at: heights averaged over blocks of cells, land
  // cover by the commonest class, then conditioned again (averaging can leave small pits).
  function shrinkScene(loaded, cap) {
    let f = 1;
    while (loaded.meta.size / f > cap) f *= 2;
    if (f === 1) return loaded;
    const n = loaded.meta.size, m = n / f;
    const heights = downsampleHeights(loaded.heights, n, f);
    const w = loaded.meta.walls ?? {}, open = { north: !w.north, south: !w.south, west: !w.west, east: !w.east };
    const r = conditionDem(heights, m, open, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
    const meta = { ...loaded.meta, size: m, cellSize_m: loaded.meta.cellSize_m * f, downsampled: { from: n, factor: f, conditionedCells: r.changed, conditionedShare: r.share } };
    delete meta.heightRange_m;
    return { meta, heights, landcover: loaded.landcover ? downsampleClasses(loaded.landcover, n, f) : null, names: loaded.names ? { grid: downsampleLabels(loaded.names.grid, n, f), table: loaded.names.table } : null };
  }

  // Start the plants again on the same ground: 'nlcd' (today's cover and land use, scenes with land
  // cover), 'suitability' (natural: each place's best-suited community) or 'bare'.
  async function startPlants(start, { fresh = false } = {}) {
    if (!['nlcd', 'suitability', 'bare'].includes(start)) throw new Error(`unknown plant start "${start}"`);
    if (start === 'nlcd' && !state.landcover) throw new Error('this landscape has no land cover map: start the plants as natural or from bare ground');
    if (!fresh) { ecology.reset(); await ecology.refreshWetness(); }
    if (start === 'nlcd') { await ecology.startFromLandcover(state.landcover); ecology.setLanduseFromLandcover(state.landcover); }
    else ecology.start({ bare: start === 'bare' });
    beaver.refresh();   // where beavers could build depends on the woody cover
    state.plantStart = start;
    sidebar?.show('plantStart', start);
    wakeSim();
  }

  function setTool(t) {
    if (!TOOLS.includes(t)) throw new Error(`unknown tool "${t}"`);
    state.tool = t;
    view.setBrushTool(STROKE_TOOLS.has(t) || t === 'spring' || t === 'beaver');
    view.setCursorVisible(CURSOR_TOOLS.has(t));
    if (t === 'section') state.profile = null;   // the section tool draws a straight one
    sectionView.show(t === 'section' || !!state.profile);
    if (t === 'section') sectionView.draw(state.sectionData, view.exaggeration.value);
    sidebar.show('tool', t);
    document.getElementById('tb-tool').value = t;
  }
  function setView(mode) { view.setMode(mode); sidebar.show('view', mode); }
  function setBrush(b) {
    terrain.setBrush(b);
    view.setBrushRadius(terrain.brush.radius);
    sidebar.setParam('radius', terrain.brush.radius, false);
    sidebar.setParam('strength', Math.round(terrain.brush.strength * 100), false);
  }
  function setRain(on) {
    waterSettings.rainOn = on; water.setRain({ on }); sidebar.show('rain', on ? 'on' : 'off');
    // The first rain on a landscape at 30 frames/s: more water steps for a few seconds, so a first
    // visit sees the water gather (decision 65).
    if (on && !state.firstRainUsed && POWER_MODES[state.power].governor) { state.firstRainUsed = true; state.firstRainUntil = performance.now() + FIRST_RAIN_MS; }
    const b = document.getElementById('tb-rain'); b.textContent = on ? 'rain on' : 'rain off'; b.setAttribute('aria-pressed', String(on));
    wakeSim();
  }
  // Walls on map edges: water cannot leave through a walled edge. (Pits are filled toward the
  // open edges only when a landscape is made, so walls added later can leave ponds behind them.)
  function setWalls(walls) {
    const open = { north: !walls.north, south: !walls.south, west: !walls.west, east: !walls.east };
    terrain.openEdges = open;
    water.setOpenEdges(open);
    sidebar?.showFlags('walls', walls);
    wakeSim();
  }
  // Storms: the water model with event erosion. Long term: the landscape-evolution step (water paused).
  function setGroundMode(mode) {
    if (mode !== 'storm' && mode !== 'longterm') throw new Error(`unknown ground mode "${mode}"`);
    state.groundMode = mode;
    if (mode === 'longterm') { water.reset(); longTerm.setAnnualRainfall(erosionSettings.annualRainMm); }
    view.setDayOfYear(mode === 'longterm' ? MIDSUMMER_DAY : state.seasonDay);   // the long-term mode shows mid-summer (decision 37)
    sidebar.show('groundMode', mode);
    wakeSim();
  }
  // The season the plants are drawn in (storm mode), as a day of the year.
  function setSeasonDay(d) { state.seasonDay = ((Math.round(d) % 365) + 365) % 365; if (state.groundMode !== 'longterm') view.setDayOfYear(state.seasonDay); }
  function setWaterRunning(on) { state.waterRunning = on; if (!on) state.keepRunning = false; sidebar.show('waterRun', on ? 'run' : 'pause'); wakeSim(); }
  // Resting when settled (decision 63): on by default for balanced and saver, off for full (decision 99).
  function restWhenSettled() { return state.restSetting ?? state.power !== 'full'; }
  function setRestWhenSettled(on) {
    state.restSetting = on === null ? null : !!on;
    document.querySelector('[data-action="restSettled"]')?.classList.toggle('tg-on', restWhenSettled());
    wakeSim();
  }
  // The "running" button reads "resting" while the page rests, so a lit "running" with a stopped
  // clock says why (decision 99).
  function showRunState() {
    const b = document.querySelector('[data-group="waterRun"] [data-value="run"]');
    if (!b) return;
    const resting = state.waterRunning && state.sim.asleep;
    if (b.classList.contains('resting') !== resting) { b.classList.toggle('resting', resting); b.textContent = resting ? RESTING_LABEL : RUNNING_LABEL; }
  }
  function showSpeed() {
    const x = state.waterSteps * C.WATER_DT_S * 60;
    sidebar.showText('waterSteps', `${x.toFixed(0)}x`);
    if (erosion) sidebar.showText('morph', STORM_COUNTS(erosionSettings.morph));
  }
  // Contour interval from the landscape's relief: a round number (1, 2, 2.5 or 5 x 10^k m) giving
  // about MAP_CONTOUR_LINES lines across the height range; every fifth is an index line.
  function contourInterval() {
    const r = state.heightRange ?? [0, 100], raw = Math.max(r[1] - r[0], 1) / C.MAP_CONTOUR_LINES;
    const p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
    return (f < 1.5 ? 1 : f < 2.25 ? 2 : f < 3.5 ? 2.5 : f < 7.5 ? 5 : 10) * p;
  }
  // The ground's years: the long term's in that mode, else erosion's.
  function groundYearsNow() { return state.groundMode === 'longterm' ? longTerm.years ?? 0 : erosion.years ?? 0; }
  // Cut/fill drawn at full colour at the 98th percentile of |change| (a probe of every 16th cell).
  // Over a moving window (view.setCutFillWindow) the change since its baseline.
  async function updateCutFillScale() {
    const z = await terrain.readChange(), base = await view.readCutFillBase(), cut = [], fill = [];
    for (let k = 0; k < z.length; k += 16) { const c = base ? z[k] - base[k] : z[k]; if (c < 0) cut.push(-c); else if (c > 0) fill.push(c); }
    const p98 = (a) => { a.sort((p, q) => p - q); return Math.max(a[Math.floor(a.length * 0.98)] || 0, 0.01); };
    state.cutFillScale = p98(cut); state.fillScale = p98(fill);
    view.setCutFillScale(state.cutFillScale, state.fillScale);
    return state.cutFillScale;
  }
  // Streams by their flow on the map (stage 4 part 2).
  function setStreams(on) {
    state.streams = !!on; view.setStreams(state.streams);
    document.querySelector('[data-action="streams"]')?.classList.toggle('tg-on', state.streams);
  }
  // The time to the edge and the stream order (stage 4 part 2): one readback, then the worker.
  // The reading worker (model/readingWorker.js), started on first use: one message, one answer.
  // `fresh` are arrays read back for this message alone: they are handed over, not copied, so the
  // page's thread does not copy some 150 MB at 2048 (a frame waited 262 ms for that copy with the
  // GPU shared, check 85). The page's own grids (land cover, names) are copied as before.
  function askWorker(msg, fresh = []) {
    const R = state.reading;
    if (!R.worker) {
      R.worker = new Worker(new URL('./model/readingWorker.js', import.meta.url), { type: 'module' });
      R.worker.onmessage = (e) => { const p = R.waiting.get(e.data.id); if (!p) return; R.waiting.delete(e.data.id); if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data); };
      R.worker.onerror = (e) => { for (const p of R.waiting.values()) p.reject(new Error(e.message || 'the reading worker failed')); R.waiting.clear(); };
    }
    const id = ++R.next;
    const transfer = [...new Set(fresh.map((a) => a.buffer))].filter((b) => b.byteLength > 0);
    return new Promise((resolve, reject) => { R.waiting.set(id, { resolve, reject }); R.worker.postMessage({ id, ...msg }, transfer); });
  }
  // The stream card at (x, z) m (stage 4 part 3): null off the streams. One readback, then the worker.
  async function cardAt(x, z) {
    const gen = state.reading.gen, N = terrain.size, dx = terrain.cellSize;
    const [ground, depth, vel, cov, use, field, qa, fi] = await guarded('card', Promise.all([terrain.readGround(), water.readDepth(), water.readVelocity(), ecology.readCover(), ecology.readLanduse(), channel.readField(), longTerm.readDischarge(), water.readFlux()]));
    const velKnown = water.sinceDepthSet >= LEAF_KNOWN_AFTER_S;
    const lc = state.landcover && state.landcover.length === N * N ? state.landcover : null;
    const i = Math.min(N - 1, Math.max(0, Math.floor(x / dx))), j = Math.min(N - 1, Math.max(0, Math.floor(z / dx)));
    const names = state.names && state.names.grid.length === N * N ? state.names.grid : null;
    const out = await askWorker({ N, dx, open: terrain.openEdges, ground, card: j * N + i, names, depth, vel, coverA: cov.a, coverW: cov.w, use, lc, chan: field, flux: { i: fi }, velKnown, chanArea: qa.map((v) => Math.max(v / Math.max(longTerm.u.runoff.value, 1e-9), dx * dx)), lines: channel.lines }, [ground, depth, vel, cov.a, cov.w, use, field.on, field.dir, field.width, field.bedDepth, field.flow, fi]);
    if (gen !== state.reading.gen || !out.card) return null;
    const c = out.card;
    if (c.flooded) { c.lines = floodedLines(c); return c; }   // off the streams, deep water: no drainage area, so no flow against normal
    c.name = c.nameId ? state.names.table[c.nameId - 1] : null;
    c.normal = SUB_START_RECHARGE_MM_PER_YR / 1000 / SECONDS_PER_YEAR * c.area;   // m^3/s, R a
    c.q2 = 10 ** (BEAVER_Q2_EQ[0] + BEAVER_Q2_EQ[1] * Math.log10(c.area / M2_PER_MI2)) * M3S_PER_CFS;   // m^3/s
    // Until the first water step after the depth was set (a spun-up start, a saved file) the flow is
    // not known: the files hold the water's depth, not its flow, so the discharge reads 0 (decision 120).
    c.flowUnknown = water.sinceDepthSet <= 0;
    c.lines = cardLines(c);
    return c;
  }
  function cardLines(c) {
    const fix = (v) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v >= 0.01 ? v.toFixed(2) : v.toFixed(3));
    const km2 = c.area / 1e6, ratio = c.discharge / c.normal, n = Math.round(ratio);
    const against = c.discharge >= c.q2 ? AGAINST.flood(n) : ratio < CARD_NORMAL_BANDS[0] ? AGAINST.low(ratio) : ratio < CARD_NORMAL_BANDS[1] ? AGAINST.normal : AGAINST.times(n);
    const dry = c.discharge < CARD_DRY_M3_PER_S, trip = tripLine(c.trip);
    const flow = c.flowUnknown ? [CARD_UNKNOWN] : dry ? [CARD_DRY] : [c.fromBeyond || c.aside ? CARD_FLOW_ALONE(fix(c.discharge)) : CARD_FLOW(fix(c.discharge), against), CARD_SPEED(c.speed.toFixed(2))];
    return [
      c.name ? (c.tributary ? CARD_TRIBUTARY(c.name) : CARD_NAME(c.name)) : c.line ? CARD_ON_LINE : CARD_UNNAMED,
      CARD_AREA(km2 >= 1 ? km2.toFixed(1) : km2.toFixed(2)),
      ...flow,
      ...(c.fromBeyond ? [CARD_OFF_MAP] : []),
      ...(c.order > 0 ? [CARD_ORDER(c.order)] : []),   // 0: a stream a flood has buried, off the D8 network, or a side channel (model/leaf.js streamCard)
      ...(c.flowUnknown && trip === CARD_UNKNOWN ? [] : [trip]),   // said once
    ];
  }
  const tripLine = (trip) => trip.end === 'edge' ? CARD_EDGE(tripTime(trip.seconds)) : trip.end === 'unknown' ? CARD_UNKNOWN : CARD_NO_WAY;
  // Flooded ground off the streams (model/leaf.js streamCard, CARD_FLOODED_M).
  function floodedLines(c) {
    const d = c.depth >= 1 ? c.depth.toFixed(1) : c.depth.toFixed(2);
    return [CARD_FLOODED, c.speed > LEAF_STILL_M_PER_S ? CARD_FLOODED_FLOW(d, c.speed.toFixed(2)) : CARD_FLOODED_STILL(d), tripLine(c.trip)];
  }
  // Show it beside (px, py) on the screen, kept inside the view; stays until closed or replaced.
  const cardEl = document.getElementById('stream-card'), cardLinesEl = document.getElementById('stream-card-lines');
  document.getElementById('stream-card-close').addEventListener('click', () => hideCard());
  function showCard(c, px, py) {
    if (state.card !== c) hideProfile();   // a profile belongs to the card it was followed from
    state.card = c;
    cardLinesEl.innerHTML = c.lines.map((l, q) => `<div${q === 0 ? ' class="card-name"' : ''}>${l}</div>`).join('');
    cardEl.hidden = false;
    const r = canvas.getBoundingClientRect(), w = cardEl.offsetWidth, h = cardEl.offsetHeight, gap = 16;
    const left = Math.min(Math.max(r.left + gap, px + gap), r.right - w - gap), top = Math.min(Math.max(r.top + gap, py - h - gap), r.bottom - h - gap);
    Object.assign(cardEl.style, { left: `${left}px`, top: `${top}px` });
    activity.wake();
  }
  function hideCard() { if (cardEl) cardEl.hidden = true; state.card = null; hideProfile(); }
  // The long profile (stage 4 part 5): the leaf's path from (x, z) m down to where it ends, sampled
  // every cell. One readback, then the worker; drawn in the section panel while its card is open.
  async function profileAt(x, z) {
    const gen = state.reading.gen, N = terrain.size, dx = terrain.cellSize;
    const [ground, change, depth, vel, cov, use, chan, fi] = await guarded('profile', Promise.all([terrain.readGround(), terrain.readChange(), water.readDepth(), water.readVelocity(), ecology.readCover(), ecology.readLanduse(), channel.readField(), water.readFlux()]));
    const lc = state.landcover && state.landcover.length === N * N ? state.landcover : null;
    const velKnown = water.sinceDepthSet >= LEAF_KNOWN_AFTER_S;   // the leaf's walk as dropLeafAt's
    const out = await askWorker({ N, dx, open: terrain.openEdges, ground, profile: [x, z], change, depth, vel, coverA: cov.a, coverW: cov.w, use, lc, chan, flux: { i: fi }, velKnown, lines: channel.lines }, [ground, change, depth, vel, cov.a, cov.w, use, chan.on, chan.dir, chan.width, chan.bedDepth, chan.flow, fi]);
    if (gen !== state.reading.gen) return null;
    return out.profile;
  }
  // From the card's stream cell: the profile replaces the straight section while it is shown.
  async function followDownstream() {
    const c = state.card;
    if (!c) return null;
    const N = terrain.size, dx = terrain.cellSize;
    const p = await profileAt((c.cell % N + 0.5) * dx, (Math.floor(c.cell / N) + 0.5) * dx);
    if (!p || state.card !== c) return null;
    state.profile = p;
    sectionView.show(true); sectionView.drawProfile(p);
    return p;
  }
  function hideProfile() {
    if (!state.profile) return;
    state.profile = null;
    sectionView.show(state.tool === 'section');
    if (state.tool === 'section') sectionView.draw(state.sectionData, view.exaggeration.value);
  }
  document.getElementById('stream-card-follow').addEventListener('click', () => { followDownstream().catch(skipTimeout); });
  // A click with the look tool, or a long press: the card if there is a stream there (a long press
  // off the streams shows the value under the finger, as before).
  async function cardAtScreen(px, py, { orValue = false } = {}) {
    const r = canvas.getBoundingClientRect();
    pointer.ndc = { x: ((px - r.left) / r.width) * 2 - 1, y: -((py - r.top) / r.height) * 2 + 1 };
    if (!pick()) return null;
    const p = await terrain.readPick();
    if (!p.hit) return null;
    const c = await cardAt(p.x, p.z);
    if (c) { touchValue.hidden = true; showCard(c, px, py); } else if (orValue) await showValueAt(px, py);
    return c;
  }
  // times: false works out the network alone (one readback of the ground).
  // One at a time (decision 129): the page's loop and a direct call (a check, a film) share the
  // still copy of the water, so a call waits for the one before it; else a second snapshot could
  // replace the copy while the first's parts are being read.
  function updateReading(opts = {}) {
    const R = state.reading, run = (R.chain ?? Promise.resolve()).then(() => updateReadingNow(opts));
    R.chain = run.catch(() => {});
    return run;
  }
  // keepInputs (checks): also return a copy of the inputs the times were worked out from. wanted (the
  // page's loop): asked when the call starts and between its reads; a call no longer wanted (another
  // overlay chosen while it waited its turn) stops there and reads no more.
  async function updateReadingNow({ times = true, keepInputs = false, wanted = null } = {}) {
    const R = state.reading, gen = R.gen, N = terrain.size, dx = terrain.cellSize, rd = reading;   // rd: this landscape's, should a new one open meanwhile
    // The water just put down is at rest: its times are not known yet, as the leaf's (decision 129).
    if (wanted && !wanted()) return null;
    if (times && water.sinceDepthSet < LEAF_KNOWN_AFTER_S) return { unknown: true };
    R.edits = state.groundEdits; R.open = JSON.stringify(terrain.openEdges); R.groundAt = performance.now();
    // One readback at a time, a frame between them: read back together, their copies on the page's
    // thread landed in one frame (276 ms at 2048 on Moormans, open item 36). The times' inputs are
    // first copied on the GPU in one frame and read from that copy, so they are all of one moment
    // of the water (decision 129).
    // Without room for the copy (Reading.snapshot warns once), the water's own buffers, as before.
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
    const still = times && await rd.snapshot();
    const gone = () => gen !== R.gen || rd.disposed || (wanted && !wanted());   // a new landscape meanwhile, or no longer wanted
    if (gone()) return null;
    const part = (name) => () => rd.readSnapshot(name);
    const reads = !times ? [() => terrain.readGround()]
      : still ? [part('ground'), part('depth'), part('vel'), async () => ({ a: await rd.readSnapshot('coverA'), w: await rd.readSnapshot('coverW') }), part('use'), async () => { const a = await rd.readSnapshot('chan'); return a && Channel.fieldFrom(a); }, part('fluxA'), part('fluxD')]
      : [() => terrain.readGround(), () => water.readDepth(), () => water.readVelocityRaw(), () => ecology.readCover(), () => ecology.readLanduse(), () => channel.readField(), () => water.readFlux()];
    const got = [];
    for (const f of reads) { if (gone()) return null; got.push(await guarded('reading', f())); if (gone()) return null; await nextFrame(); }
    const [ground, depth, v, cov, use, chan, fa, fd] = got;   // chan: the channel inside the cell, which the times follow (model/leaf.js)
    const flux = !times ? null : still ? { a: fa, d: fd } : { i: fa };   // the pipes' flows, for the ponds' outflow (open item 44)
    if (gen !== R.gen) return null;   // a new landscape meanwhile
    const lc = state.landcover && state.landcover.length === N * N ? state.landcover : null;
    const inputs = times && keepInputs ? { ground: ground.slice(), depth: depth.slice(), [still ? 'vel' : 'velRaw']: v.slice(), coverA: cov.a.slice(), coverW: cov.w.slice(), use: use.slice(), lc, chan: Object.fromEntries(Object.entries(chan).map(([k, a]) => [k, a.slice()])), flux: Object.fromEntries(Object.entries(flux).map(([k, a]) => [k, a.slice()])) } : undefined;
    const vel = still ? { vel: v } : { velRaw: v };   // the copy keeps x and z; the water's buffer four floats a cell, which the worker takes apart
    const out = await askWorker(times ? { N, dx, open: terrain.openEdges, ground, times, depth, ...vel, coverA: cov.a, coverW: cov.w, use, lc, chan, flux } : { N, dx, open: terrain.openEdges, ground, times },
      times ? [ground, depth, v, cov.a, cov.w, use, chan.on, chan.dir, chan.width, chan.bedDepth, chan.flow, ...Object.values(flux)] : [ground]);
    if (gen !== R.gen || terrain.size !== N) return null;
    reading.setData(out.time, out.order);
    R.ms = out.ms;
    if (times) { R.time = out.time; R.timeN = N; R.contourLines = null; }   // for the looks' labels on the time-to-the-edge lines
    await nextFrame();   // the upload's frame, then the readout's sums
    const maxOrder = out.order.reduce((a, b) => Math.max(a, b), 0);
    if (!times) return { ms: out.ms, maxOrder };
    R.still = still;   // whether the times came from the still copy (checks)
    // For the readout: half the map's cells and the farthest, from a sample, and the share with no way out.
    const t = [];
    let none = 0, seen = 0;
    for (let k = 0; k < out.time.length; k += READING_SAMPLE) { seen++; if (Number.isFinite(out.time[k])) t.push(out.time[k]); else none++; }
    t.sort((a, b) => a - b);
    R.stats = { half: t.length ? t[Math.floor(t.length / 2)] : NaN, farthest: t.length ? t[t.length - 1] : NaN, noWayOut: seen ? none / seen : 0 };
    return { ms: out.ms, stats: R.stats, maxOrder, still, time: out.time, inputs };
  }
  // Undo the last change, to the ground or to the plants, whichever came last.
  function undo() {
    wakeSim();
    if (state.lastEdit === 'plants' && ecology.undoLast()) { state.lastEdit = 'ground'; return; }
    if (terrain.undoLast()) { state.sectionData = null; state.groundEdited = true; beaver.afterGroundEdit(); }
  }
  async function restart() {
    const L = state.landscape;
    await newLandscape(L.kind === 'heights' ? { kind: 'heights', data: state.lastOpened, relax: 'frames' } : { kind: L.kind, seed: L.seed, size: L.askedSize ?? L.size, scene: L.scene, relax: 'frames' });
    if (L.kind !== 'heights') await fillStreams();
  }

  // ---- files: image, video, scene ----------------------------------------------------
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  // A still at twice the view's size (up to 4096 px wide), for print and slides.
  async function saveImage({ save = true } = {}) {
    const r = canvas.getBoundingClientRect(), k = IMAGE_WIDTH_PX / r.width;
    const w = Math.round(r.width * k), h = Math.round(r.height * k);
    const px = await view.renderToPixels(w, h);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.byteLength), w, h), 0, 0);
    if (view.mode === 'plan') drawMapFurniture(g, w, h, view.mapMetresPerPixel(r.width) / k, k, view.mapLegend());
    return new Promise((resolve) => c.toBlob((b) => { if (save) download(b, `watershed-${stamp()}.png`); resolve({ width: w, height: h, bytes: b.size }); }, 'image/png'));
  }
  // Video of the view as WebM (as the flume: VP9, else VP8; 30 frames/s, 12 Mbit/s).
  function toggleVideo() {
    const btn = document.querySelector('[data-action="video"]');
    if (state.recorder) { state.recorder.stop(); return; }
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    if (!type) { sidebar.showFatal('This browser cannot record video.'); return; }
    const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 12e6 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      download(new Blob(chunks, { type }), `watershed-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`);
      state.recorder = null; btn.textContent = 'record video'; btn.classList.remove('recording');
    };
    rec.start(1000);
    state.recorder = rec; btn.textContent = 'stop recording'; btn.classList.add('recording');
  }
  // Orbit video preset (the "orbit video" button): one smooth turn round the
  // landscape in ORBIT_SECONDS, recorded as WebM, the camera eased in and out.
  function orbitVideo() {
    if (state.recorder || state.orbiting) return;
    setView('orbit');
    const cam = view.orbitCamera, ctl = view.orbitControls, target = ctl.target.clone();
    const start = cam.position.clone().sub(target), radius = Math.hypot(start.x, start.z), a0 = Math.atan2(start.z, start.x);
    state.orbiting = true;
    toggleVideo();
    const t0 = performance.now();
    const step = () => {
      const f = Math.min(1, (performance.now() - t0) / (C.ORBIT_SECONDS * 1000));
      const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;   // ease in and out
      const a = a0 + e * Math.PI * 2;
      cam.position.set(target.x + radius * Math.cos(a), target.y + start.y, target.z + radius * Math.sin(a));
      cam.lookAt(target); ctl.update();
      if (f < 1) requestAnimationFrame(step); else { state.orbiting = false; toggleVideo(); }
    };
    requestAnimationFrame(step);
  }
  // Scene file: a .zip with scene.json (what the landscape is, every control, walls, springs and
  // the clocks) and the ground, soil, water and springs as float32 grids.
  async function sceneFiles() {
    const beds = channel.savedBeds();   // the rivers' beds, if the landscape has them (decision 137): sparse, five values a line cell
    const [h, z, soil, depth, springs, plants] = await Promise.all([terrain.readHeights(), terrain.readChange(), terrain.readSoil(), water.readDepth(), water.readSpringField(), ecology.readState()]);
    const controls = {};
    for (const el of document.querySelectorAll('#sidebar input[data-param], #sidebar select[data-param]')) controls[el.dataset.param] = el.value;
    const L = state.landscape;
    const scene = {
      format: SCENE_FORMAT, saved: new Date().toISOString(),
      landscape: { kind: L.kind, seed: L.seed, scene: L.scene, title: L.title, size: terrain.size, cellSize_m: terrain.cellSize, georeference: L.meta ? { crs: L.meta.crs, northWest_m: L.meta.northWest_m, source: L.meta.source } : null },
      controls, chosen: { ...sidebar.chosen }, walls: sidebar.flags('walls'), springs: state.springMarkers,
      clocks: { waterSeconds: water.time, groundYears: erosion.years, rainM: erosion.rainM, longTermYears: longTerm.years, startDay: state.clockStart },
      grids: { heights: 'heights.f32', change: 'change.f32', soil: 'soil.f32', water: 'water.f32', springs: 'springs.f32', format: 'float32 little-endian, row-major, row 0 north, column 0 west' },
      // The plants (stage 2): cover of cove, oak-pine, meadow, riparian (4 per cell), wetland, land use
      // (0 natural, 1 + meadow share managed), soil bucket (water m, ledger m), and their record
      // (years since disturbance, ground at the last disturbance, wetland suitability, wetness index);
      // the land cover map (NLCD class codes) if the scene has one, for starting the plants again.
      plants: { start: state.plantStart, season: state.seasonDay, cover: 'plant-cover.f32', wetland: 'plant-wetland.f32', landuse: 'landuse.f32', bucket: 'soil-water.f32', record: 'plant-record.f32', ...(plants.lasting ? { lasting: 'plant-wetness.f32' } : {}), landcover: state.landcover ? 'landcover.u8' : null },
      // The beavers (stage 3): their clocks and random stream, colonies, dams, and the cells the dams
      // hold (sparse: material, soil set aside, owner, ground before the dam, material washed out).
      beavers: await beaver.saveState(),
      // Stream names (stage 4 part 3): u16 a cell, 0 none, k the k-th of the table.
      names: state.names ? { file: 'names.u16', table: state.names.table } : null,
      // The rivers' beds along NHD's lines (decision 137): float32 x bedsValues a line cell: the cell's index,
      // its bed's depth below the ground (m), its way down (the pipe's index, -1 none), its drainage area (m^2),
      // the line's Strahler order (0 on a side channel; files saved before it have four values and no bedsValues).
      beds: beds ? 'beds.f32' : null, ...(beds ? { bedsValues: 5 } : {}),
    };
    return [{ name: 'scene.json', data: JSON.stringify(scene, null, 2) },
      { name: 'heights.f32', data: h }, { name: 'change.f32', data: z }, { name: 'soil.f32', data: soil }, { name: 'water.f32', data: depth }, { name: 'springs.f32', data: springs },
      { name: 'plant-cover.f32', data: plants.cover }, { name: 'plant-wetland.f32', data: plants.wetland }, { name: 'landuse.f32', data: plants.landuse },
      { name: 'soil-water.f32', data: plants.bucket }, { name: 'plant-record.f32', data: plants.env },
      ...(plants.lasting ? [{ name: 'plant-wetness.f32', data: plants.lasting }] : []),   // the lasting wetness (0..1) and the years under deep water not yet counted
      ...(beds ? [{ name: 'beds.f32', data: beds }] : []),
      ...(state.landcover ? [{ name: 'landcover.u8', data: state.landcover }] : []),
      ...(state.names ? [{ name: 'names.u16', data: new Uint8Array(state.names.grid.buffer, state.names.grid.byteOffset, state.names.grid.byteLength) }] : [])];
  }
  async function saveScene() { download(await makeZip(await sceneFiles()), `watershed-scene-${stamp()}.zip`); }
  // A one-line notice for a few seconds (decision 73).
  function showNotice(text, ms = NOTICE_MS) {
    const el = document.getElementById('notice');
    el.textContent = text; el.hidden = false;
    clearTimeout(state.noticeTimer); state.noticeTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
  async function openScene(buffer) {
    const files = await readZip(buffer);
    const need = (n) => { const f = files.get(n); if (!f) throw new Error(`scene file has no ${n}`); return f; };
    const scene = JSON.parse(new TextDecoder().decode(need('scene.json')));
    if (scene.format !== SCENE_FORMAT) throw new Error(`not a Watershed Editor scene (format "${scene.format}")`);
    const saved = scene.landscape.size;
    // A scene saved on a bigger grid than this device takes opens averaged down to its grid (decision
    // 73): heights, change, soil, water and the plants as block means, springs as block sums (their
    // flow is kept), land cover by the most common class. Not conditioned again: the ground is the
    // scene's own work, dams and ponds included.
    let fct = 1; while (saved / fct > state.gridCap) fct *= 2;
    const n = saved / fct;
    const raw = (name, k = 1) => { const b = need(name); const a = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice(); if (a.length !== k * saved * saved) throw new Error(`${name}: ${a.length} values for a ${saved} grid`); return a; };
    const fk = (name, k = 1, opt = {}) => (fct === 1 ? raw(name, k) : downsampleChannels(raw(name, k), saved, fct, k, opt));
    const f32 = (name, opt) => fk(name, 1, opt);
    const data = { heights: f32('heights.f32'), size: n, cellSize: scene.landscape.cellSize_m * fct, title: scene.landscape.title };
    // The rivers' beds, on the grid they were saved on (averaged down, the bankfull rule sets them).
    if (scene.beds && fct === 1) { const b = need(scene.beds); data.beds = Channel.bedsFrom(new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice(), n * n, scene.bedsValues ?? 4); }
    state.lastOpened = data;
    await newLandscape({ kind: 'heights', data, relax: 'frames' });
    terrain.setChange(f32('change.f32'));
    terrain.setSoil(f32('soil.f32'));
    water.setDepth(f32('water.f32'));
    // The plants, if the file has them (scenes saved before stage 2 start their plants from suitability).
    if (scene.plants) {
      if (scene.plants.landcover) { const b = need(scene.plants.landcover).slice(); state.landcover = fct === 1 ? b : downsampleClasses(b, saved, fct); }
      ecology.setState({ cover: fk(scene.plants.cover, 4), wetland: fk(scene.plants.wetland, 1), landuse: fk(scene.plants.landuse, 1), bucket: fk(scene.plants.bucket, 2), env: fk(scene.plants.record, 4), lasting: scene.plants.lasting ? fk(scene.plants.lasting, 2) : undefined });
      state.plantStart = scene.plants.start ?? state.plantStart;
      sidebar.show('plantStart', state.plantStart);
      if (scene.plants.season !== undefined) setSeasonDay(scene.plants.season);
    }
    if (scene.names) {
      const b = need(scene.names.file).slice(), g = new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2);
      if (g.length !== saved * saved) throw new Error(`${scene.names.file}: ${g.length} values for a ${saved} grid`);
      state.names = { grid: fct === 1 ? g : downsampleLabels(g, saved, fct), table: scene.names.table };
    }
    beaver.refresh();
    // The beavers, if saved and on the grid they were saved on (averaged down, their dams stay as ground).
    if (scene.beavers && fct === 1) { beaver.setState(scene.beavers); view.setLodges(beaver.lodges()); }
    state.springMarkers = scene.springs ?? [];
    water.setSpringField(f32('springs.f32', { sum: true }), state.springMarkers);
    view.setSprings(state.springMarkers);
    // A scene saved before the published erosion rate (decision 143; its clocks have no rainM) ran at a ground speed
    // that would now cut far too fast: it opens at the default, with its ground as saved (decision 146).
    const oldRate = scene.clocks?.rainM === undefined, oldSpeed = oldRate && +(scene.controls?.morph ?? C.MORPH_FACTOR_BEFORE_143) > C.MORPH_FACTOR_DEFAULT, speedNow = { morph: C.MORPH_FACTOR_DEFAULT };
    for (const [k, v] of Object.entries({ ...(scene.controls ?? {}), ...(oldRate ? speedNow : {}) })) if (sidebar.params[k] && k !== 'seed' && k !== 'grid') sidebar.setParam(k, +v, true);
    for (const [g, v] of Object.entries(scene.chosen ?? {})) if (!['start', 'tool', 'plantStart', 'power'].includes(g)) { try { sidebar.choose(g, v, true); } catch { /* a control this version does not have */ } }
    setWalls(scene.walls ?? {});
    water.time = scene.clocks?.waterSeconds ?? 0; erosion.years = scene.clocks?.groundYears ?? 0; erosion.rainM = scene.clocks?.rainM ?? erosion.years * erosion.annualRainfallMm * 1e-3 / +(scene.controls?.morph ?? C.MORPH_FACTOR_BEFORE_143); longTerm.years = scene.clocks?.longTermYears ?? 0;
    state.clockStart = scene.clocks?.startDay ?? clockStartFor(state.seasonDay) - water.time / 86400;   // the date it was saved at
    state.landscape.title = scene.landscape.title;
    if (fct > 1) {
      state.landscape.downsampled = { from: saved, factor: fct };
      showNotice(`Opened at ${n} x ${n} cells of ${data.cellSize} m, averaged from the saved ${saved} x ${saved}, to fit this device.${oldSpeed ? ` ${OLD_SPEED_NOTICE}` : ''}`);
    } else if (oldSpeed) showNotice(OLD_SPEED_NOTICE);
    return scene;
  }

  sidebar = new Sidebar(document, {
    onChoose: (group, v) => {
      if (group === 'view') setView(v);
      if (group === 'look') setMapLook(v === 'colour' ? '' : v).catch((e) => console.error(`watershed: the look failed: ${e.message || e}`));
      else if (group === 'tool') setTool(v);
      else if (group === 'overlay') { if (v === 'beavers') beaver.refresh(); view.setOverlay(v); if (v === 'edgetime') state.reading.force = true; }
      else if (group === 'beavers') state.beaversOn = v === 'on';
      else if (group === 'damFloods') { state.damStorms = v === 'storms'; beaver.setFloodsBreach(state.damStorms); }
      else if (group === 'rain') setRain(v === 'on');
      else if (group === 'rainWhere') { waterSettings.rainWhere = v; water.setRainWhere(v); view.setRainMapVisible(v === 'painted'); }
      else if (group === 'clockSpeed') setClockSpeed(v);
      else if (group === 'waterRun') { state.waterRunning = v === 'run'; state.keepRunning = v === 'run'; }   // a press of "running" keeps it running (decision 99)
      else if (group === 'erosion') { erosionSettings.on = v === 'on'; erosion.setEnabled(erosionSettings.on); }
      else if (group === 'erosionLaw') { erosionSettings.law = v; applyErosionLaw(); }
      else if (group === 'groundMode') setGroundMode(v);
      else if (group === 'plantBrush') { state.plantBrush = v; if (state.tool !== 'plants') setTool('plants'); }
      else if (group === 'plantKind') { state.plantKind = v; state.plantBrush = 'plant'; sidebar.show('plantBrush', 'plant'); if (state.tool !== 'plants') setTool('plants'); }
      else if (group === 'plantStart') startPlants(v).catch((e) => { sidebar.showFatal(String(e.message || e)); });
      else if (group === 'power') setPower(v).catch((e) => sidebar.showFatal(String(e.message || e)));
      else if (group === 'start') {
        const seed = Math.max(0, Math.floor(sidebar.param('seed') || 0)), size = sidebar.param('grid');
        // Hills: the landscape grown by erosion for this seed if there is one (at its 1024 grid), else noise hills.
        const grown = v === 'generated' && GROWN_SEEDS.includes(seed) && size <= C.DEFAULT_GRID_SIZE;
        const p = (SCENES[v] ? newLandscape({ kind: 'scene', scene: SCENES[v], relax: 'frames' }) : newLandscape({ kind: grown ? 'grown' : v, seed, size, relax: 'frames' })).then(() => fillStreams());
        p.catch((e) => sidebar.showFatal(String(e.message || e)));
      }
    },
    onParam: (name, v) => {
      if (name === 'exaggeration') view.setExaggeration(v);
      else if (name === 'radius') setBrush({ radius: v });
      else if (name === 'strength') setBrush({ strength: v / 100 });
      else if (name === 'lineHeight') { lineSettings.height = v; terrain.setLine(lineSettings); }
      else if (name === 'lineDepth') { lineSettings.depth = v; terrain.setLine(lineSettings); }
      else if (name === 'lineWidth') { lineSettings.width = v; terrain.setLine(lineSettings); }
      else if (name === 'rainRate') { waterSettings.rainMmPerH = v; water.setRain({ mmPerH: v }); }
      else if (name === 'infiltration') { waterSettings.infiltration = v; water.setInfiltration(v); }
      else if (name === 'evaporation') { waterSettings.evaporation = v; water.setEvaporation(v); }
      else if (name === 'springQ') { waterSettings.springQ = v; water.setSpringDischarge(v); }
      else if (name === 'waterSteps') { state.waterSteps = v; setClockSpeed(null); }   // the fine control: steps a frame, no step lit
      else if (name === 'morph') { erosionSettings.morph = v; erosion.setMorphFactor(v); showSpeed(); }
      else if (name === 'season') {
        setSeasonDay((v - 0.5) * 365 / 12); sidebar.showText('season', MONTHS[Math.round(v) - 1] ?? '');
        const now = clockDate(state.clockStart, water.time).dayOfYear;   // the date moves to the day chosen, at the same hour
        state.clockStart = state.seasonDay + (now - Math.floor(now)) - water.time / 86400;
      }
      else if (name === 'beaverPace') state.beaverPace = v;
      else if (name === 'annualRain') { erosionSettings.annualRainMm = v; erosion.setAnnualRainfall(v); showSpeed(); }
    },
    onFlags: (name, f) => { if (name === 'walls') setWalls(f); },
    onAction: (a) => {
      if (a === 'drain') { water.reset(); erosion.reset(); }
      else if (a === 'clearSprings') { water.clearSprings(); state.springMarkers = []; view.setSprings([]); }
      else if (a === 'undo') undo();
      else if (a === 'save') saveScene().catch((e) => sidebar.showFatal(String(e.message || e)));
      else if (a === 'open') document.getElementById('open-file').click();
      else if (a === 'image') saveImage();
      else if (a === 'video') toggleVideo();
      else if (a === 'orbit') orbitVideo();
      else if (a === 'trees') setTrees(view.plantsDrawn === false);
      else if (a === 'restSettled') setRestWhenSettled(!restWhenSettled());
      else if (a === 'streams') setStreams(!state.streams);
      else if (a === 'contours') { state.contours = state.contours ? 0 : contourInterval(); view.setContours(state.contours); document.querySelector('[data-action="contours"]').classList.toggle('tg-on', !!state.contours); }
    },
    keys: {
      ...Object.fromEntries(TOOL_KEYS.map((t, k) => [String(k + 1), () => setTool(t)])),
      x: () => setTool('section'),
      d: () => setTool('leaf'),
      p: () => setTool('plants'),
      v: () => setView(view.mode === 'plan' ? 'orbit' : 'plan'),
      t: () => setRain(!waterSettings.rainOn),
      l: () => setGroundMode(state.groundMode === 'longterm' ? 'storm' : 'longterm'),
      0: () => view.resetView(),
      r: () => { restart().catch((e) => sidebar.showFatal(String(e.message || e))); },
      s: () => saveImage(),
      h: () => { state.helpHidden = !state.helpHidden; },
      '?': () => guide.toggle(),
      'ctrl+z': () => undo(),
      // Space pauses running water; while paused or resting it runs, and keeps running (decision 99).
      ' ': () => { if (state.waterRunning && !state.restingAtKey) setWaterRunning(false); else { state.keepRunning = true; setWaterRunning(true); } },
      '[': () => setBrush({ radius: terrain.brush.radius * 0.8 }),
      ']': () => setBrush({ radius: terrain.brush.radius * 1.25 }),
      ',': () => setBrush({ strength: terrain.brush.strength - 0.1 }),
      '.': () => setBrush({ strength: terrain.brush.strength + 0.1 }),
    },
  });
  showLook();
  sidebar.showText('season', MONTHS[6]);
  // Compact layout (phones, small tablets, narrow windows; decision 64): the top bar and the drawer.
  const side = document.getElementById('sidebar'), scrim = document.getElementById('drawer-scrim'), tbMenu = document.getElementById('tb-menu');
  function setDrawer(open) {
    side.classList.toggle('open', open); scrim.classList.toggle('open', open);
    tbMenu.setAttribute('aria-expanded', String(open));
  }
  // The guide on a phone: a step whose controls are in the drawer docks the card at the top, opens
  // the drawer in the space below the card and scrolls those controls to the drawer's top; other
  // steps shut it again.
  const root = document.documentElement;
  const settle = (ms) => new Promise((res) => setTimeout(res, ms));
  function guideDrawer(els) {
    if (!root.classList.contains('compact')) return null;
    const inside = els.filter((el) => side.contains(el));
    root.classList.toggle('guide-drawer', inside.length > 0);
    if (!inside.length) {
      side.style.maxHeight = '';
      if (!side.classList.contains('open')) return null;
      setDrawer(false); return settle(DRAWER_SLIDE_MS);
    }
    const card = document.getElementById('guide-card').getBoundingClientRect();
    side.style.maxHeight = `${Math.round(innerHeight - card.bottom - GUIDE_GAP_PX)}px`;
    const slid = side.classList.contains('open') ? Promise.resolve() : (setDrawer(true), settle(DRAWER_SLIDE_MS));
    return slid.then(() => {
      const title = side.querySelector('.title')?.getBoundingClientRect().bottom ?? side.getBoundingClientRect().top;
      const first = Math.min(...inside.map((el) => el.getBoundingClientRect().top));
      side.scrollTop += first - title - GUIDE_GAP_PX;
    });
  }
  const guide = new Guide(document, GUIDE_STEPS, {
    prepare: guideDrawer,
    onClose: () => { if (root.classList.contains('guide-drawer')) { root.classList.remove('guide-drawer'); side.style.maxHeight = ''; setDrawer(false); } },
  });
  document.getElementById('guide-btn').addEventListener('click', () => guide.toggle());
  tbMenu.addEventListener('click', () => setDrawer(!side.classList.contains('open')));
  document.getElementById('drawer-close').addEventListener('click', () => setDrawer(false));
  scrim.addEventListener('click', () => setDrawer(false));
  document.getElementById('tb-rain').addEventListener('click', () => setRain(!waterSettings.rainOn));
  document.getElementById('tb-landscape').addEventListener('change', (e) => sidebar.choose('start', e.target.value));
  document.getElementById('tb-tool').addEventListener('change', (e) => setTool(e.target.value));
  document.getElementById('tb-guide').addEventListener('click', () => { setDrawer(false); guide.toggle(); });
  // Safari's own pinch gestures would zoom the page over the canvas.
  for (const t of ['gesturestart', 'gesturechange']) canvas.addEventListener(t, (e) => e.preventDefault());
  if (document.documentElement.classList.contains('compact')) sidebar._roll(true);
  document.getElementById('open-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) openScene(await f.arrayBuffer()).catch((err) => sidebar.showFatal(`Could not open ${f.name}: ${err.message || err}`));
  });

  const pointer = new Pointer(canvas, {
    wantsStroke: () => STROKE_TOOLS.has(state.tool),
    wantsClick: () => state.tool === 'spring' || state.tool === 'beaver' || state.tool === 'leaf',
    onStrokeStart: () => {
      pick();
      if (SCULPT_TOOLS.has(state.tool) || LINE_TOOLS.has(state.tool)) { terrain.saveUndo(); state.lastEdit = 'ground'; }
      if (state.tool === 'plants') { ecology.saveUndo(); state.lastEdit = 'plants'; }
      wakeSim();
      if (SCULPT_TOOLS.has(state.tool)) terrain.beginStroke();
      if (LINE_TOOLS.has(state.tool) || state.tool === 'section') terrain.lineBegin();
    },
    onStrokeEnd: () => { if (SCULPT_TOOLS.has(state.tool) || LINE_TOOLS.has(state.tool)) beaver.afterGroundEdit(); },   // the dams' records follow the edited ground
    onClick: () => (state.tool === 'beaver' ? releaseBeavers() : state.tool === 'leaf' ? dropLeaf().catch((e) => { if (!e?.readbackTimeout) console.error(e); }) : placeSpring()),
    wantsLongPress: () => state.tool === 'look',
    onLongPress: (x, y) => { cardAtScreen(x, y, { orValue: true }).catch((e) => { if (!e?.readbackTimeout) console.error(e); }); },
    wantsLookClick: () => state.tool === 'look',
    onLookClick: (x, y) => { cardAtScreen(x, y).catch((e) => { if (!e?.readbackTimeout) console.error(e); }); },
  });

  // A long press on the view (touch): the ground, the water and the plants under the finger, for a
  // few seconds (decision 64). One small readback of the pick, then the water and cover grids.
  const touchValue = document.getElementById('touch-value');
  async function showValueAt(x, y) {
    const r = canvas.getBoundingClientRect();
    pointer.ndc = { x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1 };
    if (!pick()) return;
    activity.wake();
    const p = await terrain.readPick();
    if (!p.hit) { touchValue.hidden = true; return; }
    const N = terrain.size, i = Math.min(N - 1, Math.max(0, Math.floor(p.x / terrain.cellSize))), j = Math.min(N - 1, Math.max(0, Math.floor(p.z / terrain.cellSize))), k = j * N + i;
    const [d, cov] = await Promise.all([water.readDepth(), ecology.readCover()]);
    const depth = d[k];
    const wet = depth >= 0.01 ? `water ${depth >= 1 ? `${depth.toFixed(1)} m` : `${Math.round(depth * 100)} cm`} deep` : 'dry';
    const plants = [0, 1, 2, 3].map((q) => [COMMUNITY_NAMES[q], cov.a[4 * k + q]]).concat([[COMMUNITY_NAMES[4], cov.w[k]]])
      .filter(([, v]) => v >= 0.05).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([n, v]) => `${n} ${Math.round(v * 100)} %`);
    touchValue.innerHTML = `ground ${Math.round(p.y)} m &middot; ${wet}<br>${plants.length ? plants.join(', ') : 'bare ground'}`;
    Object.assign(touchValue.style, { left: `${x}px`, top: `${y}px` });
    touchValue.hidden = false;
    state.touchValue = touchValue.textContent;
    clearTimeout(state.touchValueTimer);
    state.touchValueTimer = setTimeout(() => { touchValue.hidden = true; }, 3500);
  }

  function pick() {
    if (!pointer.ndc) return false;
    const ray = view.rayFromNdc(pointer.ndc);
    terrain.pickRay(ray.origin, ray.direction);
    return true;
  }
  // A spring needs its position on the CPU for the marker: one small readback (a probe).
  async function placeSpring() {
    if (!pick()) return;
    const p = await terrain.readPick();
    if (!p.hit) return;
    water.addSpringAtPick(p.x, p.z);
    wakeSim();
    state.springMarkers.push({ x: p.x, y: p.y, z: p.z });
    view.setSprings(state.springMarkers);
  }

  // "Release beavers" where the pointer is: a family settles at the best site nearby, or a notice
  // says why not (stage 3 part 4). Returns what was said.
  async function releaseBeavers() {
    if (!pick()) return null;
    const p = await terrain.readPick();
    if (!p.hit) return null;
    return releaseAt(p.x, p.z);
  }
  // Drop a leaf (stage 4 part 1, model/leaf.js): where the water from the picked spot goes and how
  // long it takes to leave the map, walked on the CPU over one readback; drawn as a path the leaf
  // follows in LEAF_SCREEN_MS, with the last trip from the same spot kept faint beside it.
  async function dropLeaf() {
    if (!pick()) return null;
    const p = await terrain.readPick();
    if (!p.hit) return null;
    return dropLeafAt(p.x, p.z);
  }
  async function dropLeafAt(x, z) {
    const N = terrain.size, dx = terrain.cellSize;
    const [ground, depth, vel, cov, use, chan, fi] = await guarded('leaf', Promise.all([terrain.readGround(), water.readDepth(), water.readVelocity(), ecology.readCover(), ecology.readLanduse(), channel.readField(), water.readFlux()]));
    const open = terrain.openEdges;
    const lc = state.landcover && state.landcover.length === N * N ? state.landcover : null;
    const sheetN = (k) => sheetNAt(cov.a, cov.w, use, lc, k), paved = (k) => pavedAt(lc, k);
    const filled = filledGround(ground, N, open), { area } = drainageArea(filled, N, dx);
    const trip = walkLeaf({ N, dx, ground, filled, area, depth, vel, open, sheetN, paved, chan, flux: { i: fi }, velKnown: water.sinceDepthSet >= LEAF_KNOWN_AFTER_S }, [x, z]);
    const at = (px, pz) => { const i = Math.min(N - 1, Math.max(0, Math.floor(px / dx))), j = Math.min(N - 1, Math.max(0, Math.floor(pz / dx))), k = j * N + i; return ground[k] + Math.max(0, depth[k]); };
    const path = trip.points.map(([px, pz, t]) => ({ x: px, y: at(px, pz), z: pz, t }));
    // The last trip from (about) the same spot: kept as a ghost to compare.
    const same = state.leaf && Math.hypot(state.leaf.from[0] - x, state.leaf.from[1] - z) < LEAF_SAME_SPOT_CELLS * dx ? state.leaf : null;
    state.leaf = { from: [x, z], trip, path, before: same ? same.trip : null, trips: (state.leaf?.trips ?? 0) + 1 };   // trips: tells this trip's callout from the last one's
    view.setLeafPaths(path, same ? same.path : null);
    state.leafAnim = { t0: performance.now() };
    state.leaf.t0 = state.leafAnim.t0;
    activity.wake();
    return trip;
  }
  function leafNotice() {
    const L = state.leaf, tr = L.trip, km = tr.metres >= 1000 ? `${(tr.metres / 1000).toFixed(1)} km` : `${Math.round(tr.metres)} m`;
    const text = tr.end === 'edge' ? LEAF_EDGE(tripTime(tr.seconds), km)
      : tr.end === 'pond' ? LEAF_POND(tripTime(tr.seconds), km)
      : tr.end === 'hollow' ? LEAF_HOLLOW(tripTime(tr.seconds), km) : tr.end === 'unknown' ? LEAF_UNKNOWN : LEAF_CAP(km);
    const b = L.before, before = b && b.end === 'edge' && tr.end === 'edge' && Math.abs(b.seconds - tr.seconds) > 0.02 * tr.seconds ? LEAF_BEFORE(tripTime(b.seconds)) : '';
    showNotice(text + before, LEAF_NOTICE_MS);
    state.leafText = text + before;
  }
  async function releaseAt(x, z) {
    let why;
    if (!state.beaversOn) why = 'off';
    else if (state.groundMode === 'longterm') why = 'longterm';
    else {
      const dx = terrain.cellSize, r = await beaver.release(Math.floor(x / dx), Math.floor(z / dx));
      why = r.colony ? 'settled' : r.why;
      view.setLodges(beaver.lodges());
      wakeSim();
    }
    const text = BEAVER_NOTICES[why] ?? BEAVER_NOTICES['no site'];
    showNotice(text);
    return text;
  }

  // One frame: pick under the pointer, use the tool, move the water, draw.
  function frame(dt) {
    if (PICK_TOOLS.has(state.tool) && (CURSOR_TOOLS.has(state.tool) || pointer.stroking)) {
      pick();
      if (pointer.stroking) {
        if (SCULPT_TOOLS.has(state.tool)) { terrain.applyBrush(state.tool, dt); state.groundEdited = true; }
        else if (LINE_TOOLS.has(state.tool)) { terrain.lineStep(state.tool); state.groundEdited = true; }
        else if (state.tool === 'rain') water.paintRain(dt);
        else if (state.tool === 'section') section.sample();
        else if (state.tool === 'plants') ecology.applyBrush(state.plantBrush, PLANT_KINDS.indexOf(state.plantKind), dt);
      }
    }
    if (state.waterRunning) {
      if (state.groundMode === 'longterm') {
        if (state.groundEdited && !pointer.stroking) { longTerm.groundChanged(); state.groundEdited = false; state.groundEdits++; }   // after a stroke: the routing from the top (decision 68)
        longTerm.step(1);
        // Plants over the same years, with the wetness index from this step's routing (summer state).
        renderer.compute(ecology.k.twi); ecology.grow(C.LT_DT_YEARS, C.ECO_LT_STEP_YR);
      } else {
        const cap = stepsNow(), steps = state.clockSpeed ? state.clock.take(clockRate(), dt, cap) : cap;
        if (steps > 0) {
          water.step(steps);
          const sec = steps * water.dt;
          const years = erosion.enabled ? erosion.lifeYearsFor(sec) : 0;   // the plants' and beavers' own clock, not the ground speed's
          ecology.afterWater(sec, years);
          subsurface.afterWater(sec, { spread: true });
          beaverAfterWater(sec, years);
        }
        beaverClock(dt);
        clockAfterFrame();
      }
    }
    view.render();
  }

  // After a frame's water: the speed reached (over CLOCK_METER_MS), and at 1 day/s and faster the
  // season follows the clock (decision 6).
  function clockAfterFrame() {
    const now = performance.now(), m = state.meter;
    if (!m || water.time < m.water || now - m.wall > 3 * CLOCK_METER_MS) state.meter = { wall: now, water: water.time, rate: m && now - m.wall <= 3 * CLOCK_METER_MS ? m.rate : null };   // a new clock, or after a rest: measured afresh
    else if (now - m.wall >= CLOCK_METER_MS) { m.rate = (water.time - m.water) / ((now - m.wall) / 1000); m.wall = now; m.water = water.time; }
    if (state.clockSpeed && SPEED_S_PER_S[state.clockSpeed] >= SEASON_FOLLOWS_S_PER_S) {
      const d = Math.floor(clockDate(state.clockStart, water.time).dayOfYear);
      if (d !== state.seasonDay) { setSeasonDay(d); sidebar.setParam('season', d * 12 / 365 + 0.5, false); sidebar.showText('season', MONTHS[Math.min(11, Math.floor(d * 12 / 365))]); }
    }
  }
  // Beavers' dams after a batch of water (stage 3): leakage, the yearly 2-year-flood rule on the
  // plants' and beavers' clock, and with "floods breach dams" a look at the storm's power over the crests about
  // once a second of watching (a small readback, only while water runs: never while resting).
  function beaverAfterWater(sec, years) {
    beaver.afterWater(sec);
    if (!state.beaversOn) return;   // beavers off: they stop where they are, their dams stay (and still leak)
    // The yearly rules and the colonies' years run as their storm years (Erosion.lifeYearsFor) pass whole years; their
    // probes and site list are small readbacks, so a year waits for the last to finish.
    state.beaverYears = (state.beaverYears ?? 0) + years;
    beaverYearsDue();
    const now = performance.now();
    if (beaver.floodsBreach && !state.beaverFloodBusy && now - (state.beaverFloodAt ?? 0) > BEAVER_FLOOD_LOOK_MS) {
      state.beaverFloodBusy = true; state.beaverFloodAt = now;
      guarded('floods', beaver.floodEvents()).catch(skipTimeout).finally(() => { state.beaverFloodBusy = false; });
    }
  }

  // A whole beaver year (or more) due: the yearly rules and the colonies' year.
  function beaverYearsDue() {
    if (!state.beaverBusy && beaver.yearAcc + (state.beaverYears ?? 0) >= 1) {
      const y = state.beaverYears; state.beaverYears = 0; state.beaverBusy = true;
      guarded('beavers', beaver.advance(y)).then(() => view.setLodges(beaver.lodges())).catch((e) => { if (!e?.readbackTimeout) console.error(e); }).finally(() => { state.beaverBusy = false; });
    }
  }
  // The beavers' own clock (decision 126, amending 94): while the water runs and beavers or their
  // dams are on the land, beaver years pass at state.beaverPace a minute of watching, rain or not,
  // on top of the rain's years. Not in the long term (no beavers there). It runs on while a pond is
  // still counted behind fallen dams, so the year that finds it drained to meadow comes; then it rests.
  function beaversPresent() { return beaver.colonies.some((c) => c.active) || beaver.dams.some((d) => d.standing) || beaver.stats.pondCells > 0; }
  function beaverClockOn() { return state.beaversOn && state.beaverPace > 0 && state.groundMode !== 'longterm' && beaversPresent(); }
  function beaverClock(dt) {
    if (!beaverClockOn()) return;
    state.beaverYears = (state.beaverYears ?? 0) + state.beaverPace * dt / 60;
    beaverYearsDue();
  }

  // The section profile: read back a few times a second while it is being drawn.
  function updateSection(now) {
    if (state.tool !== 'section' || state.sectionBusy) return;
    if (!pointer.stroking && state.sectionData) return;
    if (now - state.sectionAt < SECTION_READ_MS) return;
    state.sectionAt = now; state.sectionBusy = true;
    guarded('section', section.read()).then((d) => { if (d.ok) state.sectionData = d; sectionView.draw(state.sectionData, view.exaggeration.value); }).catch(skipTimeout).finally(() => { state.sectionBusy = false; });
  }

  // Scale bar and north arrow over the map view.
  // The map's furniture, or in a map look its annotations (in 3D too), on the canvas over the view.
  function drawFurniture() {
    const furniture = document.getElementById('map-furniture');
    if (!furniture || !view) return;
    const lookOn = !!state.mapLook && ['water', 'depth', 'speed', 'cutfill', 'ponds', 'edgetime', 'order'].includes(view.overlayName);
    const show = view.mode === 'plan' || lookOn;
    furniture.hidden = !show;
    if (!show) return;
    const r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (furniture.width !== Math.round(r.width * dpr) || furniture.height !== Math.round(r.height * dpr)) { furniture.width = Math.round(r.width * dpr); furniture.height = Math.round(r.height * dpr); }
    const g = furniture.getContext('2d');
    g.clearRect(0, 0, furniture.width, furniture.height);
    if (lookOn) {
      const t = performance.now();
      const drawn = drawLookAnnotations(g, furniture.width, furniture.height, { clock: false, page: true, memory: labelMemory, time: t / 1000, leafText: state.leaf?.t0 ? view.leafEased((t - state.leaf.t0) / LEAF_SCREEN_MS, LEAF_WORDS_S * 1000 / LEAF_SCREEN_MS) : null });
      state.annotationMs = performance.now() - t;
      if (drawn?.restless) finishLabels();
      return;
    }
    drawMapFurniture(g, furniture.width, furniture.height, view.mapMetresPerPixel(r.width) / dpr, dpr, view.mapLegend());
  }

  // The labels' fades run on when the page has come to rest: this canvas alone is drawn, the 3D view
  // is not. It ends by itself once no label is fading or looking for a place.
  function finishLabels() {
    if (labelsNext) return;
    labelsNext = requestAnimationFrame(() => {
      labelsNext = 0;
      if (activity?.away || !state.running) return;
      if (activity.resting) drawFurniture(); else finishLabels();
    });
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    view.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
  }
  window.addEventListener('resize', resize);

  // ---- resting and power (decision 63) -------------------------------------------------
  // The simulation runs while the water is running and not settled; the Activity draws while it
  // runs or while the view is being touched, and otherwise requests no frames at all.
  function simAwake() { return state.waterRunning && !state.sim.asleep; }
  function wakeSim() {
    const s = state.sim;
    s.asleep = false; s.passes = 0; s.recent = []; s.prev = null; s.need = SETTLED_READOUTS; s.wokeAt = performance.now();
    activity?.wake();
    showRunState();
  }
  // A readback from the GPU that may never come back (2026-12-03: one hung in a full run of the
  // checks, and the page then never rested and its numbers stood still): given up after
  // READBACK_TIMEOUT_MS, counted by name in state.readbackTimeouts, so the caller skips that
  // readout and its busy flag clears. A late answer is dropped (the race has settled).
  function guarded(name, promise) {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => {
      state.readbackTimeouts[name] = (state.readbackTimeouts[name] ?? 0) + 1;
      console.warn(`watershed: the ${name} readback took over ${READBACK_TIMEOUT_MS / 1000} s and was skipped (${state.readbackTimeouts[name]} so far)`);
      reject(Object.assign(new Error(`${name} readback timed out`), { readbackTimeout: true }));
    }, READBACK_TIMEOUT_MS); });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  }
  const skipTimeout = (e) => { if (!e?.readbackTimeout) throw e; };   // a timed-out readback is skipped; any other error still surfaces
  function rest() { state.sim.asleep = true; state.sim.restedAt = performance.now(); hud(); }
  // The spin-up of a new landscape (2026-12-02): its surface starts empty, so before the first
  // frame the water runs on the ground's seepage alone, undrawn, in batches timed on the GPU,
  // until the water on the land rises by less than RECEDING_SHARE_PER_WATER_S or the cap passes
  // (FILL_MS_GOVERNED, FILL_MS_FULL); the live loop carries on from there. Erosion is uncoupled
  // meanwhile (no ground years), and the water clock starts at 0 after it: the spin-up is setup,
  // not the user's time. The ledgers keep it, so the water balance still closes. Only on the
  // user's paths (the opening, the landscape buttons, restart), never for an opened scene file,
  // which holds its own water, nor in newLandscape itself, which the checks call.
  // One slice of the relaxed start (decision 127), sized so frames come about every RELAX_FRAME_MS.
  // At its end the governor starts again and the streams are filled if an opening asked for it.
  function relaxFrame(now, frameMs) {
    const R = state.relax ?? (state.relax = { n: RELAX_FIRST_SUBSTEPS, t0: now });
    if (frameMs !== null) R.n = frameMs < RELAX_FRAME_MS ? Math.ceil(R.n * 1.25) : Math.max(1, Math.floor(R.n * 0.75));
    if (!subsurface.relaxTick(R.n)) return;
    state.relaxed = { landscape: state.landscape, ms: now - R.t0, ...subsurface.relaxed };
    state.relax = null;
    state.stepsCap = null; state.ceiling = null; state.governFrom = performance.now() + GOVERNOR_WARMUP_MS;
    wakeSim();
    if (state.fillAfterRelax) { state.fillAfterRelax = false; guarded('fill', fillStreams()).catch(skipTimeout); }
  }
  async function fillStreams({ capMs = null } = {}) {   // capMs: another cap (probes)
    if (waterSettings.rainOn || state.groundMode === 'longterm' || state.filled?.landscape === state.landscape) return null;
    if (subsurface.relaxing) { state.fillAfterRelax = true; return null; }   // after the relaxed start's last slice (relaxFrame)
    const q = renderer.backend.device.queue, P = POWER_MODES[state.power];
    const cap = capMs ?? (P.governor ? FILL_MS_GOVERNED : FILL_MS_FULL);
    showNotice(FILL_NOTICE, cap + 1000);
    view.render(); await q.onSubmittedWorkDone();
    const wasEroding = erosion.enabled;
    if (wasEroding) erosion.setEnabled(false);
    state.filling = true;   // the live loop draws nothing and steps nothing meanwhile
    const t0 = performance.now();
    let steps = FILL_FIRST_STEPS, total = 0, prev = null, share = null, why = 'cap';
    try {
      while (performance.now() - t0 < cap) {
        const c0 = performance.now();
        water.step(steps);
        const sec = steps * water.dt;
        ecology.afterWater(sec, 0);
        subsurface.afterWater(sec);
        beaver.afterWater(sec);
        await q.onSubmittedWorkDone();
        total += steps;
        const ms = performance.now() - c0, left = cap - (performance.now() - t0);
        const r = await water.readout();
        if (prev && r.stored > 0) {
          share = (r.stored - prev.stored) / r.stored / (r.time - prev.time);
          if (Math.abs(share) < RECEDING_SHARE_PER_WATER_S) { why = 'steady'; break; }
        }
        prev = r;
        // The next chunk: about FILL_CHUNK_MS of work, and no more than the time left.
        const per = ms / steps;
        steps = Math.max(16, Math.floor(Math.min(FILL_CHUNK_MS, left) / Math.max(per, 1e-3)));
      }
    } finally {
      if (wasEroding) erosion.setEnabled(true);
      state.filling = false;
    }
    const filled = { landscape: state.landscape, steps: total, waterS: water.time, ms: performance.now() - t0, stored: prev?.stored ?? 0, share, why };
    state.filled = filled;
    water.time = 0;
    document.getElementById('notice').hidden = true;
    state.governFrom = performance.now() + GOVERNOR_WARMUP_MS;
    wakeSim();
    return filled;
  }
  // After each readout: settled when it is quiet (no rain, springs, stroke or recording) and either
  // the stored water is only receding (RECEDING_SHARE_PER_WATER_S, in water time), or almost nothing leaves the map and
  // (one readback) no water deeper than a film moves faster than SETTLED_SPEED. A failed speed test
  // doubles the readouts before the next one.
  function settleTest(r) {
    const s = state.sim;
    if (s.asleep || s.testing || state.groundMode === 'longterm' || !state.waterRunning) return;
    if (state.keepRunning || !restWhenSettled() || beaverClockOn() || subsurface.relaxing) { s.passes = 0; s.recent = []; s.prev = null; return; }   // decision 99; the beavers' clock keeps it running (decision 126)
    const quiet = !waterSettings.rainOn && !state.springMarkers.length && !pointer.stroking && !state.recorder && !state.orbiting;
    if (!quiet || r.startedAt <= s.wokeAt) { s.passes = 0; s.recent = []; s.prev = null; return; }
    // Receding: the stored water changes slowly, over the last RECEDING_SPAN_WATER_S of water time.
    const prev = s.prev; s.prev = r;
    if (prev && r.stored > 0) {
      const dt = r.time - prev.time;
      if (!(dt > 0)) return;   // no water time passed between the readouts: nothing to judge
      const recent = (s.recent ??= []);
      recent.push({ time: r.time, stored: r.stored });
      while (recent.length > 2 && r.time - recent[1].time >= RECEDING_SPAN_WATER_S) recent.shift();
      const first = recent[0], span = r.time - first.time;
      const share = span > 0 ? Math.abs(r.stored - first.stored) / r.stored / span : Infinity;
      s.lastShare = share; s.lastSpan = span;
      if (span >= RECEDING_SPAN_WATER_S && share < RECEDING_SHARE_PER_WATER_S) { s.restedBy = 'receding'; rest(); return; }
      // Still filling (water seeping up from the ground into dry streams and hollows): not settled.
      if (r.stored > first.stored && (span < RECEDING_SPAN_WATER_S || share >= RECEDING_SHARE_PER_WATER_S)) { s.passes = 0; return; }
    }
    if (r.discharge.total >= SETTLED_OUTFLOW_M3_PER_S) { s.passes = 0; return; }
    if (++s.passes < s.need) return;
    // Dry only once the ground's seepage has been measured and is nil: a new landscape's surface
    // starts empty, and the ground's first hand-off comes a step (SUB_STEP_S) in, so the first
    // readouts saw a dry land and rested before any stream had started (2026-12-02).
    if (!(r.stored > 0)) { if (!r.seepingKnown || r.seeping > 0) { s.passes = 0; return; } s.restedBy = 'dry'; rest(); return; }
    s.testing = true;
    const woke = s.wokeAt;
    guarded('speed', Promise.all([water.readDepth(), water.readVelocity()])).then(([d, v]) => {
      if (s.wokeAt !== woke) return;
      let fastest = 0;
      for (let k = 0; k < d.length; k++) if (d[k] > SETTLED_DEPTH_M) { const sp = Math.hypot(v[2 * k], v[2 * k + 1]); if (sp > fastest) fastest = sp; }
      s.lastSpeed = fastest;
      if (fastest < SETTLED_SPEED_M_PER_S) { s.restedBy = 'still'; rest(); } else { s.passes = 0; s.need = Math.min(s.need * 2, 32); }
    }).catch(() => {}).finally(() => { s.testing = false; });
  }
  // Balanced and saver: cut the water steps per frame while frames take longer than GOVERNOR_FPS
  // allows, and give them back when there is room.
  // Full power: only when frames are being missed (FULL_SLOW_MS over FULL_WINDOW_MS), so only a grid too big for the
  // frame budget (2048 on this workstation) runs fewer steps; a step comes back after a few seconds
  // at the display's rate. (The display's refresh caps the frame interval from below, so it cannot
  // say how much room there is; the GPU's timestamps per frame are not reliable enough to use.)
  function governor() {
    if (performance.now() < (state.governFrom ?? 0)) { state.window = []; return; }
    const P = POWER_MODES[state.power];
    const want = stepsWanted(), cur = Math.min(state.stepsCap ?? want, want, P.steps ?? Infinity);
    if (P.governor) {
      const target = 1000 / GOVERNOR_FPS;
      if (state.frameMs > target * 1.2 && cur > 1) state.stepsCap = Math.max(1, Math.floor(cur * 0.75));
      else if (state.frameMs < target * 0.8 && state.stepsCap !== null) state.stepsCap = state.stepsCap + 1 >= want ? null : state.stepsCap + 1;
      return;
    }
    // Full power reads the mean interval over the last FULL_WINDOW_MS (decision 84), not a running
    // mean of about 20 frames: the display paces the frames, so the mean sits just above its
    // interval, and two stray slow frames close together pushed that over the threshold.
    const now = performance.now(), win = state.window;
    while (win.length && win[0][0] < now - FULL_WINDOW_MS) win.shift();
    if (!win.length || now - win[0][0] < FULL_WINDOW_MS * 0.75) return;   // too little since the last change to judge
    const mean = win.reduce((a, f) => a + f[1], 0) / win.length;
    if (mean > FULL_SLOW_MS && cur > 1) {
      // Missing frames just after steps were given back: back to the count before, and leave the new one alone a while.
      if (state.restoredTo === cur) { state.stepsCap = state.restoredFrom ?? cur - 1; state.ceiling = cur; state.ceilingUntil = now + FULL_CEILING_MS; }
      else state.stepsCap = Math.max(1, Math.floor(cur * 0.75));
      state.fullOk = 0; state.restoredTo = null; state.window = [];   // the next reading at the new step count
    } else if (state.stepsCap !== null) {
      // Steps back while frames are not being missed (the mean interval within FULL_SLOW_MS):
      // FULL_CLIMB times at once, tried, and undone if the new count misses frames (above). The
      // display paces the frames, so their interval cannot tell room from none; trying can. The
      // GPU's timestamps (state.gpuMs) read 0.1-0.2 ms a frame at 15 steps, where the steps alone
      // take about 3 ms (0.2 ms each at 1024), so they are no guide.
      // By the GPU's work a frame: the display paces the frames, so their interval cannot tell room
      // from none, and trying counts to see (tried first) costs a stretch of slow frames each time
      // (check 59 at 2048 read 46-54 frames/s mid-try).
      const work = state.workMs, room = Number.isFinite(work) && work > 0 && work < FULL_WORK_ROOM_MS;
      if (!room) { state.fullOk = 0; return; }
      if (++state.fullOk < FULL_CLIMB_READOUTS) return;
      state.fullOk = 0;
      let next = Math.max(state.stepsCap + 1, Math.floor(state.stepsCap * Math.min(FULL_CLIMB, FULL_WORK_ROOM_MS / work)));
      if (state.ceiling !== null && now < state.ceilingUntil) { next = Math.min(next, state.ceiling - 1); if (next <= state.stepsCap) return; }
      state.restoredFrom = state.stepsCap; state.stepsCap = next >= want ? null : next; state.restoredTo = next; state.window = [];
    }
  }
  // A frame far over its budget cuts the water steps at once, in proportion, without waiting for
  // the readout (which waits behind the same slow GPU work) or the frame-time average to catch up.
  function slowFrame(ms) {
    if (performance.now() < (state.governFrom ?? 0) || state.sim.asleep || !state.waterRunning) return;
    const P = POWER_MODES[state.power], budget = P.governor ? 1000 / GOVERNOR_FPS : FULL_SLOW_MS;
    if (state.slowHold > 0) { state.slowHold--; return; }   // frames queued before the last cut still run at the old steps
    if (ms < SLOW_FRAME_FACTOR * budget) { state.slowFrames = 0; return; }
    if (++state.slowFrames < SLOW_FRAMES_IN_A_ROW) return;   // one slow frame (a shader compiling) is not a GPU that cannot keep up
    state.slowFrames = 0;
    const want = stepsWanted(), cur = Math.min(state.stepsCap ?? want, want, P.steps ?? Infinity);
    if (cur > 1) { state.stepsCap = Math.max(1, Math.floor(cur * budget / ms)); state.slowHold = SLOW_FRAME_HOLD_FRAMES; }
  }
  function firstRain() { return state.firstRainUntil > performance.now() && waterSettings.rainOn && POWER_MODES[state.power].governor; }
  function stepsWanted() {
    const boost = firstRain() ? FIRST_RAIN_BOOST : 1;
    if (!state.clockSpeed) return state.waterSteps * boost;
    // A speed step: the steps that make up a frame's share at the frame rate reached.
    const frameS = Math.min(1 / 20, Math.max(1 / 120, (state.frameMs || 1000 / 60) / 1000));
    return Math.min(CLOCK_MAX_STEPS, Math.max(1, Math.ceil(SPEED_S_PER_S[state.clockSpeed] * boost * frameS / C.WATER_DT_S)));
  }
  function clockRate() { return state.clockSpeed ? SPEED_S_PER_S[state.clockSpeed] * (firstRain() ? FIRST_RAIN_BOOST : 1) : null; }
  // The speed step: a key of SPEED_S_PER_S, or null (the slider's steps a frame).
  function setClockSpeed(key) {
    if (key !== null && !SPEED_S_PER_S[key]) throw new Error(`unknown clock speed "${key}"`);
    state.clockSpeed = key; state.clock ??= new StepClock(C.WATER_DT_S); state.clock.reset(); state.meter = null;
    if (key) sidebar.show('clockSpeed', key);
    else for (const b of document.querySelectorAll('[data-group="clockSpeed"] button')) b.classList.remove('tg-on');
    // The governor's cap is kept: what the graphics card can do does not change with the speed asked
    // (open item 40: let go, 1 week/s asked 512 steps a frame, ran 60-70 ms frames, and was cut to 15).
    showSpeed();
  }
  function stepsNow() { const P = POWER_MODES[state.power]; return Math.max(1, Math.min(stepsWanted(), state.stepsCap ?? Infinity, P.steps ?? Infinity)); }
  // Trees on or off by choice (remembered); turning them on measures what they cost a frame here,
  // drawn twice in a batch with and without them, and says so under the toggle (phones have no
  // tooltips; the frame-rate readout cannot show it under a 30 frames/s cap).
  async function setTrees(on) {
    state.treesChoice = on;
    try { localStorage.setItem('watershed-trees', on ? 'on' : 'off'); } catch { /* storage blocked */ }
    applyPower();
    sidebar.showText('trees', on ? 'measuring what the trees cost…' : '');
    if (!on) return;
    const r = await treesCost();
    sidebar.showText('trees', r === null ? 'trees on, but none in view from here (they are drawn within about 2 km of the camera in 3D)'
      : `trees on, about ${r.extra.toFixed(1)} ms more a frame here (${r.withMs.toFixed(1)} ms with, ${r.withoutMs.toFixed(1)} without)${state.power !== 'full' ? `, out of ${Math.round(1000 / GOVERNOR_FPS)} ms a frame at ${GOVERNOR_FPS} frames/s` : ''}`);
  }
  async function treesCost(frames = TREES_COST_FRAMES) {
    if (view.mode !== 'orbit') return null;
    const q = renderer.backend.device.queue;
    const time = async () => { await q.onSubmittedWorkDone(); const t0 = performance.now(); for (let k = 0; k < frames; k++) view.render(); await q.onSubmittedWorkDone(); return (performance.now() - t0) / frames; };
    await time();   // warm up: the first frames with trees compile their shaders
    const withMs = await time();
    if (!view.plants?.group.visible && !view.grass?.mesh.visible) return null;
    view.plantsDrawn = false; const withoutMs = await time(); view.plantsDrawn = true;
    return { withMs, withoutMs, extra: Math.max(0, withMs - withoutMs) };
  }
  function applyPower() {
    const P = POWER_MODES[state.power];
    document.querySelector('[data-action="restSettled"]')?.classList.toggle('tg-on', restWhenSettled());
    activity.fpsCap = state.onBattery ? (P.batteryFpsCap || P.fpsCap) : P.fpsCap;
    // Drawn trees and grass: off on phones (unless full power) and in saver, unless chosen (decision 72).
    view.plantsDrawn = state.treesChoice ?? (P.trees && !(state.device.compact && state.power !== 'full'));
    document.querySelector('[data-action="trees"]')?.classList.toggle('tg-on', view.plantsDrawn !== false);
    state.stepsCap = null; state.ceiling = null; state.restoredTo = null;   // each mode starts with the steps it asks for; the governor trims from there
    sidebar.show('power', state.power);
    if (state.gridCap < C.DEFAULT_GRID_SIZE && sidebar.param('grid') > state.gridCap) sidebar.setParam('grid', SMALL_GRID, false);   // say what the hills button will make
    activity.wake();
  }
  // Power mode: full, balanced or saver. A change of grid cap makes the landscape again at the new size.
  async function setPower(mode) {
    if (!POWER_MODES[mode]) throw new Error(`unknown power mode "${mode}"`);
    state.power = mode;
    try { localStorage.setItem('watershed-power', mode); } catch { /* storage blocked */ }
    applyPower();
    setClockSpeed(POWER_MODES[mode].speed);   // each mode starts at its speed step
    const cap = gridCap(state.device, mode, state.gridOverride);
    if (cap === state.gridCap) return;
    state.gridCap = cap;
    const L = state.landscape, full = L?.meta?.downsampled?.from ?? L?.askedSize ?? L?.size;
    if (L && L.kind !== 'heights' && (L.size > cap || (L.size < full && L.size < cap))) await restart();
  }
  activity = new Activity({ canvas, frame: loop, busy: () => !state.filling && state.running && (simAwake() || !!subsurface?.relaxing || pointer.stroking || !!state.recorder || !!state.orbiting || !!state.leafAnim) });
  // Anything done outside the canvas (sidebar, keys) may change the simulation; on the canvas, a
  // camera drag or a hover only needs drawing (a tool stroke wakes the simulation itself).
  for (const type of ['pointerdown', 'keydown', 'input', 'change', 'click']) {
    document.addEventListener(type, (e) => {
      if (type === 'keydown') state.restingAtKey = state.waterRunning && state.sim.asleep;   // before this wakes it: space then runs, not pauses (decision 99)
      if (e.target === canvas) activity.wake(); else wakeSim();
    }, { capture: true, passive: true });
  }
  for (const type of ['pointermove', 'wheel']) canvas.addEventListener(type, () => activity.wake(), { passive: true });
  // A hidden tab lets the page rest again once it settles (decision 99); hidden, it draws nothing anyway.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') state.keepRunning = false; });
  navigator.getBattery?.().then((b) => { const upd = () => { state.onBattery = !b.charging; applyPower(); }; upd(); b.addEventListener('chargingchange', upd); }).catch(() => {});
  // The first landscape: if it does not fit in the graphics memory, try FALLBACK_GRID cells.
  async function firstLandscape(opts) {
    const dev = renderer.backend.device;
    dev.pushErrorScope('out-of-memory');
    let err = null;
    try { await newLandscape(opts); } catch (e) { err = e; }
    const oom = await dev.popErrorScope().catch(() => null);
    const memory = oom || (err && /memory|alloc|buffer/i.test(String(err.message || err)));
    if (!err && !oom) return;
    if (!memory || state.gridCap <= FALLBACK_GRID) throw err ?? new Error(oom.message);
    state.fellBack = String(oom?.message ?? err?.message ?? err);
    console.warn(`the first landscape did not fit (${state.fellBack}); trying ${FALLBACK_GRID} cells`);
    state.gridCap = FALLBACK_GRID;
    await newLandscape(opts);
  }

  // The app opens on Doyles River, its plants from NLCD, in July (decision 61); the hills button then
  // gives grown seed 2. index.html?scene=scenes/<name>/scene.json opens another scene instead;
  // index.html?start=noise opens the noise generator's hills (the checks start there, so they
  // measure the generator, not a shipped landscape).
  const query = new URLSearchParams(location.search), startScene = query.get('scene');
  if (startScene) await firstLandscape({ kind: 'scene', scene: startScene, relax: 'frames' });
  else if (query.get('start') === 'noise') { await firstLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size: C.DEFAULT_GRID_SIZE }); sidebar.setParam('seed', C.DEFAULT_SEED, false); }
  else { await firstLandscape({ kind: 'scene', scene: SCENES.doyles, relax: 'frames' }); sidebar.show('start', 'doyles'); sidebar.setParam('seed', C.START_GROWN_SEED, false); }
  applyPower();
  setClockSpeed(POWER_MODES[state.power].speed);   // the mode's speed step (stage 4 part 4)
  resize();
  // An adapter that does not say what it is: time the first frames at 1024 (water step and draw,
  // waited for on the GPU); too slow, and the landscape is made again at 512.
  if (state.device.unknown && state.power === 'balanced' && !gridOverride && terrain.size > SMALL_GRID) {
    const q = renderer.backend.device.queue;
    frame(1 / 60); await q.onSubmittedWorkDone();   // warm-up (pipelines)
    const t0 = performance.now();
    for (let k = 0; k < 10; k++) frame(1 / 60);   // in one batch: per-frame waits would time the round trip, not the work
    await q.onSubmittedWorkDone();
    state.device.firstFrameMs = (performance.now() - t0) / 10;
    if (state.device.firstFrameMs > UNKNOWN_FRAME_MS) { state.device.lowPower = true; state.gridCap = gridCap(state.device, state.power, null); await restart(); }
  }
  setBrush({ radius: C.BRUSH_DEFAULT_RADIUS_M, strength: C.BRUSH_DEFAULT_STRENGTH });
  sidebar.setParam('exaggeration', DEFAULT_VERTICAL_EXAGGERATION, false);
  sidebar.setParam('waterSteps', state.waterSteps, false);
  sidebar.setParam('beaverPace', state.beaverPace, false);
  sidebar.setParam('morph', erosionSettings.morph, false);
  sidebar.setParam('annualRain', erosionSettings.annualRainMm, false);
  showSpeed();
  setTool('look');
  setView('orbit');

  function hud() {
    showSpeed();
    const L = (terrain.extent / 1000).toFixed(0), r = state.readout, lt = state.groundMode === 'longterm';
    const lines = [
      `<span class="hv">${state.landscape.title}</span>, ${terrain.size} x ${terrain.size} cells of ${terrain.cellSize} m, ${L} km across`,
      `tool <span class="hv">${state.tool}</span>   view <span class="hv">${view.mode === 'plan' ? 'map' : '3D'}</span>   rain <span class="hv">${waterSettings.rainOn ? `${waterSettings.rainMmPerH} mm/h` : 'off'}</span>`,
      CLOCK_LINE(clockDate(state.clockStart, water.time).text, tripTime(water.time), !state.waterRunning),
      lt
        ? `long term <span class="hv">${Math.round(longTerm.years).toLocaleString()}</span> years of average weather (${erosionSettings.annualRainMm} mm of rain a year), ${C.LT_DT_YEARS} years a step`
        : erosion.enabled ? RAIN_FALLEN_LINE(Math.round(erosion.rainM * 1000).toLocaleString()) : 'erosion off',
      ...(!lt && erosion.enabled && erosion.morphFactor > 1 ? [STORM_COUNTS(erosion.morphFactor)] : []),
    ];
    const cm = (v) => (v >= 1 ? `${v.toFixed(1)} m` : `${(v * 100).toFixed(0)} cm`);
    // A speed step the graphics card cannot keep up with: what is reached.
    const asked = clockRate(), reached = state.meter?.rate;
    if (asked && reached !== null && reached !== undefined && state.waterRunning && !state.sim.asleep && state.groundMode !== 'longterm' && reached < SPEED_SHORT_SHARE * asked) lines.push(CLOCK_SHORT_LINE(speedText(asked), speedText(reached)));
    if (view.overlayName === 'edgetime') {
      const st = state.reading.stats;
      lines.push(st && reading.hasTimes ? READING_LINE(tripTime(st.half), tripTime(st.farthest)) + (st.noWayOut >= 0.001 ? READING_NO_WAY_LINE(`${(100 * st.noWayOut).toFixed(1)} %`) : '') : water.sinceDepthSet < LEAF_KNOWN_AFTER_S ? CARD_UNKNOWN : READING_WAIT_LINE);
    }
    if (view.overlayName === 'cutfill' && state.cutFillScale) lines.push(state.mapLook ? READOUT_CUTFILL_LOOK(cm(state.cutFillScale), cm(state.fillScale)) : `cut / fill at full colour for <span class="hv">${cm(state.cutFillScale)}</span> worn away (pink) and <span class="hv">${cm(state.fillScale)}</span> laid down (green)`);
    if (!lt && (beaver.dams.some((d) => d.standing) || beaver.colonies.some((c) => c.active) || beaver.stats.meadowCells)) {
      const ha = (cells) => (cells * terrain.cellSize ** 2 / 1e4).toFixed(1);
      lines.push(`beavers <span class="hv">${beaver.colonies.filter((c) => c.active).length}</span> families, <span class="hv">${beaver.dams.filter((d) => d.standing).length}</span> dams, ponds <span class="hv">${ha(beaver.stats.pondCells)}</span> ha, meadows they left <span class="hv">${ha(beaver.stats.meadowCells)}</span> ha`);
    }
    if (r && !lt) {
      lines.push(`flowing out at the edges <span class="hv">${r.discharge.total.toFixed(2)}</span> m&sup3;/s`);
      lines.push(`water on the land <span class="hv">${Math.round(r.stored).toLocaleString()}</span> m&sup3;`);
      lines.push(`seeping up from the ground <span class="hv">${(r.seeping ?? 0).toFixed(2)}</span> m&sup3;/s`);
      if (r.seepingDeep !== undefined) lines.push(DEEP_LINE((r.seepingDeep ?? 0).toFixed(2)));
    }
    // Frames per second as drawn (the display's refresh caps it, 60 at most on a 60 Hz screen), and
    // the GPU's own time per frame from timestamp queries: the cost of a frame.
    const power = `power <span class="hv">${state.power}</span>${terrain.size < (state.landscape.downsampled?.from ?? state.landscape.askedSize ?? terrain.size) ? ' (coarser cells)' : ''}${state.stepsCap !== null && stepsNow() < stepsWanted() ? `, water slowed to ${stepsNow()} steps a frame` : ''}`;
    lines.push(state.sim.asleep && state.waterRunning
      ? `${state.sim.restedBy === 'dry' ? RESTING_DRY_LINE : RESTING_LINE} &middot; ${power}`
      : `<span class="hv">${Math.round(1000 / Math.max(state.frameMs, 1e-3))}</span> frames/s${state.gpuMs > 0 ? `, GPU <span class="hv">${state.gpuMs.toFixed(1)}</span> ms a frame` : ''} &middot; ${power}`);
    const one = lt
      ? [`<span class="hv">${Math.round(longTerm.years).toLocaleString()}</span> yr`, 'long term']
      : [`<span class="hv">${clockDate(state.clockStart, water.time).text}</span>`, waterSettings.rainOn ? `rain ${waterSettings.rainMmPerH} mm/h` : 'dry', r ? `<span class="hv">${r.discharge.total.toFixed(1)}</span> m&sup3;/s out` : null, erosion.enabled ? `${Math.round(erosion.rainM * 1000).toLocaleString()} mm fallen` : null];
    if (!lt && erosion.enabled && erosion.morphFactor > 1) one.push(STORM_COUNTS(erosion.morphFactor));
    if (!state.waterRunning) one.push('paused');
    else if (state.sim.asleep) one.push('resting');
    sidebar.setHud(lines, one.filter(Boolean).join(' &middot; '));
    showRunState();
    sidebar.setHelpVisible(!state.waterRunning && !state.helpHidden);
  }

  // One frame of the page, run by the Activity while something is happening (decision 63).
  function loop(now, chained) {
    if (state.filling) { state.last = now; return; }   // the spin-up has the GPU (fillStreams)
    let dt = (now - state.last) / 1000;
    state.last = now;
    // After a rest: one frame's step, and the frame time not averaged. A frame that follows the
    // last with no rest counts however long it took: frames over 0.25 s were once skipped, so the
    // governor never saw a GPU that could not keep up (the first rain's extra steps froze the page).
    const frameMs = dt * 1000;
    const relaxing = !!subsurface.relaxing;
    if (!chained) dt = 1 / 60;
    else if (!relaxing) {   // the relaxing frames are slow on purpose: not for the governor's mean
      state.frameMs = state.frameMs * 0.95 + Math.min(frameMs, FRAME_MS_MAX) * 0.05; state.window.push([now, frameMs]); if (state.window.length > 600) state.window.shift();
      if (dt > 0.25) dt = 1 / 60;   // the tools' step stays one frame's
      slowFrame(frameMs);
    }
    if (state.running && relaxing) relaxFrame(now, chained ? frameMs : null);
    if (state.running) {
      const awake = simAwake() && !relaxing;   // the water waits for the ground's relaxed start
      if (awake || pointer.stroking) frame(dt);   // a stroke uses its tool even with the water paused
      else { if (CURSOR_TOOLS.has(state.tool)) pick(); view.render(); }
      updateSection(now);
      view.tickCutFill(groundYearsNow());   // cut and fill over a moving window, when one is on
      if (view.overlayName === 'cutfill' && !state.cutFillBusy && now - state.cutFillAt > CUTFILL_SCALE_MS) {
        state.cutFillAt = now; state.cutFillBusy = true;
        guarded('cutfill', updateCutFillScale()).catch(skipTimeout).finally(() => { state.cutFillBusy = false; });
      }
      const R = state.reading;
      if (!R.busy) {
        const wantTimesNow = () => view.overlayName === 'edgetime', wantNetworkNow = () => view.overlayName === 'order' || (state.streams && view.mode === 'plan');
        const wantTimes = wantTimesNow(), wantNetwork = wantNetworkNow();
        const groundChanged = R.edits !== state.groundEdits || R.open !== JSON.stringify(terrain.openEdges)
          || (awake && (erosionSettings.on || state.groundMode === 'longterm') && now - R.groundAt > READING_GROUND_REFRESH_MS);
        const times = wantTimes && water.sinceDepthSet >= LEAF_KNOWN_AFTER_S && (R.force || ((awake || !reading.hasTimes) && now - R.at > READING_REFRESH_MS));
        if (times || (wantNetwork && (!reading.hasOrder || groundChanged))) {
          R.at = now; R.busy = true; R.force = false;
          updateReading({ times, wanted: times ? wantTimesNow : wantNetworkNow }).catch(skipTimeout).catch((e) => console.error(`watershed: the time to the edge failed: ${e.message || e}`)).finally(() => { R.busy = false; R.at = performance.now(); });
        }
      }
      drawFurniture();
      state.gpuFrames++;
      if (awake && now - state.readoutAt > READOUT_INTERVAL_MS && !state.readoutBusy) {
        state.readoutAt = now; state.readoutBusy = true;
        const startedAt = performance.now();
        guarded('readout', Promise.all([water.readout(), subsurface.readout()])).then(([r, u]) => {
          // Water coming out of the ground (return flow and base flow), as a rate between readouts.
          // A readout under way when the ground was reset or started again is dropped, so the rate
          // always spans one run of the ground's clock.
          const p = state.underReadout?.start === u.start ? state.underReadout : null;
          r.seeping = p && u.time > p.time && u.returned >= p.returned ? (u.returned - p.returned) / (u.time - p.time) : (p ? state.readout?.seeping ?? 0 : 0);
          if (u.deepReturned !== undefined) r.seepingDeep = p?.deepReturned !== undefined && u.time > p.time && u.deepReturned >= p.deepReturned ? (u.deepReturned - p.deepReturned) / (u.time - p.time) : (p ? state.readout?.seepingDeep ?? 0 : 0);   // of it, from the groundwater zone (decision 123)
          r.seepingKnown = !!p && u.time > p.time && u.handed > p.handed;   // measured across at least one of the ground's hand-offs to the surface
          if (!u.stale) state.underReadout = u;
          r.startedAt = startedAt; state.readout = r; settleTest(r); governor();
        }).catch(skipTimeout).finally(() => { state.readoutBusy = false; });
        // The GPU's work a frame, for the governor: from the end of this frame's submissions to the
        // queue's done (the queries below read a fraction of it: 0.1-0.2 ms at 15 steps, where the
        // steps alone take about 3 ms, decision 115).
        if (!state.workBusy) { state.workBusy = true; const t = performance.now(); renderer.backend.device.queue.onSubmittedWorkDone().then(() => { state.workMs = performance.now() - t; }).finally(() => { state.workBusy = false; }); }
        // GPU time: the queries hold the total since the last resolve, so divide by the frames since.
        if (!state.gpuBusy) {
          const frames = state.gpuFrames; state.gpuFrames = 0; state.gpuBusy = true;
          guarded('timestamps', Promise.all([renderer.resolveTimestampsAsync('render'), renderer.resolveTimestampsAsync('compute')]))
            .then(([r, c]) => { if (frames > 0 && Number.isFinite(r + c)) state.gpuMs = (r + c) / frames; })
            .catch(() => {}).finally(() => { state.gpuBusy = false; });
        }
      }
      if (state.leafAnim) {
        const f = Math.min(1, (now - state.leafAnim.t0) / LEAF_SCREEN_MS);
        view.setLeafProgress(f);
        if (f >= 1) { state.leafAnim = null; leafNotice(); }
      }
      hud();
    }
  }
  if (query.get('start') !== 'noise') await fillStreams();   // not for the checks' noise opening
  activity.started = true;
  activity.wake();

  // Hooks for the headless checks. Not used by the page itself.
  window.watershed = {
    renderer, view, sectionView, adapterInfo, constants: C, guide,
    get terrain() { return terrain; },
    get water() { return water; },
    get erosion() { return erosion; },
    get longTerm() { return longTerm; },
    get section() { return section; },
    profileAt, followDownstream, hideProfile, get profile() { return state.profile; },
    get ecology() { return ecology; },
    get subsurface() { return subsurface; },
    // checks: the next newLandscape builds (or drops) the groundwater zone; opts (fits, decision 127): m (mgw, m) and cPerH (C, 1/h)
    setGroundwater(on, { m = C.GROUNDWATER_M_M, cPerH = C.GROUNDWATER_C_PER_H, pattern = C.GROUNDWATER_PATTERN, dcM = C.GROUNDWATER_LEAK_DC_M } = {}) {
      if (!(m > 0) || !(cPerH > 0)) throw new Error(`the zone's mgw and C must be above 0, not ${m} m and ${cPerH} /h`);
      if (!['none', 'ramp', 'index'].includes(pattern) || !(dcM > 0)) throw new Error(`the layer's drainage pattern must be none, ramp or index, with Dc above 0, not ${pattern} and ${dcM} m`);
      state.groundwater = !!on; state.groundwaterOpts = { m, cPerH, pattern, dcM };
    },
    get beaver() { return beaver; },
    get channel() { return channel; },
    get state() { return state; },
    get sidebar() { return sidebar; },
    pointer, newLandscape, setTool, setView, setBrush, setRain, setWaterRunning, setWalls, setGroundMode, setSeasonDay, frame, undo,
    get readbackTimeouts() { return state.readbackTimeouts; },
    dropLeafAt, get leaf() { return state.leaf; },
    updateReading, setStreams, spunKey, get spun() { return state.spun; }, get reading() { return reading; }, get readingState() { return state.reading; },
    cardAt, cardAtScreen, cardLines, hideCard, get card() { return state.card; }, get names() { return state.names; },
    activity, setPower, setTrees, setMapLook, updateCutFillScale, groundYearsNow, setFlowCallout, drawLookAnnotations, lookProjector, labelMemory, wakeSim, fillStreams, setRestWhenSettled, restWhenSettled: () => restWhenSettled(), stepsNow, firstRain, setDrawer, showValueAt, releaseAt, beaverClockOn, beaverNotices: BEAVER_NOTICES, drawFurniture: () => drawFurniture(), hud: () => hud(),
    sceneFiles, openScene, makeZip, readZip, saveImage, updateCutFillScale, contourInterval: () => contourInterval(), orbitVideo: () => orbitVideo(),
    pause() { state.running = false; },
    resume() { state.running = true; },
  };
}

// The page without WebGPU (decision 64): the editor's controls are hidden, and a message says what
// the browser needs, over a still of Doyles River. The reason is kept for the checks.
const NO_GPU_WHY = {
  none: 'This browser does not offer WebGPU.',
  adapter: 'This browser offers WebGPU, but found no graphics card it can use.',
  device: 'This browser offers WebGPU, but could not start the graphics card.',
  webgl: 'This browser offers only the older WebGL, which cannot run the simulation.',
};
function showNoGpu(reason, detail = '') {
  document.body.classList.add('nogpu');
  const el = document.getElementById('nogpu');
  el.hidden = false;
  document.getElementById('nogpu-why').textContent = NO_GPU_WHY[reason] ?? NO_GPU_WHY.none;
  window.watershedNoGpu = reason + (detail ? `: ${detail}` : '');
  return 'nogpu';
}

start().then((r) => { if (r !== 'nogpu') window.watershedReady = true; }, (err) => {
  console.error(err);
  window.watershedError = String(err?.stack || err);
  const el = document.getElementById('fatal');
  if (el) { el.hidden = false; el.textContent = String(err?.message || err); }
});
