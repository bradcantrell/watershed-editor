# Stage 1 plan: terrain, water and erosion

Approved by Brad 2026-11-29 (answers at the end). Nothing is built yet.

## What stage 1 gives you

A watershed about 10 km across that you can sculpt, rain on and watch erode, seen in 3D or as a map. No plants yet; that is stage 2.

## The model

**Grid.** 1024 x 1024 cells at 10 m (10 km square) by default; 2048 x 2048 as an option for big GPUs. Each cell holds, in GPU buffers:
- bedrock height, and a soil layer on top (soil erodes much faster than rock);
- water depth, and the flow between each cell and its four neighbours;
- sediment carried in the water.

**Water.** A "virtual pipes" scheme: water in each cell flows to its neighbours through imaginary pipes, pushed by the difference in water surface height. It is the standard method for interactive erosion because it is stable on the GPU at large time steps (Mei, Decaudin and Hu 2007; Šťava et al. 2008). It is not a full shallow-water model (it handles momentum loosely), so fast flows and hydraulic jumps are approximate. If that matters later, a proper shallow-water solver can replace it behind the same buffers.
- Rain (uniform, or painted where you want it), infiltration into the soil, evaporation.
- Springs and inflow points.
- Open edges let water leave the watershed; the outlet discharge is measured.

**Erosion and deposition.** Flowing water can carry an amount of sediment that grows with its speed and the slope. Below that amount it picks up soil (or, more slowly, rock); above it, it drops sediment. The sediment moves with the water. Steep slopes slump to a repose angle (thermal erosion). Every grain is accounted for: what leaves the bed is in the water, on the bed elsewhere, or out through the outlet.

**Two clocks.** Water needs seconds to minutes; valleys change over years. As in XBeach, a morphological factor speeds up the bed change relative to the water, shown in the interface as "years per minute". The water clock stays real.

**Starting terrain.** A generated landscape (ridges and valleys from noise plus uplift), a flat slab to sculpt from, and real terrain from the USGS 10 m elevation model (3DEP). The first real site is the **Rivanna River** (Brad). The whole basin is far larger than 10 km (roughly 2,000 km2), so it comes as two scenes: a Rivanna headwater subwatershed at 10 m as the main scene (candidates measured from the data in part 4 and offered to Brad), and the whole basin at coarser cells as an overview.

## The view

- three.js with its WebGPU renderer. The terrain mesh reads heights straight from the simulation buffer, so nothing is copied back to the CPU.
- Water is drawn as a surface coloured by depth, with speed shown as streaks.
- Overlays, as in the river: water depth, speed, erosion and deposition (pink cut, green fill), soil thickness.
- 3D orbit view and a plan (map) view, a section cut you can drag across the valley, and a time readout in both clocks.

## Tools

Raise, lower, smooth and flatten brushes; dig a channel along a stroke; build a dam or wall along a line; paint rain; place a spring. Undo. Saved scenes (same file and button pattern as the sediment interfaces), keys, and a short guide.

## The interface

Same look and habits as the sediment interfaces: sidebar, key list, tabs, saved scenes, guide, bottom export row. The shared `index.html` is built around a 2D canvas, so stage 1 copies its design and its scene and guide formats rather than vendoring the file. The Watershed Editor stays a separate project from the sediment interfaces (Brad, 2026-11-29, decision 62).

## Checks (run headless on a real GPU)

- Still lake stays still, and its surface stays flat.
- Water is conserved: rain in = stored + infiltrated + evaporated + out through the outlet, to within a small tolerance.
- Sediment is conserved the same way.
- A tilted plane under rain drains to the outlet and forms channels, and the result repeats exactly with the same seed.
- A slope steeper than repose slumps back to it.
- Saving and opening a scene gives the same state.
- Frame time at 1024 x 1024 stays under 16 ms on the big GPU. A second timing on a laptop-class GPU tells us what students will see.
  Known limit: at 2048 x 2048 a raining frame takes about 17 ms on the big GPU with nothing else running (58 frames/s; 14.6 ms of it is water and erosion with 8 pipes). Accepted for now (Brad 2026-11-29). Later fixes: fewer water steps per frame at 2048 (adaptive), or a tiled flux kernel.
- Reference: the drainage network of a real DEM compared with Landlab's flow routing on the same DEM; the flood shape at the outlet for a design storm compared with Landlab's OverlandFlow; and the erosion rates calibrated against published 10Be basin-average denudation rates and the spatial pattern of a Landlab SPACE run (part 4, science half; Brad 2026-11-29).

## Parts

1. Page, vendored three.js, terrain from a height buffer, orbit and plan views, sculpt brushes, harness running in Edge.
2. Water: rain, pipes, outlet, depth and speed overlays, water checks.
3. Erosion and deposition, soil and rock, repose slumping, morphological clock, sediment checks.
4. In two halves (Brad 2026-11-29).
   - Science (first): Rivanna data (WBD boundary, 3DEP 10 m, importer, headwater candidates for Brad to pick, whole-basin overview scene); Landlab comparisons: drainage network, flood shape for a design storm, and calibrating the erosion rates.
   - Tools (later): dams, channels, springs, section cut, saved scenes, guide.

Each part ends with the checks passing and a report to Brad. Nothing is pushed without his OK.

## Not in stage 1

Plants and ecology (stage 2), groundwater beyond simple infiltration, snow, an Unreal render export, and multiplayer or classroom features. (Scoring erosion against Landlab was listed here for a later stage; it moved into part 4.)

## Brad's answers (2026-11-29)

1. Name: **Watershed Editor**. Repo name `watershed-editor`; private until it works unless Brad says otherwise.
2. First real watershed: the Rivanna River (see Starting terrain).
3. Browser checks and frame timing run without a GPU lease. Long or heavy GPU jobs (reference runs, big sweeps, training) still take one.
4. The earlier Unreal attempt on this machine did not work out well, but its notes may hold useful lessons for the later render step. Read them then; do not build on them now.
