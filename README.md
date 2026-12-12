# Watershed Editor

A 3D sandbox of a small watershed, about 10 km across, where water, sediment and plants are simulated together. You shape the ground, make it rain, dam and dig channels, and plant or clear land. Then you watch the landscape answer. Runoff gathers into streams, streams cut and fill, and the plant cover follows the water, the soil and each disturbance.

It runs in the browser on the GPU (three.js with WebGPU) as a single page with a sidebar, saved scenes, a guide, and checks that run headless.

## What is built

**Stage 1, ground and water**
- Terrain at 10 m (1024 x 1024, 10 km, with a 2048 option for 20 km). The edges are open, and any of them can be walled.
- Shallow water on the GPU, with 8 pipes per cell.
- Storm erosion and deposition (an excess-shear law), plus soil creep.
- A long-term mode for thousands of years, using SPACE stream power over a filled surface, with uplift.
- Tools for raise, lower, smooth, wall, channel and dam, with undo, and a section cut drawn like the flume's profile.
- Map and 3D views, overlays (water depth, speed, cut and fill), saved scenes (.zip), stills and reels, and a guide.

**Stage 2, plants**
1. Soil moisture (a bucket per cell), and where five plant communities suit along a moisture gradient (cove hardwoods, oak-pine, meadow, riparian and wetland). Cover grows by succession and is reset by disturbance (floods, scour, burial, the brush).
2. Plants act on the water through infiltration, roughness and the critical shear for erosion. Saturation excess (TOPMODEL) still makes streams in hollows and valley floors under forest.
3. Drawn trees near the camera, seasons, cover colours and a map legend.
4. Real scenes start from NLCD 2021 land cover. The model is scored against NLCD, and plants hold the loose soil in the long-term mode.
5. Land use (managed and natural), the plant brush, plant starts, season, plant overlays, a vegetation band on the section cut, and guide steps.
6. The forests' soil-depth limits are calibrated against NLCD. Scene files keep the plants and are deflated (about 21 MB at 1024). Saved stills match the screen.

**Starting landscapes.** The app opens on Doyles River, with its plants from NLCD 2021, in July ([decision 61](docs/DECISIONS.md)). The hills button gives hills grown by erosion for seeds 1 to 4. The sidebar offers seed 2 first, which grows one watershed draining through the middle of the south edge. Seed 1 drains to every edge. Every other seed gives noise hills. The grown hills are stylised, not a reconstruction of a real place ([decision 60](docs/DECISIONS.md)).

**Power.** The page draws only while something is happening. When the water has settled and the view is still, it stops drawing altogether, and any change wakes it. A power control in the sidebar has three settings, full, balanced and saver. Laptops with built-in graphics and phones start on balanced, with 20 m cells over the same 10 km and at most 30 frames a second. Computers with a graphics card start on full (decision 63).

**Phones and tablets.** On a small touch screen the controls move into a drawer under a top bar. One finger turns the view or uses the tool, and two fingers pan, pinch to zoom and twist to turn. A long press shows the ground, water and plants under the finger. Without WebGPU, the page says what the browser needs (decision 64). Real iOS devices are not yet tested.

**Real scenes** (`scenes/`) are cut from the Rivanna River basin in Virginia, using the USGS 3DEP 10 m DEM and NLCD 2021. Doyles River is the main scene and the one the reference checks compare against. The others are Moormans River (a 2048 x 2048 grid), Buck Mountain, Ivy, Mechums, Moormans North Fork, the North Fork headwaters, Swift Run and a whole-basin overview at 38 m. Doyles, Moormans and the overview have sidebar buttons, and any of them opens with `index.html?scene=scenes/<name>/scene.json`.

The plans are in [stage 1](docs/STAGE-1-PLAN.md) and [stage 2](docs/STAGE-2-PLAN.md). Every choice, with its alternatives and sources, is in [DECISIONS](docs/DECISIONS.md), known gaps in [OPEN-ITEMS](docs/OPEN-ITEMS.md), and a status summary in [STATUS](docs/STATUS-2026-11-29.md). The models and data used (SPACE, TOPMODEL, Landlab, 10Be rates, NLCD and others) are cited there and in the code where they are used.

## What the model gets wrong

