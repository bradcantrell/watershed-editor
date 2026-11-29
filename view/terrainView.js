// Draws the terrain straight from the model's height buffer: the vertex
// shader reads each vertex's height and neighbours from GPU storage, so
// nothing is copied to the CPU. Also owns the cameras (3D orbit and plan).

import {
  Scene, Color, Mesh, BufferGeometry, BufferAttribute, MeshBasicNodeMaterial,
  PerspectiveCamera, OrthographicCamera, Vector2, Vector3, Raycaster, RenderTarget, MOUSE,
} from 'three';
import {
  int, float, vec2, vec3, uniform, varying, normalize, dot, max, mix, smoothstep, clamp, abs, select, Fn,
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

export class TerrainView {
  constructor(renderer, canvas) {
    this.renderer = renderer;
    this.canvas = canvas;
    this.scene = new Scene();
    this.scene.background = new Color(BACKGROUND);
    this.exaggeration = uniform(DEFAULT_VERTICAL_EXAGGERATION);
    this.cursorVisible = uniform(1);
    this.brushRadius = uniform(300);
    this.mode = 'orbit';
    this.raycaster = new Raycaster();
    this.mesh = null;
  }

  // (Re)build the mesh and cameras for a terrain model.
  attach(terrain) {
    this.terrain = terrain;
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
    this.mesh = this._buildMesh(terrain);
    this.scene.add(this.mesh);
    this._buildCameras(terrain.extent);
    this.setMode(this.mode);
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

    const H = terrain.heightReadOnly();
    const pick = terrain.pickReadOnly().element(0);
    const ex = this.exaggeration;
    const hAt = (x, y) => H.element(clamp(y, int(0), int(N - 1)).mul(N).add(clamp(x, int(0), int(N - 1))));

    const i = int(vertexIndex);
    const x = i.mod(N), y = i.div(N);
    const h = H.element(i);
    const px = float(x).add(0.5).mul(dx), pz = float(y).add(0.5).mul(dx);
    const k = ex.div(2 * dx);
    const normalV = vec3(hAt(x.sub(1), y).sub(hAt(x.add(1), y)).mul(k), 1, hAt(x, y.sub(1)).sub(hAt(x, y.add(1))).mul(k));
    const vNormal = varying(normalV, 'vTerrainNormal');
    const vWorld = varying(vec3(px, h, pz), 'vTerrainWorld');   // metres, unexaggerated

    const mat = new MeshBasicNodeMaterial();
    mat.positionNode = vec3(px, h.mul(ex), pz);
    mat.colorNode = Fn(() => {
      const n = normalize(vNormal);
      const light = max(dot(n, vec3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z)), 0).mul(1 - AMBIENT).add(AMBIENT);
      const t = clamp(vWorld.y.sub(COLOUR_LOW_M).div(COLOUR_HIGH_M - COLOUR_LOW_M), 0, 1);
      const low = vec3(0.33, 0.42, 0.25), mid = vec3(0.60, 0.53, 0.38), high = vec3(0.74, 0.72, 0.69);
      const base = mix(mix(low, mid, smoothstep(0, 0.55, t)), high, smoothstep(0.5, 1, t));
      const lit = base.mul(light).toVar();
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
    const centre = new Vector3(L / 2, 0, L / 2);

    this.orbitCamera = new PerspectiveCamera(40, 1, 5, 20 * L);
    this.orbitCamera.position.set(L * 0.5, L * 0.55, L * 1.3);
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

  setExaggeration(x) { this.exaggeration.value = x; }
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
