# Watershed Editor

A 3D sandbox of a small watershed, about 10 km across, where water, sediment and plants are simulated together. You shape the ground, make it rain, dam and dig channels, and plant or clear land. Then you watch the landscape answer: runoff gathers into streams, streams cut and fill, and the plant cover follows the water, the soil and each disturbance.

It runs in the browser on the GPU (three.js with WebGPU). It is a sibling of the sediment interfaces (river, coast, flume) and works the same way: one page, a sidebar, saved scenes, a guide, and checks that run headless.

## What is built

**Stage 1: ground and water**
- Terrain at 10 m (1024 x 1024, 10 km; a 2048 option for 20 km). The edges are open, and any of them can be walled.
- Shallow water on the GPU, with 8 pipes per cell.
- Storm erosion and deposition (an excess-shear law), plus soil creep.
- A long-term mode for thousands of years: SPACE stream power over a filled surface, with uplift.
- Tools: raise, lower, smooth, wall, channel and dam brushes; undo; a section cut drawn like the flume's profile.
- Map and 3D views, overlays (water depth, speed, cut and fill), saved scenes (.zip), stills and reels, and a guide.

**Stage 2: plants**
1. Soil moisture (a bucket per cell), and where five plant communities suit along a moisture gradient: cove hardwoods, oak-pine, meadow, wetland, bare. Cover grows by succession and is reset by disturbance (floods, scour, burial, the brush).
2. Plants act on the water: infiltration, roughness and the critical shear for erosion. Saturation excess (TOPMODEL) still makes streams in hollows and valley floors under forest.
3. Drawn trees near the camera, seasons, cover colours and a map legend.
4. Real scenes start from NLCD 2021 land cover. The model is scored against NLCD, and plants hold the loose soil in the long-term mode.
5. Land use (managed and natural), the plant brush, plant starts, season, plant overlays, a vegetation band on the section cut, and guide steps.
6. The forests' soil need calibrated against NLCD. Scene files keep the plants and are deflated (about 21 MB at 1024). Saved stills match the screen.

**Starting landscapes.** The app opens on Doyles River, with its plants from NLCD 2021, in July (decision 61). The hills button gives hills grown by erosion for seeds 1 to 4: the sidebar offers seed 2 first, one watershed draining through the middle of the south edge, and seed 1 drains to every edge. Every other seed gives noise hills. The grown hills are stylised, not a reconstruction of a real place (decision 60).

**Real scenes** (`scenes/`) are cut from the Rivanna River basin in Virginia, using the USGS 3DEP 10 m DEM and NLCD 2021. Doyles River is the main scene and the checks' scene. The others are Moormans River (2048), Buck Mountain, Ivy, Mechums, Moormans North Fork, the North Fork headwaters, Swift Run and a whole-basin overview at 38 m. Doyles, Moormans and the overview have sidebar buttons; open any of them with `index.html?scene=scenes/<name>/scene.json`.

Plans: `docs/STAGE-1-PLAN.md` and `docs/STAGE-2-PLAN.md`. Every choice, with its alternatives: `docs/DECISIONS.md`. Known gaps: `docs/OPEN-ITEMS.md`. Status summary: `docs/STATUS-2026-11-29.md`.

## Running it

Serve this folder with any static server and open `index.html` in a browser with WebGPU (recent Chrome or Edge). There is no build step: the page loads ES modules through an import map, with three.js vendored in `vendor/`.

The code is in three layers: `interface/` (sidebar, tools, keys, scenes, guide), `model/` (terrain, water, erosion, long-term mode, plants; compute shaders in TSL, no DOM) and `view/` (rendering and overlays).

## Checks

Run `npm install` once (dev tooling only) and `npx playwright-core install chromium` once. Then `node dev/harness.mjs` runs the page headless in Playwright's Chromium on the real GPU and runs every check in `dev/checks/` (49 checks). `node dev/harness.mjs 48` runs one check.

The checks open the page with `?start=noise`, so they start on the noise generator's hills. Check 48 covers the grown hills and the scene the app opens on. Several checks compare the model against references made offline: Landlab's drainage and SPACE runs on Doyles River, the 10Be erosion rates, and NLCD.

Longer studies and pictures run through the same harness from `dev/analysis/` (for example `node dev/harness.mjs grow --dir=dev/analysis`).

## Rebuilding the untracked data

To keep the repository small, only some grids are tracked: Doyles River's heights and land cover, and the four grown seeds. The rest are rebuilt.

- **Python tools** (`tools/`, Python 3.12): `py -3.12 -m venv .venv`, then `.venv/Scripts/python -m pip install -r tools/requirements.txt`.
- **Source data:** `.venv/Scripts/python -I tools/rivanna_fetch.py` downloads the DEM and basin data into `data/raw/` (git-ignored).
- **Scene heights:** `.venv/Scripts/python -I tools/rivanna_scenes.py [name ...]` rebuilds them from each tracked `scene.json` (corner, size, cell size).
- **Land cover:** `.venv/Scripts/python -I tools/rivanna_nlcd.py [name ...]` rebuilds it (NLCD 2021 from the MRLC web service).
- **Landlab references:** `tools/compare_drainage.py` and `tools/space_reference.py` rebuild them.
- **Grown hills:** `GROW_SEEDS=2 node dev/harness.mjs grow --dir=dev/analysis` regrows a seed (about 50 minutes a seed on a large GPU). It writes `out/grown/seed-<n>/` and then runs the finishing step (`dev/analysis/finish-grown.mjs`: despike, scale, condition) into `scenes/grown-<n>/`.
