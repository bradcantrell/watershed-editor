// Draws the terrain straight from the model's height buffer: the vertex
// shader reads each vertex's height and neighbours from GPU storage, so
// nothing is copied to the CPU. Also owns the cameras (3D orbit and plan).

import {
  Scene, Color, Mesh, BufferGeometry, BufferAttribute, MeshBasicNodeMaterial,
  PerspectiveCamera, OrthographicCamera, Vector2, Vector3, Raycaster, RenderTarget, MOUSE, TOUCH, Group, CylinderGeometry, SphereGeometry, LinearSRGBColorSpace,
  InstancedBufferGeometry, InstancedInterleavedBuffer, DoubleSide, InterleavedBufferAttribute, Float32BufferAttribute,
} from 'three';
import {
  int, float, vec3, uniform, varying, normalize, dot, max, min, mix, smoothstep, clamp, abs, select, Fn, log2,
  vertexIndex, cameraPosition, exp, fract, fwidth, sqrt, pow, reflect, sin, floor, vec2, vec4, mx_noise_float, If,
  attribute, cameraProjectionMatrix, cameraViewMatrix, instancedArray, instanceIndex, positionWorld, normalWorld,
} from 'three/tsl';
import { PIPES } from '../model/pipes.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { READING_NO_WAY_OUT, STREAM_FLOW_MIN_M3_PER_S, STREAM_FLOW_MAX_M3_PER_S, STREAM_MAX_CELLS } from '../model/reading.js';
import { Grass } from './grass.js';
import { Plants, coverColour, mottle, legendEntries, BARE_EARTH, ROCK as ROCK_COLOUR, LITTER, NEAR_M as TREE_NEAR_M, CANOPY_SHADE, MIDSUMMER_DAY, SUMMER, COMMUNITY_NAMES } from './plants.js';

// View settings (not physics). All chosen.
export const DEFAULT_VERTICAL_EXAGGERATION = 2;  // x; chosen so 10 km of gentle relief reads in 3D
const SUN_DIRECTION = new Vector3(-1, 1.414, -1).normalize(); // toward the sun: from the north-west, 45 degrees up (map hillshade convention)
const AMBIENT = 0.30;                    // fraction of full light in shadow; chosen
// Ground cover until stage 2 brings real vegetation: a proxy from slope, soil and wetness, in the
// colours of the forested Blue Ridge seen from the air in summer (all chosen). A later option is
// the National Land Cover Database (NLCD) for real scenes (DECISIONS.md 30).
const FOREST = [0.18, 0.34, 0.21];       // deep blue-green       // closed broadleaf forest on soil-covered slopes
const MEADOW = [0.66, 0.66, 0.44];       // lighter and yellower       // gentle valley floors and fields
const ROCK = [0.64, 0.60, 0.54];         // warm grey         // exposed rock: thin soil or steep
const BARE = [0.58, 0.47, 0.34];         // ground freshly worn away or laid down
const MEADOW_SLOPE = [0.02, 0.2];        // m/m; meadow below the first, forest above the second
const ROCK_SLOPE = [0.9, 1.4];           // m/m; rock grows in over this slope range
const XERIC = [0.36, 0.44, 0.24];       // south-facing slopes: drier oak-pine, more olive (as on Blue Ridge slopes)       // m; rock shows as soil thins from the first to the second
const BARE_CHANGE_M = [0.05, 0.6];       // m; ground changed this much shows bare
const AO_RADIUS_CELLS = 6;               // cells; scale of the curvature that darkens hollows; chosen
const AO_STRENGTH = 8;                   // per (1/m) of curvature; chosen
const HAZE_BEYOND_TARGET_M = 1000;      // m (drawn); haze starts this far beyond the point the camera looks at (what you look at stays clear, whatever the zoom; open item 1); chosen
const HAZE_DISTANCE_M = 12000;           // m; aerial haze reaches 63 % at this distance (drawn heights); chosen
// Close views (open item 4): haze starts nearer and thickens with the view's own scale, so the far
// slope behind a close-up reads as distance; from HAZE_DISTANCE_M / HAZE_CLOSE_SCALE (8 km) out,
// as in the overview, nothing changes.
const HAZE_BEYOND_SHARE = 0.1;          // haze starts at most this share of the camera's distance beyond its target; chosen
const HAZE_CLOSE_SCALE = 1.5;            // the 63 % haze distance is at most this many times the camera's distance to its target; chosen
const HAZE_CLOSE_MIN_M = 1200;          // m (drawn); but never shorter than this; chosen
const HAZE_MAX = 0.42;                   // most haze; chosen
const HAZE_COLOUR = [0.66, 0.70, 0.76];  // pale sky-blue aerial haze; chosen
const MAP_PAPER = [0.95, 0.93, 0.87];    // the map view's ground is mixed toward a paper tone, to read as a printed topographic sheet; chosen
const MAP_PAPER_MIX = 0.62;              // chosen
// Cut and fill: a stepped diverging ramp after ColorBrewer PiYG (Brewer 2003), pale to strong, each
// step darker so it reads in greyscale too; the strongest cut is the flume's pink, #ff2e93.
const CUT_STEPS = [[0.97, 0.80, 0.89], [0.93, 0.55, 0.75], [1.0, 0.18, 0.58], [0.66, 0.02, 0.36]];
const FILL_STEPS = [[0.85, 0.94, 0.75], [0.62, 0.84, 0.45], [0.36, 0.67, 0.22], [0.17, 0.45, 0.12]];
const CUTFILL_STEP_AT = [0.35, 0.45, 0.6, 0.82];   // fractions of full scale where each step is fully on; below the first, neutral grey; chosen
const CUTFILL_FIRST_FADE = 0.15;                  // the palest step fades in from this fraction (soft, not outlined); chosen
const CUTFILL_NEUTRAL = [0.80, 0.80, 0.78];      // light grey ground; chosen
// Plant cover (stage 2; colours and seasons in view/plants.js). The cover is averaged over 3 x 3
// samples COVER_BLEND_CELLS apart (weights 1-2-1) for the colour, so communities meet in soft
// gradients, not hard cell edges (the data is not changed).
const COVER_BLEND_CELLS = 2;
const MOTTLE_3D = 0.12, MOTTLE_MAP = 0.04;   // canopy texture: fraction of brightness; chosen
const COVER_WARP_CELLS = 1.6;                // the cover is sampled at a noise-jittered spot up to this many cells away, so NLCD's 30 m blocks show as ragged field edges, not soft squares (display only); chosen
const COVER_WARP_SCALE_CELLS = 6;            // the jitter's scale; chosen
// Plant overlays' colours; chosen.
const MOIST_RAMP = [[0.86, 0.76, 0.55], [0.55, 0.72, 0.62], [0.16, 0.36, 0.72]];   // dry tan, damp sage, wet blue
const HEAT_RAMP = [[0.24, 0.42, 0.74], [0.86, 0.84, 0.78], [0.90, 0.48, 0.18]];    // cool, middling, hot
const UNDER_RAMP = [[0.80, 0.70, 0.52], [0.50, 0.74, 0.72], [0.18, 0.46, 0.78]];   // water deep below, partway up, near the surface
const UNDER_FULL = [0.08, 0.20, 0.55];                                               // full to the surface: water seeps up
// Where beavers could build (stage 3 part 1; stronger after the part 1 review): on stream cells a
// site, strong blue where it suits well, or the rule that rules it out in muted colours; off the
// streams the map's own shading, paled.
const SITE_POOR = [0.50, 0.72, 0.90], SITE_GOOD = [0.02, 0.30, 0.78];
const SITE_STEEP = [0.52, 0.46, 0.42], SITE_NO_FOOD = [0.86, 0.60, 0.20], SITE_FLOODS = [0.80, 0.18, 0.16], SITE_LOW_FLOW = [0.52, 0.28, 0.62];
// Beaver ponds and the meadows they leave (stage 3 part 4): ponds by the years they have stood,
// meadows by the years since they drained.
const POND_NEW = [0.55, 0.80, 0.95], POND_OLD = [0.05, 0.30, 0.70];
const MEADOW_AGES = [[0.62, 0.80, 0.30], [0.80, 0.78, 0.30], [0.80, 0.62, 0.30], [0.62, 0.45, 0.28]];   // drained under 10, 10-30, 30-70, over 70 years ago
const POND_OLD_YR = 10, MEADOW_AGE_YR = [10, 30, 70];   // years; the legend's breaks; chosen
const LODGE_RADIUS_M = 3, LODGE_HEIGHT_M = 1.5;          // m; a lodge of sticks and mud; chosen
const CHANNEL_NARROW = [0.55, 0.75, 0.95], CHANNEL_FULL = [0.05, 0.25, 0.60];   // channel cells, a narrow channel to one filling the cell (decision 112); chosen
const SITE_LINE_PX = 3;                                  // px, the width streams draw at in the "beaver sites" overlay on the map (cells take their neighbours' value up to 3 cells out); chosen (Claude (hub))

