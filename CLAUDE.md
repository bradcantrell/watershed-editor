# Watershed sandbox: notes for Claude

Read `README.md` and the current stage plan in `docs/` first. Machine-specific rules (where this checkout lives, GPU leases, how to report progress) are in the git-ignored `CLAUDE.local.md`. Tracked files must never name Brad's machines, paths or private repos.

## How the project works
- Brad discusses first, then approves each stage. Build only what the approved plan says. When something needs his decision, stop and ask.
- Stages are built in small parts. Each part ends with the checks passing and a short report of what changed and what was measured.
- No `git push` without Brad's OK in the conversation.

## Code
- No build step. `index.html` loads ES modules through an import map; three.js (WebGPU build and TSL) is vendored in `vendor/` at a pinned version. Serve the folder with any static server.
- The simulation lives on the GPU in storage buffers and compute shaders written in TSL. Avoid reading GPU buffers back to the CPU every frame; read back only for checks, probes and saving.
- Keep three layers apart, as in the sediment interfaces: `interface/` (sidebar, tools, keys, scenes, guide; knows nothing about water), `model/` (terrain, water, erosion; no DOM), `view/` (rendering and overlays).
- Every physical constant has a name, a unit and a comment saying where it comes from or that it was chosen.

## Checks
- `dev/harness.mjs` runs the page headless in a Chromium browser with WebGPU on a real GPU and runs the checks in `dev/checks/`. Every change must keep them passing; new behaviour gets a new check.
- Guards must fail loudly. A check that cannot find what it measures is a failure, never a silent pass.
- Checks that change global state put it back.

## Writing
- Interface text and the guide are for students and landscape designers: plain words, explain the idea.
