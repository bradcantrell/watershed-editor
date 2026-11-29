# Watershed Editor

A 3D sandbox of a small watershed, a few kilometres across, where water, sediment and plants are simulated together. You shape the ground, make it rain, dam and dig channels, and watch the landscape answer: runoff gathers into streams, streams cut and fill, and later stages add vegetation that follows water and disturbance.

It runs in the browser on the GPU (three.js with WebGPU). It is a sibling of the sediment interfaces (river, coast, flume) and shares their habits: one page, a sidebar, saved scenes, a guide, and checks that run headless.

Status: stage 1 parts 1-3 (terrain, views, sculpt brushes, water, erosion and deposition) built, with water flowing in eight directions, soil creep and a ground clock counted in rain; all checks pass. See `docs/STAGE-1-PLAN.md`.

## Running it

Serve this folder with any static server and open `index.html` in a browser with WebGPU (recent Chrome or Edge). There is no build step.

Checks: `npm install` once (dev tooling only), then `node dev/harness.mjs`. It runs the page headless in Playwright's Chromium (`npx playwright-core install chromium` once) on the real GPU and runs every check in `dev/checks/`.