const LANDUSE_COLOURS = { natural: [0.55, 0.64, 0.50], managed: [0.90, 0.75, 0.32], developed: [0.62, 0.60, 0.60] };
const MAP_PAPER_MIX_PLANTS = 0.22;           // with plant cover on, the map keeps more of its colour, so the communities read and print; chosen
const CUTFILL_RING = 5;                     // snapshots kept for cut and fill over a moving window (V2b); chosen
const CUTFILL_SMOOTH_CELLS = 1;                  // the change is averaged over (2 x this + 1)^2 cells for display (not the data); chosen
const BACKGROUND = 0x080810;             // the sediment interfaces' page colour
export const OVERLAYS = ['water', 'depth', 'speed', 'cutfill', 'soil', 'suits', 'moisture', 'heat', 'landuse', 'under', 'beavers', 'ponds', 'edgetime', 'order', 'channels'];   // 5-8: plant overlays (stage 2 part 5); 9: water under the ground (decision 82); 12-13: reading the watershed (stage 4 part 2); 14: the channel cells (decision 112)
// Reading the watershed (stage 4 part 2; model/reading.js). The time to the edge on a log scale from
// TIME_RAMP_S[0] to [1], with thin lines at TIME_MARKS_S; streams by Strahler order; and on the map,
// streams by their flow, STREAM_PX[0] to [1] px wide. All chosen.
const TIME_RAMP_S = [600, 604800];                       // s: 10 minutes to a week
const TIME_MARKS_S = [3600, 6 * 3600, 86400];            // s: 1 hour, 6 hours, 1 day
// The map looks (decision 125, a study behind ?look=, off by default). 0 the editor's own look;
// 1 Venice (Brad's archipelago maps: grey ground by height, one accent, cyan, for water only); 2
// cyanotype (the flume's films: near black, the water as blue light); 3 the cyanotype on Prussian
// blue. Colours 0-255 as authored (the canvas draws without sRGB conversion).
export const MAP_LOOKS = ['', 'venice', 'cyanotype', 'prussian'];
const MAP_LOOK = uniform(0);
const LOOK_HEIGHTS = uniform(new Vector2(0, 1000));   // m, the landscape's lowest and highest ground, for the grey ramp
const VENICE_GREYS = [[0.08, [42, 47, 51]], [0.3, [59, 65, 70]], [0.48, [78, 85, 91]], [0.64, [128, 135, 141]], [0.84, [240, 240, 237]]];   // (value, colour): Brad's palette, stops chosen (Claude (hub) 2026-12-06: ridges and high ground toward off-white, valley floors charcoal)
const LOOK_RELIEF_M = 400;             // m, the radius over which a ridge or valley floor is judged; chosen (a hillside's length here)
const LOOK_RELIEF_SPAN_M = 120;        // m above or below that mean that takes the value fully to off-white or charcoal; chosen
const LOOK_VALUE_MIX = [0.45, 0.55];   // the value's shares from the height and from the ridge or valley; chosen
const LOOK_HILLSHADE = 0.35;           // share of the hillshade in Venice's value (subtle); chosen
const VENICE_WATER = [64, 170, 190], VENICE_ACCENT = [95, 208, 224];   // Brad's palette
const VENICE_STREAK = [178, 236, 246];      // the moving streaks on Venice's water, a paler cyan; chosen
const PRUSSIAN_STREAK = [50, 100, 150];     // the moving streaks on the Prussian print's pale water, darker lanes of the ground's blue; chosen
const LOOK_CUT = [232, 62, 160];            // the looks' cut and fill as light: cut the construction line's magenta; chosen (Claude (hub), V2)
const LOOK_FILL = [236, 242, 246];          // fill near-white; chosen
const LOOK_CUT_ALPHA = 0.5, LOOK_FILL_ALPHA = 0.6;   // their opacity over the shaded ground at full scale, a tint so the relief shows through (Claude (hub), V2c); chosen
const LOOK_BARE_COVER = 0.2;                // plant cover under this reads as bare ground in the looks; chosen (Claude (hub), V2: about 0.2)
const LOOK_BARE_GREY = [0.13, 0.14, 0.15];  // bare ground's lift: lighter and greyer; chosen
const LOOK_BARE_SHARE = 0.7;                // how far bare ground goes to it; chosen
const LOOK_HATCH_M = 6;                     // m between a meadow's hatch lines in the looks (they fade where they would crowd); chosen
const LOOK_MEADOW_HATCH = 0.45;             // a young meadow's hatch strength; chosen (faint)
const LOOK_LIGHT_DIM = 0.55;                // the looks' depth and speed: the shallowest, slowest water's light against the flood's dimmest; chosen
const LOOK_ORDER_DIM = 0.45;                // the looks' stream order: a first-order stream's light against the largest's; chosen
const LOOK_STREAK_SHARE = 0.6;              // how far a streak's middle goes to its colour in the looks; chosen
const LOOK_STREAK_SPEED = [0.03, 0.3];      // m/s; the looks' streaks fade in over these speeds (a flood's water on the floodplain moves at tenths of a m/s); chosen
const VENICE_FOREST_DARKEN = 0.22;     // forest drawn this much darker than open ground, mottled; chosen
const CYAN_GROUND = [[7, 9, 13], [0, 40, 70]];   // the cyanotype's ground: near black (the flume's), Prussian blue (the variant); chosen from the reference
const CYAN_RELIEF_GAIN = 0.75;         // the relief light's strength (Claude (hub) 2026-12-06: the ridges vanished at 0.55); chosen
const CYAN_RIDGE_LIGHT = 0.18;         // and a little more on ridges, so their lines read against the black; chosen
const CYAN_RELIEF = [60, 110, 140];    // the light on the ground's sunlit slopes in the cyanotype, faint; chosen (the flume's steel blue)
const CYAN_WATER = [[60, 110, 140], [175, 215, 238]];   // the water as light: still and shallow, fast or deep; chosen from the reference
// The cyanotype finished (Brad's pick, 2026-12-07; Claude (hub)'s stage C1):
const CYAN_FLOOD = [[110, 170, 205], [215, 238, 252]];   // a flood as light: its shallowest, its deepest; chosen (the flooded valley the brightest thing in the frame)
const CYAN_FLOOD_DEEP_M = 1.5;          // m; the flood at its brightest from this deep; chosen
const CYAN_FLOOD_CORE = [1.0, 2.5];     // m/s; fast water's white core comes in over these speeds; chosen
const CYAN_CLOSE_LIFT = 0.3;            // the relief light's extra share close to the camera (gone by CYAN_CLOSE_M[1]); chosen (Claude (hub): slopes read up close)
const CYAN_3D_RELIEF = 0.6;             // the relief light in 3D against the map's (the 3D sun lights more of the ground; the ground kept near black); chosen
const CYAN_CLOSE_M = [800, 2000];        // m from the camera; chosen
const CYAN_CONTOUR_M = 20;              // m; faint white contours at this interval in the cyanotypes; chosen (Claude (hub): about 20 m)
const CYAN_CONTOUR_ALPHA = 0.10;        // their strength; chosen (subtle)
const CYAN_CONTOUR_FADE = [0.08, 0.2];   // contour intervals a pixel: they fade out where they would crowd (as the view draws back); chosen
const LOOK_BACKGROUND = { venice: 0x2a2f33, cyanotype: 0x07090d, prussian: 0x002846 };
const LOOK_TIME_LINE = [[245, 245, 240], [232, 62, 160]];   // the time-to-the-edge lines: Venice's white, the cyanotypes' magenta (as view/annotations.js); chosen
export const LOOK_TIME_MARKS_S = [3600, 6 * 3600, 86400, 3 * 86400];   // s: the time-to-the-edge lines in the looks (1 h, 6 h, 1 day, 3 days)
const rgb = (c) => [c[0] / 255, c[1] / 255, c[2] / 255];
const NO_WAY_OUT = [0.62, 0.60, 0.58];                   // where the water never reaches the edge
const ORDER_COLOURS = [[0.62, 0.80, 0.92], [0.40, 0.66, 0.88], [0.20, 0.50, 0.80], [0.10, 0.36, 0.70], [0.06, 0.24, 0.56], [0.04, 0.14, 0.42], [0.02, 0.06, 0.28]];   // order 1 to 7 and over
const STREAM_LOW = [0.36, 0.62, 0.86], STREAM_HIGH = [0.04, 0.20, 0.52];   // a small stream, the largest flow
const STREAM_PX = [1.5, 8];                              // px wide on the map: the smallest stream drawn, the largest flow
const SOIL_RAMP_MAX_M = 5;               // m; chosen, top of the soil-thickness colours
const WATER_DRAW_MIN_DEPTH_M = 0.001;    // m; chosen, thinner water is not drawn
const DEPTH_RAMP_LOG10 = [-3, 1];        // log10 m; chosen, the depth colours run from 1 mm to 10 m
const SPEED_RAMP_MAX_M_PER_S = 3;        // m/s; chosen, top of the speed colours
const LEAF_LIFT_M = 4;                   // m the leaf's path is drawn above the ground or water, so it is not hidden in it; chosen
// The leaf's marker and trail in world units with a floor in pixels, as the channel strips (Brad
// 2026-12-06: the marker, a fixed share of the map, was a boulder close up).
const LEAF_MARKER_M = 2.5;               // m, the marker's radius; chosen (a leaf's raft of foam and leaves, findable from 100 m)
const LEAF_MARKER_MIN_PX = 4;            // px, its least radius on a screen 1600 px wide; chosen, so it stays findable from 2 km
const LEAF_TRAIL_M = 2;                  // m, the trail's width at the leaf; chosen (about a small stream's width at base flow)
const LEAF_TRAIL_FADE_M = 800;           // m behind the leaf over which the trail narrows and fades to its tail; chosen
const LEAF_TRAIL_TAIL = [0.45, 0.35];    // the trail's width and opacity at its tail, as shares of the head's; chosen (the whole trip stays readable)
const LEAF_GHOST_OPACITY = 0.3;          // the last trip's path, drawn at the tail's width; chosen
const LEAF_MARKER_GEOMETRY = new SphereGeometry(1, 16, 12);
const SPRING_MARKER_HEIGHT_M = 120;      // m; chosen, so a spring shows from across the valley
const SPRING_MARKER_GEOMETRY = new CylinderGeometry(30, 30, SPRING_MARKER_HEIGHT_M, 16);
// Colours given as hex are display values: set without three.js's sRGB-to-linear step (the canvas
// draws unconverted, decision 56).
const displayColour = (hex) => new Color().setRGB(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, LinearSRGBColorSpace);
const SPRING_MARKER_MATERIAL = new MeshBasicNodeMaterial({ color: displayColour(0x66e0ff) });
// The leaf's line, LEAF_LINE_PX wide on a screen 1600 px wide (a plain line is 1 px at any size,
// which is lost at 4K): three.js's wide line, a quad a segment set out across the line on screen.
const LEAF_LINE_PX = 3;                  // px; chosen
const LEAF_COLOUR = 0xffd166;
const LEAF_RIBBON = { head: uniform(0), res: uniform(new Vector2(1600, 900)), scale: uniform(1), colour: uniform(new Vector3()) };   // the leaf's distance along its path (m); the drawing's size (px); its pixel scale
// A ribbon through a path's segments (wideLine's geometry, with each end's distance along the path):
// half its width at each end the larger of the world width (projected) and the pixel floor; behind
// the leaf it narrows and fades over LEAF_TRAIL_FADE_M to its tail; ahead of the leaf nothing.
function ribbonMaterial(ghost) {
  // Both sides: the quads are set out in clip space, so their winding turns with the line's direction.
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  const R = LEAF_RIBBON, P = attribute('position', 'vec3'), A = attribute('instanceAlong', 'vec2');
  const vp = cameraProjectionMatrix.mul(cameraViewMatrix);
  const cs = vp.mul(vec4(attribute('instanceStart', 'vec3'), 1)), ce = vp.mul(vec4(attribute('instanceEnd', 'vec3'), 1));
  const isEnd = P.y.greaterThan(0.5), c = select(isEnd, ce, cs), along = select(isEnd, A.y, A.x);
  const t = ghost ? float(0) : clamp(R.head.sub(along).div(LEAF_TRAIL_FADE_M), 0, 1);   // 0 at the leaf, 1 at the tail
  const widthK = ghost ? float(LEAF_TRAIL_TAIL[0]) : mix(float(1), float(LEAF_TRAIL_TAIL[0]), t);
  const aspect = R.res.x.div(R.res.y);
  const dir = normalize(ce.xy.div(ce.w).sub(cs.xy.div(cs.w)).mul(vec2(aspect, 1)).add(vec2(1e-6, 0)));
  const side = vec2(dir.y.negate(), dir.x);
  const halfWorld = cameraProjectionMatrix.element(1).y.mul(LEAF_TRAIL_M / 2).div(c.w);           // NDC (y) units
  const halfPx = R.scale.mul(LEAF_LINE_PX / 2 * 2).div(R.res.y);
  const half = max(halfWorld, halfPx).mul(widthK);
  const cap = select(P.y.greaterThan(1.5), float(1), select(P.y.lessThan(-0.5), float(-1), float(0)));   // round the joints: each segment runs on by a half width
  const off = side.mul(P.x).add(dir.mul(cap)).mul(half).mul(vec2(float(1).div(aspect), 1));
  m.vertexNode = vec4(c.xy.add(off.mul(c.w)), c.z, c.w);
  const vAlong = varying(along, 'vLeafAlong'), vT = varying(t, 'vLeafT');
  m.colorNode = LEAF_RIBBON.colour;
  m.opacityNode = ghost ? float(LEAF_GHOST_OPACITY) : select(vAlong.greaterThan(R.head), float(0), mix(float(1), float(LEAF_TRAIL_TAIL[1]), vT));
  return m;
}
{ const c = displayColour(LEAF_COLOUR); LEAF_RIBBON.colour.value.set(c.r, c.g, c.b); }
const LEAF_MATERIAL = ribbonMaterial(false);
const LEAF_GHOST_MATERIAL = ribbonMaterial(true);
const SEG_POSITION = [-1, 2, 0, 1, 2, 0, -1, 1, 0, 1, 1, 0, -1, 0, 0, 1, 0, 0, -1, -1, 0, 1, -1, 0];   // as three.js's LineSegmentsGeometry
const SEG_UV = [-1, 2, 1, 2, -1, 1, 1, 1, -1, -1, 1, -1, -1, -2, 1, -2];
const SEG_INDEX = [0, 2, 1, 2, 3, 1, 2, 4, 3, 4, 5, 3, 4, 6, 5, 6, 7, 5];
// A wide line through n points: n - 1 segments, each an instance with its two ends.
function wideLine(n, material) {
  const g = new InstancedBufferGeometry();
  g.setIndex(SEG_INDEX);
  g.setAttribute('position', new Float32BufferAttribute(SEG_POSITION, 3));
  g.setAttribute('uv', new Float32BufferAttribute(SEG_UV, 2));
  const ends = new InstancedInterleavedBuffer(new Float32Array(6 * Math.max(1, n - 1)), 6, 1);
  g.setAttribute('instanceStart', new InterleavedBufferAttribute(ends, 3, 0));
  g.setAttribute('instanceEnd', new InterleavedBufferAttribute(ends, 3, 3));
  g.instanceCount = Math.max(0, n - 1);
  g.userData.ends = ends;
  const al = new InstancedInterleavedBuffer(new Float32Array(2 * Math.max(1, n - 1)), 2, 1);
  g.setAttribute('instanceAlong', new InterleavedBufferAttribute(al, 2, 0));
  g.userData.along = al;
  const m = new Mesh(g, material); m.frustumCulled = false;
  return m;
}
// The inked streams of the map looks (decision 125): ribbons through each line's segments, their
// half width at each end the larger of their width in metres (projected) and a floor in pixels,
// by drainage area; draped on the ground (heights unexaggerated in the attribute, lifted INK_LIFT_M).
// Width by drainage area, as a share of the scene's largest (the square root of it, so the steps between
// a first-order line and the main stem read at a glance; Claude (hub) 2026-12-07: the Venice map's
// main channels are bold bands, the least ones hairlines, several times thinner).
const INK_WIDTH_M = [1, 12];      // m, drawn width from the least share to the main stem; chosen (Brad 2026-12-07: half the 2-24 m before, too heavy)
const INK_MIN_PX = [0.6, 5];      // px per 1000 px of height, the least width likewise; chosen (half the 0.9-10 before)
const INK_ALPHA = 0.55;           // the ink's opacity, so the water it carries shows through; chosen (Brad: about 0.5-0.6)
const INK_ORDER_ALPHA = 0.9;      // the ink's opacity drawn by order (it is the overlay's subject there); chosen
const INK_FADE_M = [0.03, 0.4];   // m of water over the ground beyond the channel (a flood's film) over which the ink fades out, the water's light taking its place; chosen
const INK_LIFT_M = 3;                             // m above the ground, so the ribbon is not lost in it; chosen
// A continuous strip a chained line (setInkedStreams): two vertices a point, set out in screen
// space either side of it along the mitre of its two segments (the mitre's length held to
// INK_MITRE_MAX of the half width, so a sharp bend does not spike), so the joins are one piece.
const INK_MITRE_MAX = 2;   // chosen
const INK_RUN_ON_M = 60;    // m; a line runs on into the next where that starts this near its end; chosen
const INK_STEP_M = 4;       // m; a chain resampled this often before smoothing; chosen
// A chain resampled every INK_STEP_M and each point averaged over the chain's own width either side
// (a wide river's line follows its course, not the cells' small steps, so the strip does not fold
// over itself where it is wider than a bend).
function smoothChain(pts, w) {
  const acc = [0];
  for (let k = 1; k < pts.length; k++) acc.push(acc[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][2] - pts[k - 1][2]));
  const L = acc[acc.length - 1], n = Math.max(2, Math.ceil(L / INK_STEP_M) + 1), rp = [], rw = [];
  let j = 0;
  for (let q = 0; q < n; q++) {
    const d = L * q / (n - 1);
    while (j < pts.length - 2 && acc[j + 1] < d) j++;
    const t = Math.min(1, Math.max(0, (d - acc[j]) / Math.max(1e-9, acc[j + 1] - acc[j]))), a = pts[j], b = pts[j + 1];
    rp.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); rw.push(t < 0.5 ? w[j] : w[j + 1]);
  }
  const out = rp.map((p, q) => {
    const r = Math.min(Math.round(rw[q][0] / INK_STEP_M), q, n - 1 - q);   // ends held in place
    if (r < 1) return p;
    const m = [0, 0, 0];
    for (let o = q - r; o <= q + r; o++) for (let c = 0; c < 3; c++) m[c] += rp[o][c];
    return m.map((v) => v / (2 * r + 1));
  });
  return { pts: out, w: rw };
}
function inkMaterial(ex, res, colour, water = null, N = 0, dx = 1, byOrder = float(0)) {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });   // both sides, as the leaf's
  m.polygonOffset = true; m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -16;
  const WO = attribute('inkByOrder', 'vec3');
  const W = select(byOrder.greaterThan(0.5), WO.xy, attribute('inkWidth', 'vec2')), sideOf = attribute('inkSide', 'float');
  const lift = (a) => vec3(a.x, a.y.add(INK_LIFT_M).mul(ex), a.z);
  const vp = cameraProjectionMatrix.mul(cameraViewMatrix);
  const cp = vp.mul(vec4(lift(attribute('inkPrev', 'vec3')), 1)), cc = vp.mul(vec4(lift(attribute('position', 'vec3')), 1)), cn = vp.mul(vec4(lift(attribute('inkNext', 'vec3')), 1));
  const aspect = res.x.div(res.y), sq = vec2(aspect, 1);
  const sp = cp.xy.div(cp.w).mul(sq), sc = cc.xy.div(cc.w).mul(sq), sn = cn.xy.div(cn.w).mul(sq);
  const a0 = sc.sub(sp), a1 = sn.sub(sc);
  // At a line's ends one segment is missing (its point given twice): the other stands for it.
  const d1raw = select(dot(a1, a1).lessThan(1e-12), a0, a1), d0raw = select(dot(a0, a0).lessThan(1e-12), d1raw, a0);
  const d0 = normalize(d0raw.add(vec2(1e-9, 0))), d1 = normalize(d1raw.add(vec2(1e-9, 0)));
  const t = normalize(d0.add(d1).add(vec2(1e-9, 0)));
  const nm = vec2(t.y.negate(), t.x), n0 = vec2(d0.y.negate(), d0.x);
  const mitre = min(float(1).div(max(abs(dot(nm, n0)), 1e-3)), INK_MITRE_MAX);
  const halfWorld = cameraProjectionMatrix.element(1).y.mul(W.x.mul(0.5)).div(cc.w);
  const halfPx = W.y.mul(res.y.div(1000)).div(res.y);   // W.y px per 1000 of height, as NDC (2 over the height) halved
  const half = max(halfWorld, halfPx);
  const off = nm.mul(sideOf).mul(half).mul(mitre).div(sq);
  m.vertexNode = vec4(cc.xy.add(off.mul(cc.w)), cc.z, cc.w);
  // By order, the light too: brighter the higher the order (the stream order overlay in a look).
  m.colorNode = colour.mul(select(byOrder.greaterThan(0.5), mix(float(LOOK_ORDER_DIM), float(1), varying(WO.z, 'vInkOrder')), float(1)));
  // Partly clear, and fading out where a flood's water stands over the ground at the line (beyond
  // its channel): there the water's light takes the ink's place (Brad 2026-12-07).
  let fade = float(1);
  if (water) {
    const { depth, channel: CH } = water.heightNodes();
    const P = attribute('position', 'vec3'), k = clamp(int(floor(P.z.div(dx))), int(0), int(N - 1)).mul(N).add(clamp(int(floor(P.x.div(dx))), int(0), int(N - 1)));
    const f = CH.element(k), inCh = fract(f.y.mul(0.5)).greaterThan(0.25).and(f.z.greaterThan(0)).and(f.w.greaterThan(0)).and(depth.element(k).lessThanEqual(f.z.mul(f.w).div(dx)));
    const film = select(inCh, float(0), depth.element(k));
    fade = varying(float(1).sub(smoothstep(INK_FADE_M[0], INK_FADE_M[1], film)), 'vInkFade');
  }
  m.opacityNode = fade.mul(select(byOrder.greaterThan(0.5), float(INK_ORDER_ALPHA), float(INK_ALPHA)));
  return m;
}
const LEAF_MARKER_MATERIAL = new MeshBasicNodeMaterial({ color: displayColour(0xffb020) });
const LODGE_GEOMETRY = new SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);   // a dome, scaled to LODGE_RADIUS_M and LODGE_HEIGHT_M
const LODGE_COLOUR = 0x6b4a2b;      // sticks and mud; chosen
const LODGE_RIM = [0.60, 0.78, 0.90];   // the lodge's pale rim in the looks (linear rgb): the crowns' BLUEPRINT_LINE (view/plants.js); chosen
const LODGE_RIM_POWER = 1.6;         // how thin the rim (higher: thinner); the crowns' value, chosen
const LODGE_RIM_GAIN = 1.4;          // the rim's strength; the crowns' value, chosen
const LODGE_LOOK_BASE = uniform(new Vector3());   // the look's dark ground under the dome (its background)
// In a map look the lodge is drawn as the crowns are (decision 125, V2b): the dark ground with a pale
// rim where the dome turns from the eye, so no brown is left on the map.
const LODGE_MATERIAL = new MeshBasicNodeMaterial();
LODGE_MATERIAL.colorNode = Fn(() => {
  const own = displayColour(LODGE_COLOUR);
  const eye = normalize(cameraPosition.sub(positionWorld));
  const rim = pow(float(1).sub(clamp(abs(dot(normalWorld, eye)), 0, 1)), LODGE_RIM_POWER);
  const drawn = LODGE_LOOK_BASE.add(vec3(LODGE_RIM[0], LODGE_RIM[1], LODGE_RIM[2]).mul(rim.mul(LODGE_RIM_GAIN)));
  return select(MAP_LOOK.greaterThan(0.5), drawn, vec3(own.r, own.g, own.b));
})();

