# Watershed Editor

A 3D sandbox of a small watershed, a few kilometres across, where water, sediment and plants are simulated together. You shape the ground, make it rain, dam and dig channels, and watch the landscape answer: runoff gathers into streams, streams cut and fill, and later stages add vegetation that follows water and disturbance.

It runs in the browser on the GPU (three.js with WebGPU). It is a sibling of the sediment interfaces (river, coast, flume) and shares their habits: one page, a sidebar, saved scenes, a guide, and checks that run headless.

Status: stage 1 built (terrain, water, erosion and deposition, soil creep, the long-term mode, the tools, the look); stage 2 (plants) part 1 built: soil moisture, where five plant communities suit, how their cover grows and is disturbed, and the ground coloured by cover; part 2: plants act on the water (infiltration, roughness, critical shear, saturation excess in hollows and valley floors); part 3: drawn trees near the camera, seasons, cover colours and a map legend; part 4: real scenes start from NLCD 2021 land cover, the model scored against it, and plants hold the soil in the long-term mode; part 5: land use (managed and natural), the plant brush, plant starts, season, plant overlays, a vegetation band on the section cut, and guide steps. All checks pass. Known gaps: `docs/OPEN-ITEMS.md`. See `docs/STAGE-1-PLAN.md`, `docs/STAGE-2-PLAN.md` and `docs/DECISIONS.md`.

## Running it

Serve this folder with any static server and open `index.html` in a browser with WebGPU (recent Chrome or Edge). There is no build step.

Checks: `npm install` once (dev tooling only), then `node dev/harness.mjs`. It runs the page headless in Playwright's Chromium (`npx playwright-core install chromium` once) on the real GPU and runs every check in `dev/checks/`.
