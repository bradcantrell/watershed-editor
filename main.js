// Wires the three layers together: model (terrain on the GPU), view
// (drawing it) and interface (sidebar, keys, pointer). Also exposes
// window.watershed for the headless checks in dev/checks/.

import { WebGPURenderer } from 'three';
import { Terrain } from './model/terrain.js';
import * as C from './model/constants.js';
import { TerrainView, DEFAULT_VERTICAL_EXAGGERATION } from './view/terrainView.js';
import { Sidebar, Pointer } from './interface/sidebar.js';

const BRUSH_TOOLS = new Set(['raise', 'lower', 'smooth', 'flatten']);

async function start() {
  const canvas = document.getElementById('view');
  let sidebar;
  const state = { tool: 'look', running: true, last: performance.now(), frameMs: 0 };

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
  let terrain = null;

  function newLandscape({ kind = 'generated', seed = C.DEFAULT_SEED, size = C.DEFAULT_GRID_SIZE } = {}) {
    if (!terrain || terrain.size !== size) {
      const brush = terrain?.brush;
      terrain?.dispose();
      terrain = new Terrain(renderer, size);
      if (brush) terrain.setBrush(brush);
      view.attach(terrain);
      view.setBrushRadius(terrain.brush.radius);
    }
    if (kind === 'flat') terrain.makeFlat(); else if (kind === 'generated') terrain.generate(seed);
    else throw new Error(`unknown landscape "${kind}"`);
    state.landscape = { kind, seed, size };
  }

  function setTool(t) {
    state.tool = t;
    view.setBrushTool(BRUSH_TOOLS.has(t));
    view.setCursorVisible(BRUSH_TOOLS.has(t));
    sidebar.showTool(t);
  }
  function setView(mode) { view.setMode(mode); sidebar.showView(mode); }
  function setBrush(b) {
    terrain.setBrush(b);
    view.setBrushRadius(terrain.brush.radius);
    sidebar.showBrush(terrain.brush);
  }

  sidebar = new Sidebar(document, {
    onView: (v) => setView(v),
    onTool: (t) => setTool(t),
    onExaggeration: (x) => view.setExaggeration(x),
    onBrush: (b) => setBrush(b),
    onNew: (spec) => newLandscape(spec),
  });
  const pointer = new Pointer(canvas, {
    wantsStroke: () => BRUSH_TOOLS.has(state.tool),
    onStrokeStart: () => { pick(); terrain.beginStroke(); },
  });

  function pick() {
    if (!pointer.ndc) return;
    const ray = view.rayFromNdc(pointer.ndc);
    terrain.pickRay(ray.origin, ray.direction);
  }

  // One frame: pick under the pointer, sculpt if a stroke is on, draw.
  function frame(dt) {
    if (BRUSH_TOOLS.has(state.tool)) {
      pick();
      if (pointer.stroking) terrain.applyBrush(state.tool, dt);
    }
    view.render();
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    view.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
  }
  window.addEventListener('resize', resize);

  newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED, size: C.DEFAULT_GRID_SIZE });
  resize();
  setBrush({ radius: C.BRUSH_DEFAULT_RADIUS_M, strength: C.BRUSH_DEFAULT_STRENGTH });
  sidebar.showExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  setTool('look');
  setView('orbit');

  function loop(now) {
    const dt = (now - state.last) / 1000;
    state.last = now;
    state.frameMs = state.frameMs * 0.95 + dt * 1000 * 0.05;
    if (state.running) {
      frame(dt);
      const L = (terrain.extent / 1000).toFixed(0);
      sidebar.setHud([
        `<span class="hv">${terrain.size} x ${terrain.size}</span> cells, ${terrain.cellSize} m, ${L} km across`,
        `tool <span class="hv">${state.tool}</span>   view <span class="hv">${view.mode === 'plan' ? 'map' : '3D'}</span>`,
        `<span class="hv">${state.frameMs.toFixed(1)}</span> ms per frame`,
      ]);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // Hooks for the headless checks. Not used by the page itself.
  window.watershed = {
    renderer, view, adapterInfo, constants: C,
    get terrain() { return terrain; },
    get state() { return state; },
    pointer, newLandscape, setTool, setView, setBrush, frame,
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