// Five-stop colour ramp (close to viridis), t in 0..1; rampRgb is the same on the CPU, for legends.
const RAMP_STOPS = [[0.27, 0.00, 0.33], [0.23, 0.32, 0.55], [0.13, 0.57, 0.55], [0.37, 0.79, 0.38], [0.99, 0.91, 0.14]];
function rampRgb(t) {
  const s = Math.min(1, Math.max(0, t)) * 4, k = Math.min(3, Math.floor(s)), f = s - k;
  return RAMP_STOPS[k].map((v, c) => v + (RAMP_STOPS[k + 1][c] - v) * f);
}
// The legends' words.
const TIME_LEGEND = [['10 minutes or less', 600], ['1 hour', 3600], ['6 hours', 6 * 3600], ['1 day', 86400], ['a week or more', 604800]];
const ORDER_NAMES = ['1, where a stream starts', '2', '3', '4', '5', '6', '7 or more'];
function ramp(t) {
  const c = RAMP_STOPS.map((a) => vec3(a[0], a[1], a[2]));
  const s = clamp(t, 0, 1).mul(4);
  let col = c[0];
  for (let k = 1; k < 5; k++) col = mix(col, c[k], clamp(s.sub(k - 1), 0, 1));
  return col;
}

// The water surface: the same grid as the terrain, lifted by the water depth. As it looks: colour
// by depth with a crisp shoreline, the sky reflected more at grazing angles (Fresnel, Schlick's
// approximation), the sun's glint, foam where it runs fast, and streaks that drift along the flow
// at its speed (the river site's streak feel).
const WATER_SHALLOW = [0.30, 0.56, 0.62];   // chosen
const WATER_DEEP = [0.05, 0.16, 0.30];      // chosen
const WATER_SKY = [0.58, 0.68, 0.80];       // reflected sky; chosen
const WATER_FOAM = [0.86, 0.90, 0.92];      // chosen
const WATER_DEEP_AT_M = 3;                  // m; chosen
const POND_EDGE_SOFT = 0.12;                // the ponds overlay's edge blends over this share either side of halfway between a pond's cell and its neighbour's; chosen
const LOOK_SHORE_M = 0.02;                  // m; in the looks a cell's film is drawn from this deep (the shoreline alone gives its edge there; the editor's colours fade films in over WATER_EDGE_M); chosen, about the middle of that fade
const SHORE_SOFT = 0.12;                    // the shoreline's soft edge, either side of its zero in wet share (about a quarter of a cell across); chosen, as A.3's feather
const SHORE_OWN = 0.65;                     // a wet cell's vertex counts at least this wet (past the half and the soft edge: inside the water); chosen
const WATER_EDGE_M = [0.005, 0.05];         // m; films thinner than this fade out in the water look, so channels read as the network (the depth overlay shows all); chosen
const FOAM_SPEED = [1.2, 3.0];              // m/s; chosen
const STREAK_LENGTH_M = 40;                 // m; spacing of streaks along the flow; chosen
const STREAK_LANE_M = 8;                    // m; width of a streak lane; chosen
const STREAK_SPEED = [0.15, 1.0];           // m/s; streaks fade in over these speeds; chosen
const GLINT_POWER = 180;                    // chosen

// The channel inside the cell (model/channel.js; Brad's answer 5: streams drawn as narrow water at
// their real width, on the map and in 3D, not the whole cell tinted). Below bankfull a channel
// cell's water stands in its channel, w wide: it is drawn as a strip w wide from the cell's centre
// to the next cell's along the channel's direction, at the channel's depth h = d dx / w, and the
// rest of the cell is dry. Each pixel looks at the strips of its own cell and the eight around it,
// so they join into the network. Above bankfull the whole cell is water, as before. A strip is drawn
// at least CHANNEL_DRAW_MIN_PX wide on the screen, so a stream a few metres wide does not vanish
// from a map of the whole landscape or from a view over the forest, and in its own colour, brighter
// than the water's look, so base flow reads against the trees and the ground (decisions 118, 121).
// Both are display floors: the model's channel, its width and its water are unchanged.
const CHANNEL_DRAW_MIN_PX = 3;     // px; chosen (1.5 in decision 118 left Doyles River unseen from 1 km in 3D)
const WATER_STREAM = [0.12, 0.52, 0.86];   // a channel's water below bankfull, a clear saturated blue; chosen
const WATER_STREAM_ALPHA = 0.92;           // its opacity, whatever its depth (the look's fades with depth below WATER_EDGE_M); chosen
// Under a forest the trees hide the strip (a 25 m crown hides the ground some 30 m behind it seen at
// 40 degrees). A second pass draws the strips alone, faint, moved toward the camera along the line
// of sight by CANOPY_LIFT_M (so the same pixels): the trees no longer hide them, a hill in front still
// does. A display choice (decision 121).
const CANOPY_LIFT_M = 40;                  // m (drawn) toward the camera: over the tallest crowns (cove forest about 30 m, view/plants.js TREE); chosen
const CANOPY_STRIP_ALPHA = 0.45;           // the strip seen through the canopy, as a share of WATER_STREAM_ALPHA; chosen

function buildWaterMesh(geometry, terrain, water, ex, overlay, time, { throughCanopy = false } = {}) {
  const N = terrain.size, dx = terrain.cellSize;
  const H = terrain.heightReadOnly(), Z = terrain.changeReadOnly();
  const { depth, velocity, channel: CH } = water.heightNodes();
  const i = int(vertexIndex);
  const x = i.mod(N), y = i.div(N);
  const at = (xx, yy) => clamp(yy, int(0), int(N - 1)).mul(N).add(clamp(xx, int(0), int(N - 1)));
  // A cell whose water stands in its channel (below bankfull): its film is not drawn, its strip is.
  const inChannel = (k) => {
    const f = CH.element(k), on = fract(f.y.mul(0.5)).greaterThan(0.25).and(f.z.greaterThan(0)).and(f.w.greaterThan(0));
    return on.and(depth.element(k).lessThanEqual(f.z.mul(f.w).div(dx)));
  };
  const d = select(inChannel(i), float(0), depth.element(i));
  const eta = (xx, yy) => { const k = at(xx, yy); return H.element(k).add(Z.element(k)).add(depth.element(k)); };
  const px = float(x).add(0.5).mul(dx), pz = float(y).add(0.5).mul(dx);
  const vDepth = varying(d, 'vWaterDepth');
  // The shoreline (stage C2, Claude (hub): A.3's feather still showed the cells' steps): at each
  // vertex the share of wet cells (their film drawn: deeper than WATER_EDGE_M[0], LOOK_SHORE_M in the looks) in its 3 x 3 block, held at least SHORE_OWN where
  // its own cell is wet (so a lone wet cell still shows), less a half. Interpolated between vertices
  // its zero runs between the wet cells and the dry ones and cuts across a diagonal staircase of
  // them instead of stepping with it. Drawn antialiased at its zero, in every look.
  const wetAt = (xx, yy) => { const k = at(xx, yy), dk = select(inChannel(k), float(0), depth.element(k)); return select(dk.greaterThan(select(MAP_LOOK.greaterThan(0.5), float(LOOK_SHORE_M), float(WATER_EDGE_M[0]))), float(1), float(0)); };
  let share = float(0);
  for (let oj = -1; oj <= 1; oj++) for (let oi = -1; oi <= 1; oi++) share = share.add(wetAt(x.add(oi), y.add(oj)));
  const vShore = varying(max(share.div(9), wetAt(x, y).mul(SHORE_OWN)).sub(0.5), 'vWaterShore');
  const vel = velocity.element(i).xy;
  const vVel = varying(vel, 'vWaterVel');
  const vSpeed = varying(vel.length(), 'vWaterSpeed');
  const kx = ex.div(2 * dx);
  const vN = varying(vec3(eta(x.sub(1), y).sub(eta(x.add(1), y)).mul(kx), 1, eta(x, y.sub(1)).sub(eta(x, y.add(1))).mul(kx)), 'vWaterNormal');
  const surface = H.element(i).add(Z.element(i)).add(depth.element(i));
  const vDrawn = varying(vec3(px, surface.mul(ex), pz), 'vWaterDrawn');
  const mat = new MeshBasicNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.polygonOffset = true;           // keep thin water in front of the ground it lies on
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -8;
  const at0 = vec3(px, surface.mul(ex), pz);
  mat.positionNode = throughCanopy ? at0.add(normalize(cameraPosition.sub(at0)).mul(CANOPY_LIFT_M)) : at0;
  const v3 = (a) => vec3(a[0], a[1], a[2]);
  const hash = (q) => fract(sin(q.mul(12.9898)).mul(43758.5453));
  // The nearest channel strip covering this pixel: its depth, velocity, and whether there is one.
  const strip = () => {
    const p = vDrawn.xz, ci = int(floor(p.x.div(dx))), cj = int(floor(p.y.div(dx)));
    const mPerPx = max(fwidth(p.x), fwidth(p.y)).toVar();
    const bestD = float(1e9).toVar(), h = float(0).toVar(), v = vec2(0).toVar(), found = float(0).toVar();
    for (let oj = -1; oj <= 1; oj++) for (let oi = -1; oi <= 1; oi++) {
      const ki = clamp(ci.add(oi), int(0), int(N - 1)), kj = clamp(cj.add(oj), int(0), int(N - 1)), k = kj.mul(N).add(ki);
      const f = CH.element(k).toVar(), dir = floor(f.y.mul(0.5));
      let ox = float(0), oy = float(0);
      PIPES.forEach((q, n) => { ox = select(dir.equal(n), float(q.ox), ox); oy = select(dir.equal(n), float(q.oy), oy); });
      const a = vec2(float(ki).add(0.5), float(kj).add(0.5)).mul(dx), ab = vec2(ox, oy).mul(dx);
      const t = clamp(dot(p.sub(a), ab).div(max(dot(ab, ab), 1e-6)), 0, 1), dist = p.sub(a.add(ab.mul(t))).length();
      const half = max(f.z.mul(0.5), mPerPx.mul(CHANNEL_DRAW_MIN_PX * 0.5));
      // Over its banks the channel is still drawn, in the flood's film (decision 138): without it the
      // largest river, a cell wide and deep, looked thinner and darker than its own tributaries. The map
      // looks leave the strip's pixels to the ink, so there only a channel within its banks has one.
      const strips = inChannel(k).or(MAP_LOOK.lessThan(0.5).and(f.y.greaterThan(0.5)).and(fract(f.y.mul(0.5)).greaterThan(0.25)).and(f.z.greaterThan(0)).and(f.w.greaterThan(0)));
      const ok = strips.and(depth.element(k).greaterThan(0)).and(dist.lessThan(half)).and(dist.lessThan(bestD));
      If(ok, () => {
        bestD.assign(dist); found.assign(1);
        const dk = depth.element(k).toVar(), w = max(f.z, 1e-3), full = w.mul(f.w).div(dx);
        h.assign(select(dk.lessThanEqual(full), dk.mul(dx).div(w), f.w.add(dk.sub(full))));   // as model/water.js
        v.assign(velocity.element(k).xy);
      });
    }
    return { found, h, v };
  };
  const look = Fn(() => {
    const s = strip(), inStrip = s.found.greaterThan(0.5);
    if (throughCanopy) inStrip.not().discard();   // the second pass: the strips alone
    inStrip.and(MAP_LOOK.greaterThan(0.5)).discard();   // the map looks ink the streams instead (decision 125)
    const dShow = select(inStrip, s.h, vDepth).toVar(), velShow = select(inStrip, s.v, vVel).toVar(), speedShow = velShow.length().toVar();
    dShow.lessThan(WATER_DRAW_MIN_DEPTH_M).discard();
    const n = normalize(vN);
    const view = normalize(cameraPosition.sub(vDrawn));
    const sun = vec3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z);
    const body = select(inStrip, v3(WATER_STREAM), mix(v3(WATER_SHALLOW), v3(WATER_DEEP), smoothstep(0, WATER_DEEP_AT_M, dShow)));
    const fres = pow(float(1).sub(max(dot(n, view), 0)), 5).mul(0.96).add(0.04);
    const glint = pow(max(dot(reflect(sun.negate(), n), view), 0), GLINT_POWER).mul(1.4);
    // Streaks: lanes across the flow, each with its own phase, drifting along it at the water's speed.
    const dir = velShow.div(max(speedShow, 1e-4));
    const along = dot(vDrawn.xz, dir), across = dot(vDrawn.xz, vec2(dir.y.negate(), dir.x));
    const lane = floor(across.div(STREAK_LANE_M));
    const phase = fract(along.sub(time.mul(speedShow)).div(STREAK_LENGTH_M).add(hash(lane)));
    const streakShape = smoothstep(0.82, 0.97, phase).mul(float(1).sub(smoothstep(0.97, 1.0, phase)));
    const streak = streakShape.mul(smoothstep(STREAK_SPEED[0], STREAK_SPEED[1], speedShow));
    const lookStreak = streakShape.mul(smoothstep(LOOK_STREAK_SPEED[0], LOOK_STREAK_SPEED[1], speedShow)).mul(float(1).sub(smoothstep(STREAK_LANE_M / 5, STREAK_LANE_M / 2.5, max(fwidth(vDrawn.x), fwidth(vDrawn.z)))));   // gone where a lane is under a few pixels (it would sparkle)   // the looks: a flood's slower water streaked too
    const foam = smoothstep(FOAM_SPEED[0], FOAM_SPEED[1], speedShow);
    let lookCol = mix(body, v3(WATER_SKY), fres);
    lookCol = mix(lookCol, v3(WATER_FOAM), max(foam.mul(0.55), streak.mul(0.35)));
    lookCol = lookCol.add(vec3(1.0, 0.95, 0.85).mul(glint));
    const tDepth = log2(max(dShow, 1e-6)).div(Math.log2(10)).sub(DEPTH_RAMP_LOG10[0]).div(DEPTH_RAMP_LOG10[1] - DEPTH_RAMP_LOG10[0]);
    const tSpeed = speedShow.div(SPEED_RAMP_MAX_M_PER_S);
    // The map looks: Venice's one cyan, a little deeper where the water is; the cyanotype's water
    // as light, brighter where it is fast or deep, its streaks and foam white.
    // Venice's streaks a paler cyan, so a flood reads as moving (W5).
    const veniceCol = mix(mix(v3(rgb(VENICE_WATER)), v3(rgb(VENICE_WATER)).mul(0.78), smoothstep(0, WATER_DEEP_AT_M, dShow)), v3(rgb(VENICE_STREAK)), max(foam.mul(0.4), lookStreak.mul(LOOK_STREAK_SHARE)));
    // The cyanotype's water as light (stage C1): brighter the deeper, a white core where it runs fast,
    // its streaks white; the ground stays dark round it, so a flooded valley is the brightest thing.
    const core = smoothstep(CYAN_FLOOD_CORE[0], CYAN_FLOOD_CORE[1], speedShow);
    const cyanCol = mix(v3(rgb(CYAN_FLOOD[0])), v3(rgb(CYAN_FLOOD[1])), clamp(smoothstep(0, CYAN_FLOOD_DEEP_M, dShow).mul(0.8).add(smoothstep(0.1, FOAM_SPEED[1], speedShow).mul(0.4)), 0, 1))
      .mul(mix(float(0.75), float(1), smoothstep(WATER_EDGE_M[0], 0.2, dShow)))
      .add(vec3(1, 1, 1).mul(max(core.mul(0.35), max(foam.mul(0.5), lookStreak.mul(0.5)))));
    // On Prussian blue the water is the print's white (a cyanotype's light parts), shaded a little.
    // Its streaks a pale steel blue on the white, so they still show.
    const prussianCol = mix(mix(cyanCol, vec3(0.93, 0.96, 1.0), 0.7), v3(rgb(PRUSSIAN_STREAK)), lookStreak.mul(LOOK_STREAK_SHARE));
    const inLook = select(MAP_LOOK.equal(1), veniceCol, select(MAP_LOOK.equal(3), prussianCol, cyanCol));
    // In the looks the depth and speed overlays are the water's light: dim to white (V1, a stream-order
    // and speed shot in the cyanotype).
    const lightBy = (t) => mix(v3(rgb(CYAN_FLOOD[0])).mul(LOOK_LIGHT_DIM), vec3(1, 1, 1), clamp(t, 0, 1));
    const ramps = select(MAP_LOOK.greaterThan(0.5), select(overlay.equal(1), lightBy(tDepth), lightBy(tSpeed)), select(overlay.equal(1), ramp(tDepth), ramp(tSpeed)));
    const col = select(overlay.equal(0), select(MAP_LOOK.greaterThan(0.5), inLook, lookCol), ramps);
    const fwS = max(fwidth(vShore), 1e-5);
    const soft = max(fwS.mul(0.5), float(SHORE_SOFT));
    const feather = select(inStrip, float(1), smoothstep(soft.negate(), soft, vShore));
    // In the looks the shoreline alone gives the film's edge: the fade by depth hugs each dry vertex
    // and draws the cells' steps (stage C2).
    const edgeFade = select(MAP_LOOK.greaterThan(0.5), float(1), smoothstep(WATER_EDGE_M[0], WATER_EDGE_M[1], dShow));
    const alpha = select(overlay.equal(0), select(inStrip, float(WATER_STREAM_ALPHA), edgeFade.mul(0.88)), float(0.9)).mul(feather);
    return vec4(col, throughCanopy ? alpha.mul(CANOPY_STRIP_ALPHA) : alpha);
  })();
  mat.colorNode = look.xyz;
  mat.opacityNode = look.w;

  const mesh = new Mesh(geometry, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = throughCanopy ? 2 : 1;
  return mesh;
}

