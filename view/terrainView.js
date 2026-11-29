// Draws the terrain straight from the model's height buffer: the vertex
// shader reads each vertex's height and neighbours from GPU storage, so
// nothing is copied to the CPU. Also owns the cameras (3D orbit and plan).

import {
  Scene, Color, Mesh, BufferGeometry, BufferAttribute, MeshBasicNodeMaterial,
  PerspectiveCamera, OrthographicCamera, Vector2, Vector3, Raycaster, RenderTarget, MOUSE, Group, CylinderGeometry,
} from 'three';
import {
  int, float, vec3, uniform, varying, normalize, dot, max, mix, smoothstep, clamp, abs, select, Fn, log2,
  vertexIndex,
} from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// View settings (not physics). All chosen.
export const DEFAULT_VERTICAL_EXAGGERATION = 2;  // x; chosen so 10 km of gentle relief reads in 3D
const SUN_DIRECTION = new Vector3(-1, 1.414, -1).normalize(); // toward the sun: from the north-west, 45 degrees up (map hillshade convention)
const AMBIENT = 0.32;                    // fraction of full light in shadow; chosen
const COLOUR_LOW_M = 0;                  // m; chosen, height of the lowest colour band
const COLOUR_HIGH_M = 900;               // m; chosen, height of the highest colour band
const BACKGROUND = 0x080810;             // the sediment interfaces' page colour
export const OVERLAYS = ['water', 'depth', 'speed', 'cutfill', 'soil'];
const CHANGE_RAMP_LOG10 = [-2, 1];       // log10 m; chosen, cut/fill colours run from 1 cm to 10 m
const SOIL_RAMP_MAX_M = 5;               // m; chosen, top of the soil-thickness colours
const WATER_DRAW_MIN_DEPTH_M = 0.001;    // m; chosen, thinner water is not drawn
const DEPTH_RAMP_LOG10 = [-3, 1];        // log10 m; chosen, the depth colours run from 1 mm to 10 m
const SPEED_RAMP_MAX_M_PER_S = 3;        // m/s; chosen, top of the speed colours
const SPRING_MARKER_HEIGHT_M = 120;      // m; chosen, so a spring shows from across the valley
const SPRING_MARKER_GEOMETRY = new CylinderGeometry(30, 30, SPRING_MARKER_HEIGHT_M, 16);
const SPRING_MARKER_MATERIAL = new MeshBasicNodeMaterial({ color: 0x66e0ff });

// Five-stop colour ramp (close to viridis), t in 0..1.
function ramp(t) {
  const c = [vec3(0.27, 0.00, 0.33), vec3(0.23, 0.32, 0.55), vec3(0.13, 0.57, 0.55), vec3(0.37, 0.79, 0.38), vec3(0.99, 0.91, 0.14)];
  const s = clamp(t, 0, 1).mul(4);
  let col = c[0];
  for (let k = 1; k < 5; k++) col = mix(col, c[k], clamp(s.sub(k - 1), 0, 1));
  return col;
}