- **Streams fall short in long dry spells, and fade a little slowly after rain.** The model is compared with three USGS stream gauges in the Blue Ridge: White Oak Run, the North Fork of the Moormans River and the Rush River. After two weeks without rain its streams carry about as much as White Oak Run, but about 20 to 30 % less than the other two. Under the soil the model has a deeper store of water in the weathered rock, as the real hills do, which keeps the streams running between storms. Water in the soil drains down into that store fastest on steep ridges and slowest in the hollows by the streams, so in a storm the soaked ground still spreads out from the streams. Two of its settings were fitted on White Oak Run and then tested on the other two streams, which the fit never saw. It brought the dry-weather flow nearer the gauges on both. But after rain the model's streams fade a little more slowly than the real ones, and on the North Fork of the Moormans more slowly than the test allowed. It is on all the same, and the miss is recorded ([decisions 127 and 128](docs/DECISIONS.md), [PLAN-GROUNDWATER-ZONE](docs/PLAN-GROUNDWATER-ZONE.md), open items 13 and 41 in [OPEN-ITEMS](docs/OPEN-ITEMS.md)).
- **How fast water soaks through a stream's bed is a guess.** The rate (1e-7 m/s) is the low end of a published range, and it has not yet been checked against the source paper (open item 38).
- **Streams in steep notches can look broken from far off.** Seen from a distance, a stream at the bottom of a narrow, steep-sided notch can draw as a dashed line, because the near bank hides part of it. The water itself is continuous.

## Running it

Serve this folder with any static server and open `index.html` in a browser with WebGPU (recent Chrome or Edge). There is no build step. The page loads ES modules through an import map, with three.js vendored in `vendor/`.

The code is in three layers, `interface/` (sidebar, tools, keys, scenes, guide), `model/` (terrain, water, erosion, long-term mode and plants, as TSL compute shaders with no DOM) and `view/` (rendering and overlays).

## Checks

Run `npm install` once (dev tooling only) and `npx playwright-core install chromium` once. Then `node dev/harness.mjs` runs the page headless in Playwright's Chromium on the real GPU and runs every check in `dev/checks/` (70 checks). `node dev/harness.mjs 48` runs one check.

The checks open the page with `?start=noise`, so they start on the noise generator's hills. Check 48 covers the grown hills and the scene the app opens on. Several checks compare the model against references made offline, namely Landlab's drainage and SPACE runs on Doyles River, the 10Be erosion rates, and NLCD.

Longer studies and pictures run through the same harness from `dev/analysis/` (for example `node dev/harness.mjs grow --dir=dev/analysis`).

`node dev/render_movie.mjs <shot.json> --logon-guard=external` renders a shot to PNG frames in `out/frames/<name>/`, deterministically (the shot format is in the script's header). Renders and checks must run in an interactive desktop session. On Windows, an ssh login lands in session 0, where Chromium finds no GPU adapter and the page stops with "no WebGPU: adapter". Start them from a console on the machine's desktop instead.

## Rebuilding the untracked data

The tool commands below are written for Windows. On macOS or Linux use `python3.12` and `.venv/bin/python`, and set environment variables the POSIX way (`GROW_SEEDS=2 node ...`). In PowerShell use `$env:GROW_SEEDS=2; node ...`.

To keep the repository small, only the grids behind the sidebar's landscape buttons are tracked: Doyles River's heights and land cover, the four grown seeds, and Moormans River and the Rivanna overview in a compact form. The rest are rebuilt.

The compact form (`heights.f32.z`, `landcover.u8.z`) is lossless, so a scene drains exactly as built. The heights are stored as each cell's float32 bit pattern minus its west neighbour's, split into byte planes and deflated, and the land cover is deflated. Moormans' heights go from 16.8 MB to 9.3, and the overview's to 10.9. The page decodes them as it loads (`interface/compact.js`). `scene.json` names each file, so a file can also live on another host by giving its URL there.

- **Python tools** (`tools/`, Python 3.12). Run `py -3.12 -m venv .venv`, then `.venv/Scripts/python -m pip install -r tools/requirements.txt`.
- **Source data.** `.venv/Scripts/python -I tools/rivanna_fetch.py` downloads the DEM and basin data into `data/raw/` (git-ignored).
- **Scene heights.** `.venv/Scripts/python -I tools/rivanna_scenes.py [name ...]` rebuilds them from each tracked `scene.json` (corner, size, cell size).
- **Land cover.** `.venv/Scripts/python -I tools/rivanna_nlcd.py [name ...]` rebuilds it (NLCD 2021 from the MRLC web service).
- **Compact form.** After rebuilding Moormans or the overview, `node tools/compact_scene.mjs rivanna-moormans rivanna-overview` writes the compact files again, checks that they decode bit for bit, and points `scene.json` at them. It also records the heights' SHA-256, which check 82 compares with the page's decoding.
- **Landlab references.** `tools/compare_drainage.py` and `tools/space_reference.py` rebuild them.
- **Grown hills.** `GROW_SEEDS=2 node dev/harness.mjs grow --dir=dev/analysis` regrows a seed (about 50 minutes a seed on a 96 GB workstation GPU). It writes `out/grown/seed-<n>/` and then runs the finishing step (`dev/analysis/finish-grown.mjs`, which checks for spikes, scales and conditions) into `scenes/grown-<n>/`.