export class TerrainView {
  constructor(renderer, canvas) {
    this.renderer = renderer;
    this.canvas = canvas;
    this._twist(canvas);
    this.scene = new Scene();
    this.scene.background = displayColour(BACKGROUND);
    this.exaggeration = uniform(DEFAULT_VERTICAL_EXAGGERATION);
    this.cursorVisible = uniform(1);
    this.brushRadius = uniform(300);
    this.overlay = uniform(0);
    this.cfStrength = uniform(1);     // cut and fill's strength in the looks (V2c): 1 the default, a film may tune it
    this.overlayName = 'water';
    this.rainMapVisible = uniform(0);
    this.contours = uniform(0);     // m between contour lines; 0 = off
    this.hazeOn = uniform(1);
    this.hazeStart = uniform(HAZE_BEYOND_TARGET_M);   // m (drawn) from the camera where haze starts: set each frame from the camera's distance to its target
    this.hazeDistance = uniform(HAZE_DISTANCE_M);     // m (drawn) over which haze reaches 63 %: set each frame likewise
    this.time = uniform(0);         // s, for the water's moving streaks
    this.plantsOn = uniform(0);     // 1: ground coloured by the plant model's cover
    this.day = uniform(MIDSUMMER_DAY);   // day of the year, for the plants' colours (seasons in the storm mode)
    this.plants = null;
    this.treesShown = uniform(0);   // 1 while the trees are drawn (the forest floor then shows under them)
    this.cutFillScale = uniform(1); // m of cut drawn at full colour
    this.fillScale = uniform(1);    // m of fill drawn at full colour
    this.streamsShown = uniform(0); // 1 on the map with streams on: streams drawn by their flow (stage 4 part 2)
    this.inkByOrder = uniform(0);     // 1: the ink's width and light by Strahler order (the stream order overlay in a look)
    this.lookOrderCells = uniform(1); // 1: the look draws the model's order cells (no ink to draw them)
    this.treeLook = uniform(0);       // 1: the trees drawn as a cyanotype's crowns (view/plants.js)
    this.treeLookBase = uniform(new Vector3());   // the look's ground colour under them
    this.lookTimeLines = uniform(1);   // the looks' time-to-the-edge lines drawn by the ground (3D); 0 on the map, where the annotations draw them
    this.lookHaze = uniform(new Vector3(...HAZE_COLOUR));   // the haze's colour in a map look (its background)
    this.mapLook = '';
    this.streamsOn = false;
    this.reading = null;
    this.mode = 'orbit';
    this.raycaster = new Raycaster();
    this.mesh = null;
  }

  // (Re)build the meshes and cameras for a terrain model and its water.
  attach(terrain, water = null, ecology = null) {
    this.terrain = terrain;
    this.water = water;
    this.ecology = ecology;
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
    for (const m of [this.waterMesh, this.stripMesh]) if (m) { this.scene.remove(m); m.material.dispose(); }
    this.waterMesh = this.stripMesh = null;
    // Cut and fill over a moving window (V2b): the change since a baseline taken that many ground
    // years ago (setCutFillWindow); its buffers are made with the landscape, used only with a window.
    this._cfDispose?.();
    this.cfBase = instancedArray(terrain.size * terrain.size, 'float');
    this.cfWindowOn ??= uniform(0);
    this.cfWindow = null; this.cfWindowOn.value = 0;
    this.mesh = this._buildMesh(terrain);
    this.scene.add(this.mesh);
    if (water) {
      this.waterMesh = buildWaterMesh(this.mesh.geometry, terrain, water, this.exaggeration, this.overlay, this.time);
      this.stripMesh = buildWaterMesh(this.mesh.geometry, terrain, water, this.exaggeration, this.overlay, this.time, { throughCanopy: true });
      this.scene.add(this.waterMesh, this.stripMesh);
      this._showWater();
    }
    if (this.plants) { this.scene.remove(this.plants.group); this.plants.dispose(); this.plants = null; }
    if (this.grass) { this.scene.remove(this.grass.mesh); this.grass.dispose(); this.grass = null; }
    if (ecology) {
      this.plants = new Plants({ renderer: this.renderer, terrain, ecology, exaggeration: this.exaggeration, day: this.day, hazeOn: this.hazeOn, sun: SUN_DIRECTION,
        haze: { near: this.hazeStart, distance: this.hazeDistance, max: HAZE_MAX, colour: HAZE_COLOUR },
        look: { on: this.treeLook, base: this.treeLookBase, haze: this.lookHaze } });
      this.scene.add(this.plants.group);
      this.grass = new Grass({ renderer: this.renderer, terrain, ecology, exaggeration: this.exaggeration, day: this.day, hazeOn: this.hazeOn, sun: SUN_DIRECTION,
        haze: { near: this.hazeStart, distance: this.hazeDistance, max: HAZE_MAX, colour: HAZE_COLOUR } });
      this.scene.add(this.grass.mesh);
    }
    this.setSprings([]);
    this.setLodges([]);
    this._buildCameras(terrain.extent);
    this.setMode(this.mode);
  }