// The water surface: the same grid as the terrain, lifted by the water depth.
function buildWaterMesh(geometry, terrain, water, ex, overlay) {
  const N = terrain.size, dx = terrain.cellSize;
  const H = terrain.heightReadOnly();
  const { depth, velocity } = water.heightNodes();
  const i = int(vertexIndex);
  const x = i.mod(N), y = i.div(N);
  const d = depth.element(i);
  const px = float(x).add(0.5).mul(dx), pz = float(y).add(0.5).mul(dx);
  const vDepth = varying(d, 'vWaterDepth');
  const vSpeed = varying(velocity.element(i).length(), 'vWaterSpeed');
  const mat = new MeshBasicNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.polygonOffset = true;           // keep thin water in front of the ground it lies on
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -8;
  mat.positionNode = vec3(px, H.element(i).add(terrain.changeReadOnly().element(i)).add(d).mul(ex), pz);
  mat.colorNode = Fn(() => {
    vDepth.lessThan(WATER_DRAW_MIN_DEPTH_M).discard();
    const natural = mix(vec3(0.30, 0.55, 0.70), vec3(0.05, 0.17, 0.36), smoothstep(0, 4, vDepth));
    const tDepth = log2(max(vDepth, 1e-6)).div(Math.log2(10)).sub(DEPTH_RAMP_LOG10[0]).div(DEPTH_RAMP_LOG10[1] - DEPTH_RAMP_LOG10[0]);
    const tSpeed = vSpeed.div(SPEED_RAMP_MAX_M_PER_S);
    return select(overlay.equal(0), natural, select(overlay.equal(1), ramp(tDepth), ramp(tSpeed)));
  })();
  mat.opacityNode = select(overlay.equal(0), smoothstep(0.001, 0.08, vDepth).mul(0.7).add(0.15), float(0.9));
  const mesh = new Mesh(geometry, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

export class TerrainView {
  constructor(renderer, canvas) {
    this.renderer = renderer;
    this.canvas = canvas;
    this.scene = new Scene();
    this.scene.background = new Color(BACKGROUND);
    this.exaggeration = uniform(DEFAULT_VERTICAL_EXAGGERATION);
    this.cursorVisible = uniform(1);
    this.brushRadius = uniform(300);
    this.overlay = uniform(0);
    this.overlayName = 'water';
    this.rainMapVisible = uniform(0);
    this.mode = 'orbit';
    this.raycaster = new Raycaster();
    this.mesh = null;
  }

  // (Re)build the meshes and cameras for a terrain model and its water.
  attach(terrain, water = null) {
    this.terrain = terrain;
    this.water = water;
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
    if (this.waterMesh) { this.scene.remove(this.waterMesh); this.waterMesh.material.dispose(); this.waterMesh = null; }
    this.mesh = this._buildMesh(terrain);
    this.scene.add(this.mesh);
    if (water) {
      this.waterMesh = buildWaterMesh(this.mesh.geometry, terrain, water, this.exaggeration, this.overlay);
      this.waterMesh.visible = this.overlay.value <= 2;
      this.scene.add(this.waterMesh);
    }
    this.setSprings([]);
    this._buildCameras(terrain.extent);
    this.setMode(this.mode);
  }

  // Colouring: the water as it looks ('water'), by 'depth' or 'speed'; or the ground by
  // 'cutfill' (erosion and deposition) or 'soil' thickness, with the water hidden.
  setOverlay(name) {
    const k = OVERLAYS.indexOf(name);
    if (k < 0) throw new Error(`TerrainView: unknown overlay "${name}"`);
    this.overlay.value = k;
    this.overlayName = name;
    if (this.waterMesh) this.waterMesh.visible = k <= 2;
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
    const vSoil = varying(Ts.element(i), 'vTerrainSoil');
    const px = float(x).add(0.5).mul(dx), pz = float(y).add(0.5).mul(dx);
    const k = ex.div(2 * dx);
    const normalV = vec3(hAt(x.sub(1), y).sub(hAt(x.add(1), y)).mul(k), 1, hAt(x, y.sub(1)).sub(hAt(x, y.add(1))).mul(k));
    const vNormal = varying(normalV, 'vTerrainNormal');
    const vWorld = varying(vec3(px, h, pz), 'vTerrainWorld');   // metres, unexaggerated
    const vRain = varying(this.water ? this.water.heightNodes().rainMap.element(i) : float(0), 'vTerrainRain');

    const mat = new MeshBasicNodeMaterial();
    mat.positionNode = vec3(px, h.mul(ex), pz);
    mat.colorNode = Fn(() => {
      const n = normalize(vNormal);
      const light = max(dot(n, vec3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z)), 0).mul(1 - AMBIENT).add(AMBIENT);
      const t = clamp(vWorld.y.sub(COLOUR_LOW_M).div(COLOUR_HIGH_M - COLOUR_LOW_M), 0, 1);
      const low = vec3(0.33, 0.42, 0.25), mid = vec3(0.60, 0.53, 0.38), high = vec3(0.74, 0.72, 0.69);
      const base = mix(mix(low, mid, smoothstep(0, 0.55, t)), high, smoothstep(0.5, 1, t));
      const tinted = mix(base, vec3(0.35, 0.55, 0.85), vRain.mul(this.rainMapVisible).mul(0.45));
      // Cut and fill: pink where ground was taken away, green where it was laid down, on a log
      // scale from 1 cm to 10 m; grey where nothing changed.
      const mag = clamp(log2(max(abs(vChange), 1e-6)).div(Math.log2(10)).sub(CHANGE_RAMP_LOG10[0]).div(CHANGE_RAMP_LOG10[1] - CHANGE_RAMP_LOG10[0]), 0, 1);
      const cutFill = mix(vec3(0.55, 0.55, 0.55), select(vChange.lessThan(0), vec3(0.93, 0.25, 0.60), vec3(0.20, 0.75, 0.30)), mag);
      const soilCol = ramp(vSoil.div(SOIL_RAMP_MAX_M));
      const surface = select(this.overlay.equal(3), cutFill, select(this.overlay.equal(4), soilCol, tinted));
      const lit = surface.mul(light).toVar();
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
  }

  setExaggeration(x) {
    const before = this._midHeight();
    this.exaggeration.value = x; this._placeSprings();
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
    const half = this._extent / 2 * 1.04;         // a little margin round the map
    const hw = aspect >= 1 ? half * aspect : half, hh = aspect >= 1 ? half : half / aspect;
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

  render() { this.renderer.render(this.scene, this.camera); }

  // Render one frame into an offscreen target and read its pixels (checks only).
  async renderToPixels(w, h) {
    const rt = new RenderTarget(w, h);
    const keep = [this._w, this._h];
    this._fitCameras(w / h);
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    const px = await this.renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h);
    rt.dispose();
    this._fitCameras(keep[0] / keep[1]);
    return new Uint8Array(px.buffer, px.byteOffset, px.byteLength).slice();
  }
}
