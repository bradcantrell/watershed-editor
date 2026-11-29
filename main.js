// Wires the three layers together: model (terrain and water on the GPU),
// view (drawing them) and interface (sidebar, keys, pointer). Also exposes
// window.watershed for the headless checks in dev/checks/.

import { WebGPURenderer } from 'three';
import { Terrain } from './model/terrain.js';
import { Water } from './model/water.js';
import { Erosion } from './model/erosion.js';
import { LongTerm } from './model/longterm.js';
import { conditionDem } from './model/fill.js';
import * as C from './model/constants.js';
import { TerrainView, DEFAULT_VERTICAL_EXAGGERATION } from './view/terrainView.js';
import { Sidebar, Pointer } from './interface/sidebar.js';

const SCULPT_TOOLS = new Set(['raise', 'lower', 'smooth', 'flatten']);
const STROKE_TOOLS = new Set([...SCULPT_TOOLS, 'rain']);
const CURSOR_TOOLS = new Set([...STROKE_TOOLS, 'spring']);
const TOOL_KEYS = ['look', 'raise', 'lower', 'smooth', 'flatten', 'rain', 'spring'];
const READOUT_INTERVAL_MS = 500;   // how often the readout is refreshed; chosen

async function start() {
  const canvas = document.getElementById('view');
  const state = {
    tool: 'look', running: true, waterRunning: true, waterSteps: C.WATER_STEPS_PER_FRAME, groundMode: 'storm',
    last: performance.now(), frameMs: 0, readout: null, readoutAt: 0, readoutBusy: false,
  };

  if (!navigator.gpu) throw new Error('This browser has no WebGPU. Use a recent Chrome or Edge on a computer with a graphics card.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU is present but found no graphics adapter.');
  const info = adapter.info ?? {};
  const adapterInfo = { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description, isFallbackAdapter: !!info.isFallbackAdapter };

  const renderer = new WebGPURenderer({ canvas, antialias: true, powerPreference: 'high-performance', trackTimestamp: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  await renderer.init();
  if (!renderer.backend.isWebGPUBackend) throw new Error('three.js fell back to WebGL. This editor needs WebGPU.');

  const view = new TerrainView(renderer, canvas);
  let terrain = null, water = null, erosion = null, longTerm = null, sidebar = null;
  const erosionSettings = { on: true, morph: C.MORPH_FACTOR_DEFAULT, annualRainMm: C.ANNUAL_RAINFALL_DEFAULT_MM, law: 'shear', speedup: C.NATURE_SPEEDUP_DEFAULT };
  function applyErosionLaw() {
    if (erosionSettings.law === 'classic') { erosion.setCapacityLaw({ law: 0 }); erosion.setCapacityCoeff(C.CAPACITY_COEFF_S_PER_M); }
    else erosion.setCapacityLaw({ law: 1, tauC: C.CRITICAL_SHEAR_PA, kT: C.SHEAR_TRANSPORT_COEFF });
    erosion.setSpeedup(erosionSettings.speedup);
  }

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
    if (!res.ok) throw new Error(`scene ${url}: ${res.status}`);
    const meta = await res.json();
    if (meta.format !== 'watershed-scene/1') throw new Error(`scene ${url}: unknown format "${meta.format}"`);
    const hr = await fetch(new URL(meta.heights, base));
    if (!hr.ok) throw new Error(`scene ${url}: heights ${hr.status}`);
    const heights = new Float32Array(await hr.arrayBuffer());
    if (heights.length !== meta.size * meta.size) throw new Error(`scene ${url}: ${heights.length} heights for a ${meta.size} grid`);
    return { meta, heights };
  }

  // Age generated hills with the long-term mode, erosion sped up, then bake the result into the heights.
  async function ageTerrain(years, speedup = C.GEN_AGE_SPEEDUP) {
    if (!(years > 0)) return;
    longTerm.reset(); longTerm.setStepYears(C.GEN_AGE_STEP_YEARS);
    longTerm.setErodibility({ kBr: C.LT_K_BR * speedup, kSed: C.LT_K_SED * speedup });
    const steps = Math.ceil(years / C.GEN_AGE_STEP_YEARS);
    for (let s = 0; s < steps; s += 10) { longTerm.step(Math.min(10, steps - s)); await renderer.backend.device.queue.onSubmittedWorkDone(); }
    const g = await terrain.readGround();
    conditionDem(g, terrain.size, terrain.openEdges, { maxDepth: C.BREACH_MAX_DEPTH_M, maxLength: C.BREACH_MAX_LENGTH_CELLS });
    terrain.setHeights(g);
    longTerm.reset(); longTerm.setErodibility({ kBr: C.LT_K_BR, kSed: C.LT_K_SED }); longTerm.setStepYears(C.LT_DT_YEARS);
  }

  async function newLandscape({ kind = 'generated', seed = C.DEFAULT_SEED, size = C.DEFAULT_GRID_SIZE, scene = null, ageYears = C.GEN_AGE_YEARS } = {}) {
    let loaded = null, cellSize = C.CELL_SIZE_M;
    if (kind === 'scene') {
      loaded = await loadScene(scene);
      size = loaded.meta.size; cellSize = loaded.meta.cellSize_m;
    }
    if (!terrain || terrain.size !== size || terrain.cellSize !== cellSize) {
      const brush = terrain?.brush;
      longTerm?.dispose();
      erosion?.dispose();
      water?.dispose();
      terrain?.dispose();
      terrain = new Terrain(renderer, size, cellSize);
      if (brush) terrain.setBrush(brush);
      water = new Water(renderer, terrain);
      erosion = new Erosion(renderer, terrain, water);
      longTerm = new LongTerm(renderer, terrain, erosion, water);
      view.attach(terrain, water);
      view.setBrushRadius(terrain.brush.radius);
    }
    setWalls({});   // a new landscape starts with every edge open
    if (kind === 'flat') terrain.makeFlat();
    else if (kind === 'generated') { await terrain.generate(seed); await ageTerrain(ageYears); }
    else if (kind === 'scene') terrain.setHeights(loaded.heights);
    else throw new Error(`unknown landscape "${kind}"`);
    water.reset();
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
    state.landscape = { kind, seed, size, cellSize, scene, meta: loaded?.meta ?? null };
  }

  function setTool(t) {
    if (!TOOL_KEYS.includes(t)) throw new Error(`unknown tool "${t}"`);
    state.tool = t;
    view.setBrushTool(STROKE_TOOLS.has(t) || t === 'spring');
    view.setCursorVisible(CURSOR_TOOLS.has(t));
    sidebar.show('tool', t);
  }
  function setView(mode) { view.setMode(mode); sidebar.show('view', mode); }
  function setBrush(b) {
    terrain.setBrush(b);
    view.setBrushRadius(terrain.brush.radius);
    sidebar.setParam('radius', terrain.brush.radius, false);
    sidebar.setParam('strength', Math.round(terrain.brush.strength * 100), false);
  }
  function setRain(on) { waterSettings.rainOn = on; water.setRain({ on }); sidebar.show('rain', on ? 'on' : 'off'); }
  // Walls on map edges: water cannot leave through a walled edge. (Pits are filled toward the
  // open edges only when a landscape is made, so walls added later can leave ponds behind them.)
  function setWalls(walls) {
    const open = { north: !walls.north, south: !walls.south, west: !walls.west, east: !walls.east };
    terrain.openEdges = open;
    water.setOpenEdges(open);
    sidebar.showFlags('walls', walls);
  }
  // Storms: the water model with event erosion. Long term: the landscape-evolution step (water paused).
  function setGroundMode(mode) {
    if (mode !== 'storm' && mode !== 'longterm') throw new Error(`unknown ground mode "${mode}"`);
    state.groundMode = mode;
    if (mode === 'longterm') { water.reset(); longTerm.setAnnualRainfall(erosionSettings.annualRainMm); }
    sidebar.show('groundMode', mode);
  }
  function setWaterRunning(on) { state.waterRunning = on; sidebar.show('waterRun', on ? 'run' : 'pause'); }
  function showSpeed() {
    const x = state.waterSteps * C.WATER_DT_S * 60;
    sidebar.showText('waterSteps', `${x.toFixed(0)}x`);
    if (erosion) sidebar.showText('morph', `${yearsPerMinute().toPrecision(2)} yr/min`);
    if (erosion) sidebar.showText('speedup', `x${erosionSettings.speedup}`);
  }
  // Years of ground change per minute of watching, at the frame rate actually reached.
  function yearsPerMinute() {
    const fps = state.frameMs > 0 ? Math.min(1000 / state.frameMs, 240) : 60;
    return erosion.yearsPerMinute(state.waterRunning ? state.waterSteps * C.WATER_DT_S : 0, fps);
  }

  sidebar = new Sidebar(document, {
    onChoose: (group, v) => {
      if (group === 'view') setView(v);
      else if (group === 'tool') setTool(v);
      else if (group === 'overlay') view.setOverlay(v);
      else if (group === 'rain') setRain(v === 'on');
      else if (group === 'rainWhere') { waterSettings.rainWhere = v; water.setRainWhere(v); view.setRainMapVisible(v === 'painted'); }
      else if (group === 'waterRun') state.waterRunning = v === 'run';
      else if (group === 'erosion') { erosionSettings.on = v === 'on'; erosion.setEnabled(erosionSettings.on); }
      else if (group === 'erosionLaw') { erosionSettings.law = v; applyErosionLaw(); }
      else if (group === 'groundMode') setGroundMode(v);
      else if (group === 'start') newLandscape({ kind: v, seed: Math.max(0, Math.floor(sidebar.param('seed') || 0)), size: sidebar.param('grid') });
    },
    onParam: (name, v) => {
      if (name === 'exaggeration') view.setExaggeration(v);
      else if (name === 'radius') setBrush({ radius: v });
      else if (name === 'strength') setBrush({ strength: v / 100 });
      else if (name === 'rainRate') { waterSettings.rainMmPerH = v; water.setRain({ mmPerH: v }); }
      else if (name === 'infiltration') { waterSettings.infiltration = v; water.setInfiltration(v); }
      else if (name === 'evaporation') { waterSettings.evaporation = v; water.setEvaporation(v); }
      else if (name === 'springQ') { waterSettings.springQ = v; water.setSpringDischarge(v); }
      else if (name === 'waterSteps') { state.waterSteps = v; showSpeed(); }
      else if (name === 'morph') { erosionSettings.morph = v; erosion.setMorphFactor(v); showSpeed(); }
      else if (name === 'speedup') { erosionSettings.speedup = v; applyErosionLaw(); showSpeed(); }
      else if (name === 'annualRain') { erosionSettings.annualRainMm = v; erosion.setAnnualRainfall(v); showSpeed(); }
    },
    onFlags: (name, f) => { if (name === 'walls') setWalls(f); },
    onAction: (a) => {
      if (a === 'drain') { water.reset(); erosion.reset(); }
      else if (a === 'clearSprings') { water.clearSprings(); state.springMarkers = []; view.setSprings([]); }
    },
    keys: {
      ...Object.fromEntries(TOOL_KEYS.map((t, k) => [String(k + 1), () => setTool(t)])),
      v: () => setView(view.mode === 'plan' ? 'orbit' : 'plan'),
      r: () => setRain(!waterSettings.rainOn),
      ' ': () => setWaterRunning(!state.waterRunning),
      '[': () => setBrush({ radius: terrain.brush.radius * 0.8 }),
      ']': () => setBrush({ radius: terrain.brush.radius * 1.25 }),
      ',': () => setBrush({ strength: terrain.brush.strength - 0.1 }),
      '.': () => setBrush({ strength: terrain.brush.strength + 0.1 }),
    },
  });

  const pointer = new Pointer(canvas, {
    wantsStroke: () => STROKE_TOOLS.has(state.tool),
    wantsClick: () => state.tool === 'spring',
    onStrokeStart: () => { pick(); if (SCULPT_TOOLS.has(state.tool)) terrain.beginStroke(); },
    onClick: () => placeSpring(),
  });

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
    state.springMarkers.push({ x: p.x, y: p.y, z: p.z });
    view.setSprings(state.springMarkers);
  }

  // One frame: pick under the pointer, use the tool, move the water, draw.
  function frame(dt) {
    if (CURSOR_TOOLS.has(state.tool)) {
      pick();
      if (pointer.stroking) {
        if (SCULPT_TOOLS.has(state.tool)) terrain.applyBrush(state.tool, dt);
        else if (state.tool === 'rain') water.paintRain(dt);
      }
    }
    if (state.waterRunning) {
      if (state.groundMode === 'longterm') longTerm.step(1);
      else water.step(state.waterSteps);
    }
    view.render();
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    view.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
  }
  window.addEventListener('resize', resize);

  // index.html?scene=scenes/<name>/scene.json opens an imported scene instead of generated hills.
  const startScene = new URLSearchParams(location.search).get('scene');
  if (startScene) await newLandscape({ kind: 'scene', scene: startScene });
  else await newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size: C.DEFAULT_GRID_SIZE });
  resize();
  setBrush({ radius: C.BRUSH_DEFAULT_RADIUS_M, strength: C.BRUSH_DEFAULT_STRENGTH });
  sidebar.setParam('exaggeration', DEFAULT_VERTICAL_EXAGGERATION, false);
  sidebar.setParam('waterSteps', state.waterSteps, false);
  sidebar.setParam('morph', erosionSettings.morph, false);
  sidebar.setParam('annualRain', erosionSettings.annualRainMm, false);
  sidebar.setParam('speedup', erosionSettings.speedup, false);
  showSpeed();
  setTool('look');
  setView('orbit');

  const clock = (s) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = Math.floor(s) % 60; return `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`; };
  function hud() {
    showSpeed();
    const L = (terrain.extent / 1000).toFixed(0), r = state.readout;
    const lines = [
      `<span class="hv">${terrain.size} x ${terrain.size}</span> cells, ${terrain.cellSize} m, ${L} km across`,
      `tool <span class="hv">${state.tool}</span>   view <span class="hv">${view.mode === 'plan' ? 'map' : '3D'}</span>   rain <span class="hv">${waterSettings.rainOn ? `${waterSettings.rainMmPerH} mm/h` : 'off'}</span>`,
      `water time <span class="hv">${clock(water.time)}</span>${state.waterRunning ? '' : ' (paused)'}`,
      state.groundMode === 'longterm'
        ? `long term <span class="hv">${Math.round(longTerm.years).toLocaleString()}</span> years of average weather (${erosionSettings.annualRainMm} mm of rain a year), ${C.LT_DT_YEARS} years a step`
        : erosion.enabled ? `ground time <span class="hv">${erosion.years.toFixed(1)}</span> years of rain (<span class="hv">${yearsPerMinute().toPrecision(2)}</span> per minute)` : 'erosion off',
      ...(erosion.enabled && erosion.timesNature() > 1.5 ? [`erosion <span class="hv">${Math.round(erosion.timesNature()).toLocaleString()}x</span> faster than nature`] : []),
    ];
    if (r) {
      lines.push(`flowing out at the edges <span class="hv">${r.discharge.total.toFixed(2)}</span> m&sup3;/s`);
      lines.push(`water on the land <span class="hv">${Math.round(r.stored).toLocaleString()}</span> m&sup3;`);
    }
    lines.push(`<span class="hv">${state.frameMs.toFixed(1)}</span> ms per frame`);
    sidebar.setHud(lines);
  }

  function loop(now) {
    const dt = (now - state.last) / 1000;
    state.last = now;
    state.frameMs = state.frameMs * 0.95 + dt * 1000 * 0.05;
    if (state.running) {
      frame(dt);
      if (now - state.readoutAt > READOUT_INTERVAL_MS && !state.readoutBusy) {
        state.readoutAt = now; state.readoutBusy = true;
        water.readout().then((r) => { state.readout = r; }).finally(() => { state.readoutBusy = false; });
      }
      hud();
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // Hooks for the headless checks. Not used by the page itself.
  window.watershed = {
    renderer, view, adapterInfo, constants: C,
    get terrain() { return terrain; },
    get water() { return water; },
    get erosion() { return erosion; },
    get longTerm() { return longTerm; },
    get state() { return state; },
    pointer, newLandscape, setTool, setView, setBrush, setRain, setWaterRunning, setWalls, setGroundMode, frame,
    pause() { state.running = false; },
    resume() { state.running = true; },
  };
}

start().then(() => { window.watershedReady = true; }, (err) => {
  console.error(err);
  window.watershedError = String(err?.stack || err);
  const el = document.getElementById('fatal');
  if (el) { el.hidden = false; el.textContent = String(err?.message || err); }
});