  // Colouring: the water as it looks ('water'), by 'depth' or 'speed'; or the ground by
  // 'cutfill' (erosion and deposition) or 'soil' thickness, with the water hidden.
  // A map look (decision 125): '' the editor's own, or one of MAP_LOOKS. lowHigh: the ground's
  // lowest and highest heights (m), for Venice's greys. The drawn trees and grass are left out in
  // the looks (forest is a texture on the ground).
  setMapLook(name, lowHigh) {
    const k = MAP_LOOKS.indexOf(name ?? '');
    if (k < 0) throw new Error(`TerrainView: unknown map look "${name}"`);
    this.mapLook = name ?? '';
    MAP_LOOK.value = k;
    if (lowHigh) LOOK_HEIGHTS.value.set(lowHigh[0], lowHigh[1]);
    const bg = k ? LOOK_BACKGROUND[name] : BACKGROUND;
    this.scene.background = displayColour(bg);
    const c = displayColour(bg); this.lookHaze.value.set(c.r, c.g, c.b);
    LODGE_LOOK_BASE.value.set(c.r, c.g, c.b);
    const leaf = k ? displayColour(0xffffff) : displayColour(LEAF_COLOUR);   // white in every look: cyan is water's alone (Claude (hub) 2026-12-07)
    LEAF_RIBBON.colour.value.set(leaf.r, leaf.g, leaf.b);
    LEAF_MARKER_MATERIAL.color.copy(leaf);
    if (this.inkColour) this.inkColour.value.set(...this._inkColourFor(k));
    if (this.inkMesh) this.inkMesh.visible = !!k;
    const tl = name === 'cyanotype' || name === 'prussian';
    this.treeLook.value = tl ? 1 : 0;
    if (tl) this.treeLookBase.value.set(...rgb(CYAN_GROUND[name === 'prussian' ? 1 : 0]));
    if (this._w > 0 && this._h > 0) this._fitCameras(this._w / this._h);
  }
  // The streams inked in the map looks: lines [{ area (km²), pts: [[x, ground m, z], ...] }] (view/annotations.js
  // inkLines), or null to clear. Drawn only while a look is on.
  _inkColourFor(k) { return k === 1 ? rgb(VENICE_WATER) : k === 3 ? [0.93, 0.96, 1.0] : rgb(CYAN_WATER[1]); }
  setInkedStreams(lines) {
    if (this.inkMesh) { this.scene.remove(this.inkMesh); this.inkMesh.geometry.dispose(); this.inkMesh = null; }
    if (!lines?.length) return;
    this.inkRes ??= uniform(new Vector2(1600, 900));
    this.inkColour ??= uniform(new Vector3(...this._inkColourFor(Math.max(1, MAP_LOOKS.indexOf(this.mapLook)))));
    // Rebuilt each time: it reads this landscape's water (its depth, to fade where a flood stands).
    this.inkMaterial?.dispose();
    this.inkMaterial = inkMaterial(this.exaggeration, this.inkRes, this.inkColour, this.water, this.terrain?.size ?? 0, this.terrain?.cellSize ?? 1, this.inkByOrder);
    // Chains: each line runs on into the line it joins where it is that line's largest feeder, so a
    // stream is one strip from its head to where it meets a larger one (Claude (hub) 2026-12-07:
    // separate capped segments made lumpy joins).
    let most = 0;
    for (const l of lines) most = Math.max(most, l.area ?? 0);
    let topOrder = 1;
    for (const l of lines) topOrder = Math.max(topOrder, l.order ?? 1);
    this._topOrder = topOrder;
    // Each point's [width m, px floor] by drainage area, the same by Strahler order (the stream order
    // overlay, V1), and its order's share of the scene's highest.
    const widthOf = (l) => {
      const f = most > 0 ? Math.sqrt(Math.min(1, Math.max(0, (l.area ?? 0) / most))) : 0, o = topOrder > 1 ? ((l.order ?? 1) - 1) / (topOrder - 1) : 1;
      return [INK_WIDTH_M[0] + (INK_WIDTH_M[1] - INK_WIDTH_M[0]) * f, INK_MIN_PX[0] + (INK_MIN_PX[1] - INK_MIN_PX[0]) * f, INK_WIDTH_M[0] + (INK_WIDTH_M[1] - INK_WIDTH_M[0]) * o, INK_MIN_PX[0] + (INK_MIN_PX[1] - INK_MIN_PX[0]) * o, o];
    };
    const byId = new Map(lines.filter((l) => l.id !== undefined).map((l) => [l.id, l])), feeder = new Map();
    for (const l of lines) { const n = byId.get(l.next); if (n && (!feeder.get(n.id) || feeder.get(n.id).area < l.area)) feeder.set(n.id, l); }
    // ...and only where the line it joins starts at its end (a join elsewhere along it is a meeting, not a run on).
    const isMainFeeder = (l) => { const n = byId.get(l.next); if (!(n && feeder.get(n.id) === l)) return false; const a = l.pts[l.pts.length - 1], b = n.pts[0]; return Math.hypot(a[0] - b[0], a[2] - b[2]) <= INK_RUN_ON_M; };
    const continues = new Set(); for (const l of lines) if (isMainFeeder(l)) continues.add(l.next);
    const chains = [], drawn = new Set();
    // Heads first; then any line not yet drawn (two lines can each join the other's end, a loop
    // with no head), each line in one chain only.
    const order = [...lines.filter((l) => !(l.id !== undefined && continues.has(l.id))), ...lines];
    for (const l of order) {
      if (drawn.has(l)) continue;
      const pts = [], w = [];
      for (let c = l; c && !drawn.has(c); c = isMainFeeder(c) ? byId.get(c.next) : null) {
        drawn.add(c);
        const cw = widthOf(c);
        for (const p of c.pts) { const q = pts[pts.length - 1]; if (q && Math.hypot(q[0] - p[0], q[2] - p[2]) < 1e-3) continue; pts.push(p); w.push(cw); }
      }
      if (pts.length > 1) chains.push(smoothChain(pts, w));
    }
    const nv = chains.reduce((n, c) => n + 2 * c.pts.length, 0), ni = chains.reduce((n, c) => n + 6 * (c.pts.length - 1), 0);
    const pos = new Float32Array(3 * nv), prev = new Float32Array(3 * nv), next = new Float32Array(3 * nv), side = new Float32Array(nv), wid = new Float32Array(2 * nv), wido = new Float32Array(3 * nv);
    const idx = new Uint32Array(ni);
    let v = 0, q = 0;
    for (const c of chains) {
      const n = c.pts.length, v0 = v;
      for (let k = 0; k < n; k++) {
        const p = c.pts[k], a = c.pts[Math.max(0, k - 1)], b = c.pts[Math.min(n - 1, k + 1)];
        for (const sd of [-1, 1]) { pos.set(p, 3 * v); prev.set(a, 3 * v); next.set(b, 3 * v); side[v] = sd; wid[2 * v] = c.w[k][0]; wid[2 * v + 1] = c.w[k][1]; wido[3 * v] = c.w[k][2]; wido[3 * v + 1] = c.w[k][3]; wido[3 * v + 2] = c.w[k][4]; v++; }
      }
      for (let k = 0; k + 1 < n; k++) { const i = v0 + 2 * k; idx.set([i, i + 1, i + 2, i + 1, i + 3, i + 2], q); q += 6; }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('inkPrev', new BufferAttribute(prev, 3));
    g.setAttribute('inkNext', new BufferAttribute(next, 3));
    g.setAttribute('inkSide', new BufferAttribute(side, 1));
    g.setAttribute('inkWidth', new BufferAttribute(wid, 2));
    g.setAttribute('inkByOrder', new BufferAttribute(wido, 3));   // width m, px floor, order's share
    g.setIndex(new BufferAttribute(idx, 1));
    g.userData = { segments: ni / 6, chains: chains.length };
    const mesh = new Mesh(g, this.inkMaterial); mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.visible = !!this.mapLook;
    this.inkMesh = mesh;
    this.scene.add(mesh);
  }
  // opts.cutfillWindowYears (with opts.groundYears, now): cut and fill over a moving window (V2b);
  // 0 or null takes it off. opts.cutfillStrength: cut and fill's tint in the looks times this (V2c;
  // default 1, kept until set again).
  setOverlay(name, opts = {}) {
    if (opts.cutfillWindowYears !== undefined) this.setCutFillWindow(opts.cutfillWindowYears, opts.groundYears ?? 0);
    if (opts.cutfillStrength !== undefined) this.setCutFillStrength(opts.cutfillStrength);
    const k = OVERLAYS.indexOf(name);
    if (k < 0) throw new Error(`TerrainView: unknown overlay "${name}"`);
    this.overlay.value = k;
    this.overlayName = name;
    this._showWater();
  }
  setCutFillStrength(k) {
    if (!(k >= 0 && Number.isFinite(k))) throw new Error(`TerrainView: cutfillStrength must be a number 0 or more, not ${k}`);
    this.cfStrength.value = k;
  }
  // Streams by their flow on the map (stage 4 part 2): they stand in for the water look's water there.
  setStreams(on) { this.streamsOn = !!on; this._showWater(); }
  _showWater() {
    const k = this.overlay.value, streams = this.streamsOn && this.mode === 'plan';
    this.streamsShown.value = streams ? 1 : 0;
    if (this.waterMesh) this.waterMesh.visible = this.stripMesh.visible = k <= 2 && !(streams && k === 0);
  }
  // Show where painted rain falls (a blue tint on the ground).
  setRainMapVisible(on) { this.rainMapVisible.value = on ? 1 : 0; }

  // Spring markers: [{x, y, z}] in metres.
  setSprings(list) {
    this._springs = list.map((s) => ({ ...s }));
    if (this.springGroup) { this.scene.remove(this.springGroup); this.springGroup.traverse((o) => o.geometry?.dispose()); }
    this.springGroup = new Group();
    for (const s of this._springs) {
      const m = new Mesh(SPRING_MARKER_GEOMETRY, SPRING_MARKER_MATERIAL);
      m.userData.spring = s;
      this.springGroup.add(m);
    }
    this._placeSprings();
    this.scene.add(this.springGroup);
  }
  // Beaver lodges: [{x, y, z}] in metres (y the pond's level), drawn as low domes of sticks.
  setLodges(list) {
    this._lodges = list.map((l) => ({ ...l }));
    if (this.lodgeGroup) this.scene.remove(this.lodgeGroup);
    this.lodgeGroup = new Group();
    for (const l of this._lodges) { const m = new Mesh(LODGE_GEOMETRY, LODGE_MATERIAL); m.userData.lodge = l; m.scale.set(LODGE_RADIUS_M, LODGE_HEIGHT_M, LODGE_RADIUS_M); this.lodgeGroup.add(m); }
    this._placeLodges();
    this.scene.add(this.lodgeGroup);
  }
  // A dropped leaf's path ([{x, y, z}] in metres, y the ground or water surface), drawn as the leaf
  // follows it (setLeafProgress, 0 to 1 along its length), and the last trip from the same spot as a
  // faint ghost; null clears.
  setLeafPaths(path, ghost = null) {
    for (const o of [this.leafLine, this.leafGhost, this.leafMarker]) if (o) { this.scene.remove(o); o.geometry !== LEAF_MARKER_GEOMETRY && o.geometry?.dispose(); }
    this.leafLine = this.leafGhost = this.leafMarker = null;
    this._leaf = path ? { path, ghost } : null;
    if (!path) return;
    const line = (pts, mat) => wideLine(pts.length, mat);
    this.setLeafLineScale(this.leafLineScale ?? this.renderer.getPixelRatio?.() ?? 1);
    this.leafLine = line(path, LEAF_MATERIAL); this.scene.add(this.leafLine);
    if (ghost) { this.leafGhost = line(ghost, LEAF_GHOST_MATERIAL); this.scene.add(this.leafGhost); }
    this.leafMarker = new Mesh(LEAF_MARKER_GEOMETRY, LEAF_MARKER_MATERIAL); this.scene.add(this.leafMarker);
    // Distance along the path, for the progress.
    const dist = (pts) => { const d = [0]; for (let k = 1; k < pts.length; k++) d.push(d[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z)); return d; };
    const d = dist(path);
    this._leaf.along = d;
    const fillAlong = (l, dd) => { if (!l) return; const b = l.geometry.userData.along; for (let k = 0; k + 1 < dd.length; k++) { b.array[2 * k] = dd[k]; b.array[2 * k + 1] = dd[k + 1]; } b.needsUpdate = true; };
    fillAlong(this.leafLine, d); if (ghost) fillAlong(this.leafGhost, dist(ghost));
    this._placeLeaf();
    this.setLeafProgress(0);
  }
  // The leaf's line width: LEAF_LINE_PX times this, in the drawing's pixels (the page: its pixel
  // ratio; a still: its width over 1600, as the map's furniture).
  setLeafLineScale(k) {
    this.leafLineScale = k > 0 ? k : 1;
    LEAF_RIBBON.scale.value = this.leafLineScale;
  }
  setLeafProgress(f) {
    if (!this._leaf) return;
    const { path, along } = this._leaf, total = along[along.length - 1], want = f * total;
    let k = 1; while (k < path.length - 1 && along[k] < want) k++;
    this.leafLine.geometry.instanceCount = (f >= 1 ? path.length : k) - 1;
    const a = path[k - 1], b = path[Math.min(k, path.length - 1)], seg = along[Math.min(k, path.length - 1)] - along[k - 1], u = seg > 0 ? Math.min(1, Math.max(0, (want - along[k - 1]) / seg)) : 1;
    this._leaf.at = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
    LEAF_RIBBON.head.value = want;
    this._sizeLeafMarker();
  }
  // Where the leaf is now along its path, how far it has come (m) and how long it took (s, the
  // walk's own times), for its callout in the looks; null with no leaf.
  leafHead() {
    const L = this._leaf; if (!L?.at) return null;
    const { path, along } = L, want = Math.min(along[along.length - 1], LEAF_RIBBON.head.value);
    let k = 1; while (k < path.length - 1 && along[k] < want) k++;
    const a = path[k - 1], b = path[Math.min(k, path.length - 1)], seg = along[Math.min(k, path.length - 1)] - along[k - 1], u = seg > 0 ? Math.min(1, Math.max(0, (want - along[k - 1]) / seg)) : 1;
    const t = (a.t ?? NaN) + ((b.t ?? NaN) - (a.t ?? NaN)) * u;
    return { at: [L.at.x, L.at.y, L.at.z], metres: want, seconds: t, done: want >= along[along.length - 1] - 1e-6 };
  }
  // Where the leaf's words are held: its place averaged over progress f, w each side (a raised cosine:
  // the middle counts most), so they glide while the marker follows every bend. f is the time since it
  // was let go over the time the drawing takes, and runs on past 1, where the words come to rest at the end.
  leafEased(f, w) {
    if (!this._leaf) return null;
    const { path, along } = this._leaf, total = along[along.length - 1], n = 160, sum = [0, 0, 0];
    let k = 1, all = 0;
    for (let q = 1; q < 2 * n; q++) {
      const u = q / n - 1, weight = 1 + Math.cos(Math.PI * u), want = total * Math.min(1, Math.max(0, f + u * w));
      while (k < path.length - 1 && along[k] < want) k++;
      const a = path[k - 1], b = path[Math.min(k, path.length - 1)], seg = along[Math.min(k, path.length - 1)] - along[k - 1], t = seg > 0 ? Math.min(1, Math.max(0, (want - along[k - 1]) / seg)) : 1;
      sum[0] += weight * (a.x + (b.x - a.x) * t); sum[1] += weight * (a.y + (b.y - a.y) * t); sum[2] += weight * (a.z + (b.z - a.z) * t); all += weight;
    }
    return sum.map((v) => v / all);
  }
  // The marker LEAF_MARKER_M across, or LEAF_MARKER_MIN_PX on the screen where that is larger;
  // each frame, as the camera moves. wPx, hPx: the drawing's size (the canvas's, or a still's).
  _sizeLeafMarker(wPx = this.renderer.domElement.width || 1600, hPx = this.renderer.domElement.height || 900) {
    LEAF_RIBBON.res.value.set(wPx, hPx);
    this.inkRes?.value.set(wPx, hPx);
    const L = this._leaf; if (!L?.at || !this.leafMarker) return;
    const e = this.exaggeration.value, cam = this.camera, p = new Vector3(L.at.x, (L.at.y + LEAF_LIFT_M) * e, L.at.z);
    const mPerPx = cam.isPerspectiveCamera ? 2 * p.distanceTo(cam.position) * Math.tan(cam.fov * Math.PI / 360) / hPx : (cam.top - cam.bottom) / cam.zoom / hPx;
    const r = Math.max(LEAF_MARKER_M, LEAF_MARKER_MIN_PX * this.leafLineScale * (this.leafMarkerScale ?? 1) * mPerPx);   // leafMarkerScale: a film's larger marker (render_movie)
    this.leafMarker.scale.setScalar(r);
    this.leafMarker.position.set(p.x, p.y + r * 0.5, p.z);
  }
  _placeLeaf() {
    if (!this._leaf) return;
    const e = this.exaggeration.value;
    const fill = (l, pts) => {
      if (!l) return;
      const ends = l.geometry.userData.ends, a = ends.array;
      for (let k = 0; k + 1 < pts.length; k++) for (let h = 0; h < 2; h++) { const p = pts[k + h], o = 6 * k + 3 * h; a[o] = p.x; a[o + 1] = (p.y + LEAF_LIFT_M) * e; a[o + 2] = p.z; }
      ends.needsUpdate = true;
    };
    fill(this.leafLine, this._leaf.path); fill(this.leafGhost, this._leaf.ghost);
  }
  _placeLodges() { const e = this.exaggeration.value; for (const m of this.lodgeGroup?.children ?? []) { const l = m.userData.lodge; m.position.set(l.x, l.y * e, l.z); m.scale.y = LODGE_HEIGHT_M * e; } }
  _placeSprings() {
    const e = this.exaggeration.value;
    for (const m of this.springGroup?.children ?? []) {
      const s = m.userData.spring;
      m.position.set(s.x, s.y * e + SPRING_MARKER_HEIGHT_M / 2, s.z);
    }
  }

  _buildMesh(terrain) {
    const N = terrain.size, dx = terrain.cellSize;
    // Positions carry x and z only (used for bounds); the shader supplies the height.
    const pos = new Float32Array(N * N * 3);
    for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k += 3) {
      pos[k] = (i + 0.5) * dx; pos[k + 1] = 0; pos[k + 2] = (j + 0.5) * dx;
    }
    const idx = new Uint32Array((N - 1) * (N - 1) * 6);
    for (let j = 0, k = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setIndex(new BufferAttribute(idx, 1));
    geo.computeBoundingSphere();

    const H = terrain.heightReadOnly(), Zc = terrain.changeReadOnly(), Ts = terrain.soilReadOnly();
    const pick = terrain.pickReadOnly().element(0);
    const ex = this.exaggeration;
    const at = (x, y) => clamp(y, int(0), int(N - 1)).mul(N).add(clamp(x, int(0), int(N - 1)));
    const hAt = (x, y) => { const k = at(x, y); return H.element(k).add(Zc.element(k)); };

    const i = int(vertexIndex);
    const x = i.mod(N), y = i.div(N);
    const h = H.element(i).add(Zc.element(i));       // the ground: height + change
    const vChange = varying(Zc.element(i), 'vTerrainChange');
    // The change averaged over (2 r + 1)^2 cells, for the cut/fill colours only: cell-scale cut-fill
    // alternation along banks otherwise shows as coloured halos.
    let zsum = float(0);
    const rr = CUTFILL_SMOOTH_CELLS;
    for (let oy = -rr; oy <= rr; oy++) for (let ox = -rr; ox <= rr; ox++) zsum = zsum.add(Zc.element(at(x.add(ox), y.add(oy))));
    const vChangeSmooth = varying(zsum.div((2 * rr + 1) ** 2), 'vTerrainChangeSmooth');
    const vSoil = varying(Ts.element(i), 'vTerrainSoil');
    const px = float(x).add(0.5).mul(dx), pz = float(y).add(0.5).mul(dx);
    const k = ex.div(2 * dx);
    const normalV = vec3(hAt(x.sub(1), y).sub(hAt(x.add(1), y)).mul(k), 1, hAt(x, y.sub(1)).sub(hAt(x, y.add(1))).mul(k));
    const vNormal = varying(normalV, 'vTerrainNormal');
    const vWorld = varying(vec3(px, h, pz), 'vTerrainWorld');   // metres, unexaggerated
    const hn = this.water ? this.water.heightNodes() : null;   // once: each call makes new storage bindings
    const vRain = varying(hn ? hn.sources.element(i).x : float(0), 'vTerrainRain');
    // True slope (m/m) and curvature over AO_RADIUS_CELLS (1/m; positive in hollows), unexaggerated.
    const gx = hAt(x.add(1), y).sub(hAt(x.sub(1), y)).div(2 * dx), gz = hAt(x, y.add(1)).sub(hAt(x, y.sub(1))).div(2 * dx);
    const vSlope = varying(sqrt(gx.mul(gx).add(gz.mul(gz))), 'vTerrainSlope');
    const R = AO_RADIUS_CELLS, Rm = R * dx;
    const curv = hAt(x.add(R), y).add(hAt(x.sub(R), y)).add(hAt(x, y.add(R))).add(hAt(x, y.sub(R))).sub(h.mul(4)).div(Rm * Rm);
    const vCurv = varying(curv, 'vTerrainCurv');
    // For the map looks: the ground's height above the mean of eight points LOOK_RELIEF_M round it
    // (m; positive on ridges and spurs, negative on valley floors), for Venice's figure and ground.
    const Rr = Math.max(1, Math.round(LOOK_RELIEF_M / dx)), Rd = Math.max(1, Math.round(LOOK_RELIEF_M / dx / Math.SQRT2));
    const ring = hAt(x.add(Rr), y).add(hAt(x.sub(Rr), y)).add(hAt(x, y.add(Rr))).add(hAt(x, y.sub(Rr)))
      .add(hAt(x.add(Rd), y.add(Rd))).add(hAt(x.sub(Rd), y.add(Rd))).add(hAt(x.add(Rd), y.sub(Rd))).add(hAt(x.sub(Rd), y.sub(Rd)));
    const vRelief = varying(h.sub(ring.div(8)), 'vTerrainRelief');
    // Damp ground darker, but not on a channel cell (sources.w, its soaking-in multiplier, is >= 0
    // only there; model/channel.js): its water stands in the channel, drawn as a strip by the water's
    // mesh, and over bankfull the mesh covers the cell. (This shader is at WebGPU's 8 storage buffers
    // in the vertex stage, so it cannot read the channel field itself.)
    const wetAt = () => { return select(hn.sources.element(i).w.greaterThanEqual(0), float(0), hn.depth.element(i)); };
    const vWet = varying(hn ? wetAt() : float(0), 'vTerrainWet');
    const vDrawn = varying(vec3(px, h.mul(ex), pz), 'vTerrainDrawn');   // drawn position, for haze
    const eco = this.ecology?.drawNodes();
    let cA = vec4(0), cW = float(0);
    const warp = (o) => int(floor(mx_noise_float(vec3(float(x).div(COVER_WARP_SCALE_CELLS), o, float(y).div(COVER_WARP_SCALE_CELLS))).mul(COVER_WARP_CELLS).add(0.5)));
    const warpX = warp(0.37), warpY = warp(5.11);
    const ovNode = eco ? this.ecology.overlayNode() : null;
    const vPlantOv = varying(eco ? ovNode.element(i) : vec4(0), 'vTerrainPlantOverlay');
    if (eco) {
      const B = COVER_BLEND_CELLS;
      for (const oy of [-1, 0, 1]) for (const ox of [-1, 0, 1]) {
        const wgt = (2 - Math.abs(ox)) * (2 - Math.abs(oy)) / 16;
        const k = at(x.add(ox * B).add(warpX), y.add(oy * B).add(warpY));
        cA = cA.add(eco.cover.element(k).mul(wgt)); cW = cW.add(eco.wetland.element(k).mul(wgt));
      }
    }
    const vCoverA = varying(cA, 'vTerrainCoverA');
    const vCoverW = varying(cW, 'vTerrainCoverW');

    const mat = new MeshBasicNodeMaterial();
    mat.positionNode = vec3(px, h.mul(ex), pz);
    mat.colorNode = Fn(() => {
      const n = normalize(vNormal);
      const sun = vec3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z);
      // Soft sun: light wraps a little past the terminator, so shaded slopes keep their form.
      const ndl = max(dot(n, sun), 0);
      // Ambient occlusion from curvature: hollows and valley floors darker, spurs and ridges lighter.
      const ao = clamp(float(1).sub(vCurv.mul(AO_STRENGTH)), 0.72, 1.1);
      // Warm sun, cool shade (a sky-lit shadow side), as in a summer afternoon from the north-west.
      // Sky light from above (bluish, by how much the ground faces up) plus the warm sun.
      const sky = vec3(0.55, 0.64, 0.80).mul(n.y.mul(0.5).add(0.5)).mul(0.55);
      const light3d = sky.add(vec3(1.25, 1.14, 0.98).mul(ndl)).mul(ao);
      // Map: multi-directional oblique hillshade (Mark 1992): lights from the north-west, west,
      // north and south-west, weighted 2:1:1:0.5, softer than one hard light.
      const hs = (az, w) => { const a = az * Math.PI / 180, e = 45 * Math.PI / 180; return max(dot(n, vec3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e))), 0).mul(w); };
      const multi = hs(315, 2).add(hs(270, 1)).add(hs(0, 1)).add(hs(225, 0.5)).div(4.5);
      const lightMap = vec3(multi.mul(0.62).add(0.52)).mul(ao.mul(0.4).add(0.6));
      const light = select(this.hazeOn.greaterThan(0.5), light3d, lightMap);
      // Ground cover: meadow on gentle ground, forest on slopes, rock where soil is thin or steep,
      // bare earth where the ground has just been worn away or laid down; damp ground darker.
      const v3 = (a) => vec3(a[0], a[1], a[2]);
      // Forest, drier toward the south-facing (+z) sides and slightly higher up.
      const south = clamp(n.z.div(max(sqrt(n.x.mul(n.x).add(n.z.mul(n.z))), 1e-4)).mul(smoothstep(0.05, 0.3, vSlope)), 0, 1);
      const forest = mix(v3(FOREST), v3(XERIC), south.mul(0.7).add(smoothstep(400, 1000, vWorld.y).mul(0.2)));
      const veg = mix(v3(MEADOW), forest, smoothstep(MEADOW_SLOPE[0], MEADOW_SLOPE[1], vSlope));
      const rockiness = smoothstep(ROCK_SLOPE[0], ROCK_SLOPE[1], vSlope);
      const ground = mix(mix(veg, v3(ROCK), rockiness), v3(BARE), smoothstep(BARE_CHANGE_M[0], BARE_CHANGE_M[1], abs(vChange)));
      // With plants: the cells' cover in each community's colour, over the bare ground.
      const m = mottle(vWorld.xz);
      const bareGround = mix(v3(BARE_EARTH), v3(ROCK_COLOUR), rockiness);
      const canopy = coverColour(vCoverA, vCoverW, bareGround, this.day, m).mul(float(1).add(m.mul(select(this.hazeOn.greaterThan(0.5), float(MOTTLE_3D), float(MOTTLE_MAP)))));
      // Where the trees are drawn, the ground under them is the forest floor (dark leaf litter); it
      // turns back to the canopy's colour over the same distances the trees fade over, so the
      // drawn trees and the ground beyond read as one forest.
      const treeCover = clamp(vCoverA.x.add(vCoverA.y).add(vCoverA.w), 0, 1);
      const shadedCanopy = canopy.mul(mix(float(1), float(CANOPY_SHADE), treeCover.mul(this.hazeOn)));
      const underTrees = this.treesShown.mul(float(1).sub(smoothstep(TREE_NEAR_M[0], TREE_NEAR_M[1], vDrawn.sub(cameraPosition).length()))).mul(treeCover);
      const withPlants = mix(shadedCanopy, v3(LITTER), underTrees.mul(0.9));
      const covered = select(this.plantsOn.greaterThan(0.5), withPlants, ground);
      const damp = covered.mul(float(1).sub(smoothstep(0.0005, 0.02, vWet).mul(0.25)));
      const tinted = mix(damp, vec3(0.35, 0.55, 0.85), vRain.mul(this.rainMapVisible).mul(0.45));
      // Cut and fill: pink where ground was taken away, green where it was laid down, on a log
      // scale from 1 cm to 10 m, over a pale neutral ground so the hillshade still reads.
      // Full colour at this.cutFillScale (set from the run: the 98th percentile of the change), a
      // square-root ramp so small changes show, and a pale neutral below a fiftieth of it.
      // Cut and fill each at full colour at their own 98th percentile (deposits are smaller than cuts).
      // Over a moving window (V2b) the baseline is taken off here, in the fragment, read from the four
      // cells round it (the vertex stage has no storage buffer to spare: its limit is 8).
      const CB = this.cfBase, bfx = vWorld.x.div(dx).sub(0.5), bfz = vWorld.z.div(dx).sub(0.5), bx0 = int(floor(bfx)), bz0 = int(floor(bfz)), btx = fract(bfx), btz = fract(bfz);
      const bAt = (a, b) => CB.element(at(bx0.add(a), bz0.add(b)));
      const baseHere = mix(mix(bAt(0, 0), bAt(1, 0), btx), mix(bAt(0, 1), bAt(1, 1), btx), btz);
      const changeShown = vChangeSmooth.sub(baseHere.mul(this.cfWindowOn));
      const tcf = abs(changeShown).div(max(select(changeShown.lessThan(0), this.cutFillScale, this.fillScale), 1e-4));
      const isCut = changeShown.lessThan(0);
      let cutFill = v3(CUTFILL_NEUTRAL);
      for (let k = 0; k < 4; k++) {
        // Each step blends in over a short range at its start (crisp bands, no aliasing); the
        // palest step fades in softly from CUTFILL_FIRST_FADE, so the many weak patches on slopes
        // read as a wash, not a speckle of outlined spots.
        const on = k === 0 ? smoothstep(CUTFILL_FIRST_FADE, CUTFILL_STEP_AT[0], tcf) : smoothstep(CUTFILL_STEP_AT[k] * 0.9, CUTFILL_STEP_AT[k], tcf);
        cutFill = mix(cutFill, select(isCut, v3(CUT_STEPS[k]), v3(FILL_STEPS[k])), on);
      }
      const soilCol = ramp(vSoil.div(SOIL_RAMP_MAX_M));
      // The map is drawn on paper: its ground colour mixed toward MAP_PAPER.
      const onPaper = mix(tinted, v3(MAP_PAPER), select(this.hazeOn.greaterThan(0.5), float(0), select(this.plantsOn.greaterThan(0.5), float(MAP_PAPER_MIX_PLANTS), float(MAP_PAPER_MIX))));
      // Plant overlays: what suits best (its community's colour, paler where it suits less), soil
      // water, heat load, land use (managed land hatched).
      const ov = vPlantOv, bestIdx = floor(ov.x), bestSuit = fract(ov.x).div(0.99);
      const commCol = select(bestIdx.equal(0), v3(SUMMER[0]), select(bestIdx.equal(1), v3(SUMMER[1]), select(bestIdx.equal(2), v3(SUMMER[2]), select(bestIdx.equal(3), v3(SUMMER[3]), v3(SUMMER[4])))));
      const suitsCol = select(bestIdx.lessThan(0), v3(BARE_EARTH), mix(v3([0.85, 0.84, 0.80]), commCol, smoothstep(0.1, 0.9, bestSuit)));
      const ramp3 = (r, t) => mix(mix(v3(r[0]), v3(r[1]), smoothstep(0, 0.5, t)), v3(r[2]), smoothstep(0.5, 1, t));
      const underQ = floor(ov.y), moist = fract(ov.y).div(0.999), vUnder = underQ.div(100);
      const moistCol = ramp3(MOIST_RAMP, moist), heatCol = ramp3(HEAT_RAMP, ov.z);
      const managed = ov.w.greaterThan(0.5), developed = managed.and(ov.w.lessThan(1.5));
      const hatch = smoothstep(0.35, 0.5, abs(fract(vWorld.x.add(vWorld.z).div(60)).sub(0.5)));   // 60 m diagonal stripes
      const landCol = select(managed, mix(select(developed, v3(LANDUSE_COLOURS.developed), v3(LANDUSE_COLOURS.managed)), v3([0.97, 0.95, 0.90]), hatch.mul(0.35)), v3(LANDUSE_COLOURS.natural));
      const underCol = select(vUnder.greaterThan(1.5), v3(UNDER_FULL), ramp3(UNDER_RAMP, vUnder));
      const siteCode = floor(ov.z), siteSuit = fract(ov.z).div(0.99), paleGround = mix(onPaper, v3([1, 1, 1]), 0.35);
      const siteCol = select(siteCode.equal(1), mix(v3(SITE_POOR), v3(SITE_GOOD), smoothstep(0, 0.8, siteSuit)), select(siteCode.equal(2), v3(SITE_STEEP), select(siteCode.equal(3), v3(SITE_NO_FOOD),
        select(siteCode.equal(4), v3(SITE_FLOODS), select(siteCode.equal(5), v3(SITE_LOW_FLOW), paleGround)))));
      // Ponds and meadows: -(1 + pond years / 100), 0 neither, 1 + meadow years / 200; split at +/- 0.5.
      const pondYears = abs(ov.z).sub(1).mul(100), my = ov.z.sub(1).mul(200);
      const pondCol = mix(v3(POND_NEW), v3(POND_OLD), smoothstep(0, POND_OLD_YR, pondYears));
      const meadowCol = select(my.lessThan(MEADOW_AGE_YR[0]), v3(MEADOW_AGES[0]), select(my.lessThan(MEADOW_AGE_YR[1]), v3(MEADOW_AGES[1]), select(my.lessThan(MEADOW_AGE_YR[2]), v3(MEADOW_AGES[2]), v3(MEADOW_AGES[3]))));
      // Read again in the fragment from the four cells round it (bilinear), so a pond's or meadow's
      // edge is a smooth line through the cells rather than the triangles' 10 m steps (Brad
      // 2026-12-06); their ages from the oldest of the four.
      let pondsCol = select(ov.z.lessThan(-0.5), pondCol, select(ov.z.greaterThan(0.5), meadowCol, paleGround));
      // The same, for the looks (V2b): the pond's and meadow's shares here and their ages.
      let lookPond = select(ov.z.lessThan(-0.5), float(1), float(0)), lookMeadow = select(ov.z.greaterThan(0.5), float(1), float(0)), lookPondYears = pondYears, lookMeadowYears = my;
      if (ovNode) {
        const fx = vWorld.x.div(dx).sub(0.5), fz = vWorld.z.div(dx).sub(0.5), x0 = int(floor(fx)), z0 = int(floor(fz)), tx = fract(fx), tz = fract(fz);
        const zs = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => ovNode.element(at(x0.add(a), z0.add(b))).z);
        const bil = (f) => mix(mix(f(zs[0]), f(zs[1]), tx), mix(f(zs[2]), f(zs[3]), tx), tz);
        const isPond = bil((v) => select(v.lessThan(-0.5), float(1), float(0))), isMeadow = bil((v) => select(v.greaterThan(0.5), float(1), float(0)));
        const oldest = min(min(zs[0], zs[1]), min(zs[2], zs[3])), ripest = max(max(zs[0], zs[1]), max(zs[2], zs[3]));
        const py = abs(oldest).sub(1).mul(100), mY = ripest.sub(1).mul(200);
        const pc = mix(v3(POND_NEW), v3(POND_OLD), smoothstep(0, POND_OLD_YR, py));
        const mc = select(mY.lessThan(MEADOW_AGE_YR[0]), v3(MEADOW_AGES[0]), select(mY.lessThan(MEADOW_AGE_YR[1]), v3(MEADOW_AGES[1]), select(mY.lessThan(MEADOW_AGE_YR[2]), v3(MEADOW_AGES[2]), v3(MEADOW_AGES[3]))));
        const edge = (q) => smoothstep(0.5 - POND_EDGE_SOFT, 0.5 + POND_EDGE_SOFT, q);
        pondsCol = mix(mix(paleGround, mc, edge(isMeadow)), pc, edge(isPond));
        lookPond = edge(isPond); lookMeadow = edge(isMeadow); lookPondYears = py; lookMeadowYears = mY;
      }
      // Time to the edge (x, s) on a log scale, with thin lines at the marks; grey where there is no
      // way out; the ground, paled, until it has been worked out. Stream order (y) in blues.
      const tEdge = ov.x, lt = log2(max(tEdge, 1)).mul(Math.log10(2));   // log10 s
      const tRamp = lt.sub(Math.log10(TIME_RAMP_S[0])).div(Math.log10(TIME_RAMP_S[1] / TIME_RAMP_S[0]));
      const fwT = max(fwidth(lt), 1e-6);
      let marks = float(0);
      for (const m of TIME_MARKS_S) marks = max(marks, float(1).sub(smoothstep(0.5, 1.1, abs(lt.sub(Math.log10(m))).div(fwT))));
      const timeCol = select(tEdge.lessThan(0), paleGround, select(tEdge.greaterThan(READING_NO_WAY_OUT * 0.5), v3(NO_WAY_OUT), mix(ramp(tRamp), vec3(0.15, 0.10, 0.08), marks.mul(0.6))));
      const ord = floor(ov.y.add(0.5));
      let orderCol = v3(ORDER_COLOURS[ORDER_COLOURS.length - 1]);
      for (let q = ORDER_COLOURS.length - 1; q >= 1; q--) orderCol = select(ord.equal(q), v3(ORDER_COLOURS[q - 1]), orderCol);
      orderCol = select(ord.lessThan(0.5), paleGround, orderCol);
      // The channel cells (x, the channel's share of the cell's width; 0 where there is none).
      const channelCol = select(ov.x.greaterThan(0), mix(v3(CHANNEL_NARROW), v3(CHANNEL_FULL), smoothstep(0, 1, ov.x)), paleGround);
      const plantOverlay = select(this.overlay.equal(14), channelCol, select(this.overlay.equal(12), timeCol, select(this.overlay.equal(13), orderCol,
        select(this.overlay.equal(5), suitsCol, select(this.overlay.equal(6), moistCol, select(this.overlay.equal(7), heatCol, select(this.overlay.equal(8), landCol, select(this.overlay.equal(9), underCol, select(this.overlay.equal(10), siteCol, pondsCol)))))))));
      const surface = select(this.overlay.greaterThan(4), plantOverlay, select(this.overlay.equal(3), cutFill, select(this.overlay.equal(4), soilCol, onPaper)));
      // Cut/fill keeps its colours clean: a softer light on it.
      const lit = surface.mul(select(this.overlay.equal(3).or(this.overlay.greaterThan(4)), light.mul(0.55).add(0.45), light)).toVar();
      // Streams by their flow on the map (z, m^3/s, already widened by flow; model/reading.js), over
      // the water look, cut / fill and soil: darker as the flow grows, on a log scale.
      const qS = ov.z, streamOn = this.streamsShown.mul(select(this.overlay.equal(0).or(this.overlay.equal(3)).or(this.overlay.equal(4)), float(1), float(0)));
      const qT = clamp(log2(max(qS, 1e-12)).sub(Math.log2(STREAM_FLOW_MIN_M3_PER_S)).div(Math.log2(STREAM_FLOW_MAX_M3_PER_S / STREAM_FLOW_MIN_M3_PER_S)), 0, 1);
      lit.assign(mix(lit, mix(v3(STREAM_LOW), v3(STREAM_HIGH), qT), smoothstep(STREAM_FLOW_MIN_M3_PER_S * 0.6, STREAM_FLOW_MIN_M3_PER_S, qS).mul(streamOn)));
      // Contours on the map (every this.contours m; 0 = off): thin lines, darker every fifth.
      const ci = max(this.contours, 1e-3), hc = vWorld.y.div(ci);
      // Distance to the nearest contour in screen pixels: |fract - 0.5| in contour units over fwidth.
      const fw = max(fwidth(hc), 1e-6);
      const dMinor = abs(fract(hc.add(0.5)).sub(0.5)).div(fw);
      const dIndex = abs(fract(hc.div(5).add(0.5)).sub(0.5)).mul(5).div(fw);
      const minorLine = float(1).sub(smoothstep(0.5, 1.0, dMinor)).mul(0.5);   // about 1 px
      const indexLine = float(1).sub(smoothstep(0.8, 1.3, dIndex)).mul(0.85);  // about 1.6 px
      const ink = vec3(0.36, 0.25, 0.16);
      lit.assign(mix(lit, ink, max(minorLine, indexLine).mul(select(this.contours.greaterThan(0), float(1), float(0)))));
      // The map looks (decision 125): the ground in greys by height (Venice) or near black lit faintly
      // in blue (cyanotype), shaded; forest a darker mottled texture rather than green; on the time
      // to the edge, its lines alone at LOOK_TIME_MARKS_S in LOOK_TIME_LINE (labelled by view/annotations.js).
      // On the water, its depth and speed, cut and fill, the time to the edge and the stream order; the
      // other overlays keep their own colours (stage C2: the cyanotype is the page's default, and they must still read).
      If(MAP_LOOK.greaterThan(0.5).and(this.overlay.lessThanEqual(3).or(this.overlay.equal(11)).or(this.overlay.equal(12)).or(this.overlay.equal(13))), () => {
        const th0 = clamp(vWorld.y.sub(LOOK_HEIGHTS.x).div(max(LOOK_HEIGHTS.y.sub(LOOK_HEIGHTS.x), 1)), 0, 1);
        const ridge = clamp(vRelief.div(LOOK_RELIEF_SPAN_M).mul(0.5).add(0.5), 0, 1);
        const th = th0.mul(LOOK_VALUE_MIX[0]).add(ridge.mul(LOOK_VALUE_MIX[1]));
        let grey = v3(rgb(VENICE_GREYS[0][1]));
        for (let q = 1; q < VENICE_GREYS.length; q++) grey = mix(grey, v3(rgb(VENICE_GREYS[q][1])), smoothstep(VENICE_GREYS[q - 1][0], VENICE_GREYS[q][0], th));
        const forestShare = select(this.plantsOn.greaterThan(0.5), treeCover, smoothstep(MEADOW_SLOPE[0], MEADOW_SLOPE[1], vSlope));
        const shade = mix(float(1), light.x, LOOK_HILLSHADE);
        const venice = grey.mul(shade).mul(float(1).sub(forestShare.mul(VENICE_FOREST_DARKEN).mul(m.mul(0.6).add(1))));
        const base = select(MAP_LOOK.equal(3), v3(rgb(CYAN_GROUND[1])), v3(rgb(CYAN_GROUND[0])));
        const relief = v3(rgb(CYAN_RELIEF)).mul(pow(max(light.x.sub(0.35), 0), 1.3).mul(CYAN_RELIEF_GAIN).add(ridge.mul(CYAN_RIDGE_LIGHT))).mul(float(1).sub(forestShare.mul(0.25).mul(m.mul(0.5).add(1))));
        // Close to the camera the relief light is lifted, and faint white contours every CYAN_CONTOUR_M
        // show the slopes; they fade where they would crowd (stage C1).
        const camDist = vDrawn.sub(cameraPosition).length();
        const close = float(1).sub(smoothstep(CYAN_CLOSE_M[0], CYAN_CLOSE_M[1], camDist)).mul(this.hazeOn);
        const hcT = vWorld.y.div(CYAN_CONTOUR_M), fwC = max(fwidth(hcT), 1e-6);
        const cLine = float(1).sub(smoothstep(0.5, 1.2, abs(fract(hcT.add(0.5)).sub(0.5)).div(fwC))).mul(float(1).sub(smoothstep(CYAN_CONTOUR_FADE[0], CYAN_CONTOUR_FADE[1], fwC)));
        const cyan = base.add(relief.mul(mix(float(1), float(CYAN_3D_RELIEF), this.hazeOn)).mul(close.mul(CYAN_CLOSE_LIFT).add(1))).add(vec3(1, 1, 1).mul(cLine.mul(CYAN_CONTOUR_ALPHA)));
        const lk = select(MAP_LOOK.equal(1), venice, cyan).toVar();
        // Time to the edge: lines only.
        const tE = ov.x, ltE = log2(max(tE, 1)).mul(Math.log10(2)), fwE = max(fwidth(ltE), 1e-6);
        let mk = float(0);
        for (const t of LOOK_TIME_MARKS_S) mk = max(mk, float(1).sub(smoothstep(0.6, 1.4, abs(ltE.sub(Math.log10(t))).div(fwE))));
        // Not in the water's colour (it keeps the one accent): white in Venice, the cyanotypes' magenta
        // construction lines. In 3D only: on the map view/annotations.js draws them as smoothed lines.
        const accent = select(MAP_LOOK.equal(1), v3(rgb(LOOK_TIME_LINE[0])), v3(rgb(LOOK_TIME_LINE[1])));
        lk.assign(mix(lk, accent, mk.mul(0.85).mul(this.lookTimeLines).mul(select(this.overlay.equal(12).and(tE.greaterThan(0)), float(1), float(0)))));
        // Bare ground (plant cover under about LOOK_BARE_COVER) a little lighter and greyer, so a
        // clearing reads and fills in as the plants come back (V2, T4).
        const allCover = clamp(vCoverA.x.add(vCoverA.y).add(vCoverA.z).add(vCoverA.w).add(vCoverW), 0, 1);
        const bare = float(1).sub(smoothstep(LOOK_BARE_COVER * 0.5, LOOK_BARE_COVER, allCover)).mul(this.plantsOn);
        lk.assign(mix(lk, lk.mul(0.6).add(v3(LOOK_BARE_GREY)), bare.mul(LOOK_BARE_SHARE)));
        // Cut and fill (V2, T2): as light on the dark ground, cut magenta, fill near-white, stronger the
        // more the ground changed (the editor's scale: full at the run's 98th percentile).
        const cfOn = smoothstep(CUTFILL_FIRST_FADE, 1, tcf).mul(select(this.overlay.equal(3), float(1), float(0)));
        // A tint, not a cover (V2c): at most LOOK_CUT_ALPHA / LOOK_FILL_ALPHA over the shaded ground, so
        // the slopes stay dark with a magenta cast and the channels go white; times cfStrength (a film's).
        const cfAlpha = select(isCut, float(LOOK_CUT_ALPHA), float(LOOK_FILL_ALPHA));
        lk.assign(mix(lk, select(isCut, v3(rgb(LOOK_CUT)), v3(rgb(LOOK_FILL))), min(cfOn.mul(cfAlpha).mul(this.cfStrength), 1)));
        // Beaver ponds and meadows (V2b): a pond as pale-blue light the way water is (dimmer as it ages),
        // a meadow a faint near-white hatch (fainter as it ages), no other hue; the dams are strokes
        // on the annotations' canvas (main.js).
        const onPonds = select(this.overlay.equal(11), float(1), float(0));
        const hT = vWorld.x.add(vWorld.z).div(LOOK_HATCH_M), fwH = max(fwidth(hT), 1e-6);
        const hatchLine = float(1).sub(smoothstep(0.5, 1.2, abs(fract(hT.add(0.5)).sub(0.5)).div(fwH))).mul(float(1).sub(smoothstep(0.15, 0.35, fwH)));
        const meadowAge = select(lookMeadowYears.lessThan(MEADOW_AGE_YR[0]), float(1), select(lookMeadowYears.lessThan(MEADOW_AGE_YR[1]), float(0.8), select(lookMeadowYears.lessThan(MEADOW_AGE_YR[2]), float(0.6), float(0.45))));
        lk.assign(mix(lk, v3(rgb(LOOK_FILL)), hatchLine.mul(lookMeadow).mul(meadowAge).mul(LOOK_MEADOW_HATCH).mul(onPonds)));
        lk.assign(mix(lk, mix(v3(rgb(CYAN_FLOOD[1])), v3(rgb(CYAN_FLOOD[0])), smoothstep(0, POND_OLD_YR, lookPondYears)), lookPond.mul(onPonds)));
        // Stream order (V1): the streams as light, brighter by order; drawn here where the look has no
        // ink (made-up hills), else the ink draws them by order (setInkedStreams).
        const ordT = clamp(ord.sub(1).div(5), 0, 1);
        lk.assign(mix(lk, v3(rgb(CYAN_WATER[1])).mul(mix(float(LOOK_ORDER_DIM), float(1), ordT)), select(this.overlay.equal(13).and(ord.greaterThan(0.5)), this.lookOrderCells, float(0))));
        lit.assign(lk);
      });
      // Aerial haze with distance in the 3D view.
      const dist = vDrawn.sub(cameraPosition).length();
      const haze = float(1).sub(exp(max(dist.sub(this.hazeStart), 0).div(this.hazeDistance.negate()))).mul(HAZE_MAX).mul(this.hazeOn);
      lit.assign(mix(lit, select(MAP_LOOK.greaterThan(0.5), this.lookHaze, vec3(HAZE_COLOUR[0], HAZE_COLOUR[1], HAZE_COLOUR[2])), haze));
      // Brush cursor: a thin ring at the radius and a faint tint inside.
      const d = vWorld.xz.sub(pick.xz).length();
      const r = this.brushRadius;
      const width = max(r.mul(0.012), dx * 0.8);
      const ring = float(1).sub(smoothstep(0, width, abs(d.sub(r))));
      const inside = select(d.lessThan(r), float(0.08), float(0));
      const show = select(pick.w.greaterThan(0.5).and(this.cursorVisible.greaterThan(0.5)), float(1), float(0));
      const cursor = vec3(1.0, 0.78, 0.39);
      return mix(lit, cursor, clamp(ring.mul(0.85).add(inside), 0, 1).mul(show));
    })();
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false;   // heights live on the GPU, so CPU bounds would be wrong
    return mesh;
  }

  _buildCameras(L) {
    const dom = this.canvas;
    for (const c of [this.orbitControls, this.planControls]) c?.dispose();
    // Aim at the middle of the landscape's height range (drawn heights), so high ground is framed
    // rather than pushed off the bottom of the view.
    const mid = this._midHeight();
    const centre = new Vector3(L / 2, mid, L / 2);

    this.orbitCamera = new PerspectiveCamera(40, 1, 5, 20 * L);
    this.orbitCamera.position.set(L * 0.5, mid + L * 0.55, L * 1.3);
    this.orbitControls = new OrbitControls(this.orbitCamera, dom);
    this.orbitControls.target.copy(centre);
    this.orbitControls.maxPolarAngle = Math.PI * 0.495;
    this.orbitControls.minDistance = 50;
    this.orbitControls.maxDistance = 6 * L;
    this.orbitControls.enableDamping = false;
    this.orbitControls.update();

    this.planCamera = new OrthographicCamera(-L / 2, L / 2, L / 2, -L / 2, 1, 200000);
    this.planCamera.up.set(0, 0, -1);           // north (z = 0) at the top of the screen
    this.planCamera.position.set(L / 2, 100000, L / 2);
    this.planCamera.lookAt(centre);
    this.planControls = new OrbitControls(this.planCamera, dom);
    this.planControls.target.copy(centre);
    this.planControls.enableRotate = false;
    this.planControls.screenSpacePanning = true;
    this.planControls.minZoom = 0.5;
    this.planControls.maxZoom = 200;
    this.planControls.update();
    this._extent = L;
    this.setBrushTool(this._brushTool ?? false);
    this.resize(this._w ?? dom.clientWidth, this._h ?? dom.clientHeight);
  }

  get camera() { return this.mode === 'plan' ? this.planCamera : this.orbitCamera; }

  // The landscape's height range (m), for framing; the view is reset to fit it.
  setHeightRange(lo, hi) { this._range = [lo, hi]; this.resetView(); }
  _midHeight() { const r = this._range ?? [0, 0]; return (r[0] + r[1]) / 2 * this.exaggeration.value; }
  // Back to the starting 3D and map views (key 0).
  resetView() { if (this._extent) this._buildCameras(this._extent); this.setMode(this.mode); }

  setMode(mode) {
    if (mode !== 'orbit' && mode !== 'plan') throw new Error(`TerrainView: unknown view "${mode}"`);
    this.mode = mode;
    this.hazeOn.value = mode === 'orbit' ? 1 : 0;   // a map has no haze
    this._showWater();
    if (this.orbitControls) {
      this.orbitControls.enabled = mode === 'orbit';
      this.planControls.enabled = mode === 'plan';
    }
  }

  // With a brush tool, the left button sculpts; the right button turns (or pans the map).
  setBrushTool(isBrush) {
    this._brushTool = isBrush;
    if (!this.orbitControls) return;
    this.orbitControls.mouseButtons = isBrush
      ? { LEFT: -1, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }
      : { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    this.planControls.mouseButtons = isBrush
      ? { LEFT: -1, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }
      : { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    // Touch (decision 64): one finger turns the view (pans the map), or uses the tool when one is
    // chosen; two fingers pan and pinch to zoom, and a twist turns the 3D view (_twist).
    this.orbitControls.touches = { ONE: isBrush ? -1 : TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    this.planControls.touches = { ONE: isBrush ? -1 : TOUCH.PAN, TWO: TOUCH.DOLLY_PAN };
  }

  // Two fingers twisting turn the 3D view about the point it looks at (OrbitControls pans and
  // zooms with two fingers but does not turn). The map keeps north up.
  _twist(canvas) {
    const touches = new Map();
    let angle = null;
    const pairAngle = () => { const [a, b] = [...touches.values()]; return Math.atan2(b.y - a.y, b.x - a.x); };
    canvas.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') return; touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); angle = touches.size === 2 ? pairAngle() : null; });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size !== 2 || angle === null || this.mode !== 'orbit' || !this.orbitControls?.enabled) return;
      const a = pairAngle();
      let d = a - angle; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
      angle = a;
      const t = this.orbitControls.target, p = this.orbitCamera.position, c = Math.cos(-d), s = Math.sin(-d);
      const x = p.x - t.x, z = p.z - t.z;
      p.x = t.x + x * c - z * s; p.z = t.z + x * s + z * c;
      this.orbitControls.update();
      this.twisted = (this.twisted ?? 0) + d;
    });
    const up = (e) => { if (e.pointerType !== 'touch') return; touches.delete(e.pointerId); angle = touches.size === 2 ? pairAngle() : null; };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  }

  setPlants(on) { this.plantsOn.value = on ? 1 : 0; }
  setContours(intervalM) { this.contours.value = Math.max(0, intervalM); }
  // Cut and fill over a moving window (V2b, Claude (hub): over long runs the change since the start
  // saturates): the change since a baseline taken `years` ground-years ago (null or 0: since the
  // landscape was made, the page's meaning). A ring of CUTFILL_RING snapshots of the ground's change,
  // one every years / (CUTFILL_RING - 1); the baseline the newest at least `years` old (the oldest
  // until then). tickCutFill(groundYears) each frame keeps it.
  setCutFillWindow(years, groundYears = 0) {
    this._cfDispose?.();
    if (!(years > 0) || !this.terrain) { this.cfWindow = null; this.cfWindowOn.value = 0; return; }
    const n = this.terrain.size * this.terrain.size, Z = this.terrain.change;
    const ring = Array.from({ length: CUTFILL_RING }, () => ({ buf: instancedArray(n, 'float'), at: groundYears }));
    const copy = (src, dst) => Fn(() => { const i = instanceIndex; If(i.lessThan(n), () => { dst.element(i).assign(src.element(i)); }); })().compute(n);
    const w = { years, every: years / (CUTFILL_RING - 1), ring, last: groundYears, next: 0, base: -1,
      snap: ring.map((r) => copy(Z, r.buf)), use: ring.map((r) => copy(r.buf, this.cfBase)) };
    for (const k of w.snap) this.renderer.compute(k);
    this.cfWindow = w; this.cfWindowOn.value = 1;
    this._cfDispose = () => { for (const r of ring) r.buf.value.dispose?.(); this._cfDispose = null; };
    this.tickCutFill(groundYears);
  }
  tickCutFill(groundYears) {
    const w = this.cfWindow; if (!w) return;
    if (groundYears - w.last >= w.every) { w.ring[w.next].at = groundYears; this.renderer.compute(w.snap[w.next]); w.next = (w.next + 1) % w.ring.length; w.last = groundYears; }
    let pick = -1, at = -Infinity, oldest = 0;
    w.ring.forEach((r, q) => { if (r.at <= groundYears - w.years && r.at > at) { at = r.at; pick = q; } if (r.at < w.ring[oldest].at) oldest = q; });
    if (pick < 0) pick = oldest;
    if (pick !== w.base) { this.renderer.compute(w.use[pick]); w.base = pick; }
  }
  async readCutFillBase() { return this.cfWindow ? new Float32Array(await this.renderer.getArrayBufferAsync(this.cfBase.value)) : null; }
  setCutFillScale(cut, fill = cut) { this.cutFillScale.value = Math.max(1e-3, cut); this.fillScale.value = Math.max(1e-3, fill); }
  // Metres of ground per CSS pixel in the map view (for the scale bar).
  // The map showing widthM metres across a frame of this aspect (null: the whole fit, zoom 1), from
  // the plan camera's own frustum for the aspect: contain with a margin in the editor's colours,
  // cover in a look (V2: render_movie took the editor's fit, so a look's map showed half its width).
  // Returns the width shown, m.
  setMapWidth(widthM, aspect) {
    const c = this.planCamera;
    this._fitCameras(aspect);
    const full = c.right - c.left;
    c.zoom = widthM > 0 ? full / widthM : 1;
    c.updateProjectionMatrix();
    return full / c.zoom;
  }
  mapMetresPerPixel(cssWidth) {
    const c = this.planCamera;
    return c ? (c.right - c.left) / c.zoom / Math.max(cssWidth, 1) : 0;
  }
  setExaggeration(x) {
    const before = this._midHeight();
    this.exaggeration.value = x; this._placeSprings(); this._placeLodges(); this._placeLeaf(); if (this._leaf) this.setLeafProgress(1);
    // Keep looking at the same part of the landscape when heights are drawn taller or flatter.
    if (this.orbitControls) {
      const dy = this._midHeight() - before;
      this.orbitControls.target.y += dy; this.orbitCamera.position.y += dy; this.orbitControls.update();
    }
  }
  setBrushRadius(r) { this.brushRadius.value = r; }
  setCursorVisible(on) { this.cursorVisible.value = on ? 1 : 0; }

  resize(w, h) {
    this._w = w; this._h = h;
    this.renderer.setSize(w, h, false);
    this._fitCameras(w / h);
  }

  _fitCameras(aspect) {
    if (!this.orbitCamera) return;
    this.orbitCamera.aspect = aspect;
    this.orbitCamera.updateProjectionMatrix();
    // The map looks fill the frame with the ground (cover); the editor's own shows the whole square
    // with a little margin round it.
    const cover = !!this.mapLook;
    const half = this._extent / 2 * (cover ? 1 : 1.04);
    const hw = (aspect >= 1) !== cover ? half * aspect : half, hh = (aspect >= 1) !== cover ? half : half / aspect;
    Object.assign(this.planCamera, { left: -hw, right: hw, top: hh, bottom: -hh });
    this.planCamera.updateProjectionMatrix();
  }

  // Pointer ray in model space (metres, heights unexaggerated). ndc in [-1, 1].
  rayFromNdc(ndc) {
    this.raycaster.setFromCamera(new Vector2(ndc.x, ndc.y), this.camera);
    const { origin, direction } = this.raycaster.ray;
    const e = this.exaggeration.value;
    return { origin: new Vector3(origin.x, origin.y / e, origin.z), direction: new Vector3(direction.x, direction.y / e, direction.z).normalize() };
  }

  // The map's cover legend (null when plant cover is not drawn on the map).
  // The legend of the depth, speed and stream order overlays in a look (V1): the editor's own words,
  // the look's light (as the shaders draw them); null for the others.
  lookLegend() {
    const k = this.overlay.value;
    if (!this.mapLook || !(k === 1 || k === 2 || k === 3 || k === 11 || k === 13)) return null;
    if (k === 11) {   // the editor's words; the meadows' hatch as a line, fainter with age
      const fill = rgb(LOOK_FILL), faint = (a) => fill.map((c) => c * a);
      return { title: 'beaver ponds and meadows', entries: [{ name: 'pond, new', rgb: rgb(CYAN_FLOOD[1]) }, { name: `pond, ${POND_OLD_YR} years or more`, rgb: rgb(CYAN_FLOOD[0]) },
        { name: `meadow, drained under ${MEADOW_AGE_YR[0]} years ago`, rgb: faint(1) }, { name: `meadow, ${MEADOW_AGE_YR[0]} to ${MEADOW_AGE_YR[1]} years`, rgb: faint(0.8) },
        { name: `meadow, ${MEADOW_AGE_YR[1]} to ${MEADOW_AGE_YR[2]} years`, rgb: faint(0.6) }, { name: `meadow, over ${MEADOW_AGE_YR[2]} years`, rgb: faint(0.45) }] };
    }
    if (k === 3) return { title: 'cut and fill', entries: [{ name: 'worn away', rgb: rgb(LOOK_CUT) }, { name: 'laid down', rgb: rgb(LOOK_FILL) }] };
    const dim = rgb(CYAN_FLOOD[0]).map((c) => c * LOOK_LIGHT_DIM), light = (t) => dim.map((c) => c + (1 - c) * Math.min(1, Math.max(0, t)));
    if (k === 1) return { title: 'water depth', entries: [['1 mm', 1e-3], ['1 cm', 1e-2], ['10 cm', 0.1], ['1 m', 1], ['10 m or more', 10]].map(([name, d]) => ({ name, rgb: light((Math.log10(d) - DEPTH_RAMP_LOG10[0]) / (DEPTH_RAMP_LOG10[1] - DEPTH_RAMP_LOG10[0])) })) };
    if (k === 2) return { title: 'water speed', entries: [['still', 0], ['1 m/s', 1], ['2 m/s', 2], ['3 m/s or faster', 3]].map(([name, v]) => ({ name, rgb: light(v / SPEED_RAMP_MAX_M_PER_S) })) };
    const top = this._topOrder ?? 6, pale = rgb(CYAN_WATER[1]);
    return { title: 'stream order', entries: ORDER_NAMES.slice(0, Math.max(1, Math.min(top, ORDER_NAMES.length))).map((name, q) => ({ name, rgb: pale.map((c) => c * (LOOK_ORDER_DIM + (1 - LOOK_ORDER_DIM) * (top > 1 ? q / (top - 1) : 1))) })) };
  }
  mapLegend() {
    const k = this.overlay.value;
    if (k === 5) return { title: 'suits best', entries: [...COMMUNITY_NAMES.map((name, q) => ({ name, rgb: SUMMER[q] })), { name: 'nothing suits', rgb: BARE_EARTH }] };
    if (k === 6) return { title: 'soil water', entries: [{ name: 'dry', rgb: MOIST_RAMP[0] }, { name: 'damp', rgb: MOIST_RAMP[1] }, { name: 'full', rgb: MOIST_RAMP[2] }] };
    if (k === 7) return { title: 'sun and heat', entries: [{ name: 'cool (north-east)', rgb: HEAT_RAMP[0] }, { name: 'middling', rgb: HEAT_RAMP[1] }, { name: 'hot (south-west)', rgb: HEAT_RAMP[2] }] };
    if (k === 9) return { title: 'water under the ground', entries: [{ name: 'deep below', rgb: UNDER_RAMP[0] }, { name: 'partway up', rgb: UNDER_RAMP[1] }, { name: 'near the surface', rgb: UNDER_RAMP[2] }, { name: 'full and seeping up', rgb: UNDER_FULL }] };
    if (k === 10) return { title: 'where beavers could build', entries: [{ name: 'a good place for a dam', rgb: SITE_GOOD }, { name: 'a poor place', rgb: SITE_POOR }, { name: 'too steep', rgb: SITE_STEEP }, { name: 'no trees close by', rgb: SITE_NO_FOOD }, { name: 'floods would wash it away', rgb: SITE_FLOODS }, { name: 'too much water to dam', rgb: SITE_LOW_FLOW }] };
    if (k === 11) return { title: 'beaver ponds and meadows', entries: [{ name: 'pond, new', rgb: POND_NEW }, { name: `pond, ${POND_OLD_YR} years or more`, rgb: POND_OLD }, { name: `meadow, drained under ${MEADOW_AGE_YR[0]} years ago`, rgb: MEADOW_AGES[0] }, { name: `meadow, ${MEADOW_AGE_YR[0]} to ${MEADOW_AGE_YR[1]} years`, rgb: MEADOW_AGES[1] }, { name: `meadow, ${MEADOW_AGE_YR[1]} to ${MEADOW_AGE_YR[2]} years`, rgb: MEADOW_AGES[2] }, { name: `meadow, over ${MEADOW_AGE_YR[2]} years`, rgb: MEADOW_AGES[3] }] };
    if (k === 12) return { title: 'time to the edge', entries: [...TIME_LEGEND.map(([name, s]) => ({ name, rgb: rampRgb(Math.log10(s / TIME_RAMP_S[0]) / Math.log10(TIME_RAMP_S[1] / TIME_RAMP_S[0])) })), { name: 'no way out', rgb: NO_WAY_OUT }] };
    if (k === 14) return { title: 'stream channels', entries: [{ name: 'a narrow channel', rgb: CHANNEL_NARROW }, { name: 'a channel as wide as the cell', rgb: CHANNEL_FULL }] };
    if (k === 13) return { title: 'stream order', entries: ORDER_COLOURS.map((rgb, q) => ({ name: ORDER_NAMES[q], rgb })) };
    if (k === 1) return { title: 'water depth', entries: [['1 mm', 1e-3], ['1 cm', 1e-2], ['10 cm', 0.1], ['1 m', 1], ['10 m or more', 10]].map(([name, d]) => ({ name, rgb: rampRgb((Math.log10(d) - DEPTH_RAMP_LOG10[0]) / (DEPTH_RAMP_LOG10[1] - DEPTH_RAMP_LOG10[0])) })) };
    if (k === 2) return { title: 'water speed', entries: [['still', 0], ['1 m/s', 1], ['2 m/s', 2], ['3 m/s or faster', 3]].map(([name, v]) => ({ name, rgb: rampRgb(v / SPEED_RAMP_MAX_M_PER_S) })) };
    if (k === 8) return { title: 'land use', entries: [{ name: 'natural', rgb: LANDUSE_COLOURS.natural }, { name: 'kept as meadow', rgb: LANDUSE_COLOURS.managed }, { name: 'built on', rgb: LANDUSE_COLOURS.developed }] };
    // Streams by their flow on the map (with the water look, cut and fill or soil): their two ends.
    const streams = this.streamsShown.value > 0.5 && (k === 0 || k === 3 || k === 4) ? [{ name: 'a small stream', rgb: STREAM_LOW }, { name: 'the largest flow on the map', rgb: STREAM_HIGH }] : [];
    if (this.plantsOn.value < 0.5 || k > 2) return streams.length ? { title: 'streams', entries: streams } : null;
    return { title: 'plant cover', entries: [...legendEntries(this.day.value, MAP_PAPER, MAP_PAPER_MIX_PLANTS), ...streams] };
  }
  setDayOfYear(d) { this.day.value = ((d % 365) + 365) % 365; }
  render() {
    this.time.value = performance.now() / 1000;
    this._preparePlants();
    this._sizeLeafMarker();
    this.renderer.render(this.scene, this.camera);
  }
  // Trees are drawn in the 3D view with plant cover on, over the water looks (not cut/fill or soil).
  _preparePlants() {
    this.lookTimeLines.value = this.mode === 'plan' ? 0 : 1;
    this.inkByOrder.value = this.overlay.value === 13 ? 1 : 0;
    this.lookOrderCells.value = this.inkMesh ? 0 : 1;
    if (this.orbitCamera) {
      const d = this.orbitCamera.position.distanceTo(this.orbitControls.target);
      this.hazeStart.value = d + Math.min(HAZE_BEYOND_TARGET_M, HAZE_BEYOND_SHARE * d);
      this.hazeDistance.value = Math.min(HAZE_DISTANCE_M, Math.max(HAZE_CLOSE_MIN_M, HAZE_CLOSE_SCALE * d));
    }
    const ov = this.overlay.value;
    if (ov > 4 && ov < 12 && this.ecology) this.ecology.updateOverlay();
    if (ov === 14 && this.channel) this.channel.updateOverlay();
    // Reading the watershed: on the map, one-cell streams draw a few pixels wide (as the beaver sites).
    if (this.reading && (ov === 12 || ov === 13 || (this.streamsShown.value > 0.5 && (ov === 0 || ov === 3 || ov === 4)))) {
      const w = this.renderer.domElement.getBoundingClientRect().width || 1, pxPerCell = this.terrain.cellSize / this.mapMetresPerPixel(w), plan = this.mode === 'plan';
      const cells = (px) => Math.min(STREAM_MAX_CELLS, Math.max(0, (px / pxPerCell - 1) / 2));
      if (ov === 12) this.reading.update('edgetime');
      else if (ov === 13) this.reading.update('order', { dilate: plan ? Math.round(cells(SITE_LINE_PX)) : 0 });
      else this.reading.update('streams', { widenMin: cells(STREAM_PX[0]), widenMax: cells(STREAM_PX[1]) });
    }
    if ((this.overlay.value === 10 || this.overlay.value === 11) && this.beaver) {
      // On the map, streams one cell wide draw about SITE_LINE_PX wide.
      let dilate = 0;
      if (this.mode === 'plan' && this.overlay.value === 10) {
        const w = this.renderer.domElement.getBoundingClientRect().width || 1, pxPerCell = this.terrain.cellSize / this.mapMetresPerPixel(w);
        dilate = Math.min(3, Math.max(0, Math.round((SITE_LINE_PX / pxPerCell - 1) / 2)));
      }
      this.beaver.updateOverlay(this.overlay.value === 11 ? 'ponds' : 'sites', dilate);
    }
    if (this.plants) {
      const show = this.mode === 'orbit' && (!this.mapLook || this.treeLook.value > 0.5) && this.plantsOn.value > 0.5 && this.overlay.value <= 2 && this.plantsDrawn !== false
        && this.plants.inReach(this.orbitControls.target, this.orbitCamera.position);
      this.plants.group.visible = show;
      this.treesShown.value = show ? 1 : 0;
      if (show) this.plants.update(this.orbitControls.target, this.orbitCamera.position);
      // Grass and reeds with the trees, and only with the camera near the ground (decision 71).
      const grass = this.grass && this.mode === 'orbit' && !this.mapLook && this.plantsOn.value > 0.5 && this.overlay.value <= 2 && this.plantsDrawn !== false && this.grass.inReach(this.orbitControls.target, this.orbitCamera.position);
      if (this.grass) { this.grass.mesh.visible = !!grass; if (grass) this.grass.update(this.orbitCamera.position); }
    }
  }

  // Render one frame into an offscreen target and read its pixels (checks only).
  async renderToPixels(w, h) {
    // The same pixels as the canvas: the colours are written as authored (the canvas draws without
    // three.js's sRGB conversion, see main.js), so stills match the screen.
    const rt = new RenderTarget(w, h);
    const keep = [this._w, this._h];
    this._fitCameras(w / h);
    this.renderer.setRenderTarget(rt);
    this._preparePlants();
    this._sizeLeafMarker(w, h);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    const px = await this.renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h);
    rt.dispose();
    this._fitCameras(keep[0] / keep[1]);
    return new Uint8Array(px.buffer, px.byteOffset, px.byteLength).slice();
  }
}
