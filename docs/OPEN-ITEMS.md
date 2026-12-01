# Open items

A short list of what is known and not yet done, for a quick scan. Kept current with each report;
done items move to the bottom with the commit that closed them. Effort: S (an hour or less),
M (a part-day), L (a part of its own).

| # | Item | Where seen | Suggested fix | Effort |
|---|------|------------|---------------|--------|
| 5 | Check 42's canopy-against-ground match: 12.1 levels on the generated hills (limit 15) after weighting the crown pick by height (it reached 15.4 when the cove evergreens changed). | check 42 report | Recalibrate `CROWN_GAIN` / `CANOPY_SHADE` against more views and scenes. | S |
| 6 | Grown hills (low priority): regrow the seeds without the despike, about 1 h a seed under the GPU lease. The needles' cause is fixed (decision 68); the shipped seeds' despike touches 0.001-0.014 % of cells, so this is cosmetic (lumps under 30 m along the trunks). | decision 68, check 58 | `dev/analysis/grow-landscapes.mjs` and `finish-grown.mjs` without the despike (the spike guard stays as a tripwire); ship if clearly better. | M (needs the GPU lease) |
| 29 | Stopped here (Claude (hub), 2026-11-30; decision 84): 2048 is the big-GPU option and settles at 12 of 16 steps a frame (about 75 % of the usual speed) at 57-58 frames/s. Ping-pong flows (decision 76), cells in blocks and the bed's change folded into the slumping (decision 83) brought 16 steps with erosion to 15.0 ms; the page's frame is 18.1 ms. The kernels are near the GPU's memory bandwidth. | decisions 69, 76, 83; checks 59, 64 | For later, two options. 1. A tiled (shared-memory) flux kernel: at 0.26 ms a step against a floor of about 0.21 ms (about 90 bytes a cell), it saves at most about 0.7 ms a frame. 2. Fewer bytes moved, as the depth kernel moves about 150 bytes a cell a step at about 1.75 TB/s: erosion's transport folded into the depth kernel, with each cell's concentration written by the flux kernel (more than 8 storage buffers as they are now: pack the static per-cell inputs, sources and surface, into one buffer first); or WebGPU's higher buffer limit where the adapter offers it (this one offers 16). Keep check 64's bit-for-bit equality. | M |
| 7 | Speed streaks: they drift along the flow at its speed in the "water" look, but not in the "depth" overlay; the stage 1 plan pairs them ("coloured by depth, with speed shown as streaks"). | `view/terrainView.js` (streaks), stage 1 plan | Add the same streaks over the depth colours. | S |
| 13 | Water under the ground (`docs/PLAN-SUBSURFACE-FLOW.md`): parts 1-4 are done (decisions 78, 80, 81, 82). It carries these findings, not tuned: Doyles' outlet base flow is low (0.22 m³/s after a week, against about 0.6-1.0; seepage cycles back into the ground, decision 81); against the gauges, the recession's scale is 2-3× too short-memoried (m from 1/q is 2.7 and 3.5 mm, against 5.9 and 10.4); BFI is high, likely because of the design storms; the wetted network contracts too fast (beta 0.43-0.57 against the Blue Ridge's 0.04-0.08, Jensen 2018, with caveats on scale and on the depth counted as wet). | decisions 81, 82 | Open item 31 tests the first two properly; the network's contraction needs its own look (the 1 cm threshold, how seepage is routed). | M |
| 14 | Plot-study sources: no verified eastern-US forest against bare plot study; Maetens et al. 2012's per-land-use tables (paywalled); Chow 1959's floodplain n values used from memory; the revised MMF's soil detachability guide values (Morgan 2001, splash K = 0.7 g/J for a loam) recalled, not checked (decision 70); TOPMODEL's unsaturated-zone delay t_d and Blue Ridge calibrations of m and T0 (Hornberger et al. 1985, WRR 21(12), White Oak Run; Scanlon et al. 2000, WRR 36(9), Brokenback Run), paywalled: t_d is chosen (decision 81); a dormant-season (Nov-Apr) potential evapotranspiration for central Virginia, for part 3's gauge runs (1 mm/day is chosen). | check 40, decision 43 | Library access, then tighten check 40's bounds. | S (with access) |
| 31 | The water under the ground against the gauges with real rain: decision 82 drove White Oak Run and NF Moormans with design storms, so BFI and the recession's scale are not fairly tested. | decision 82 | Drive both basins with the real daily rainfall of their gauge periods (White Oak Run 1979-96, NF Moormans 1952-63), from a nearby NOAA COOP or GHCN-D station, and compare the hydrographs directly (NSE or KGE). Not now (Claude (hub), 2026-11-30). | M |
| 32 | The water under the ground's steady start and its own steady state disagree: the start (from the D8 topographic index) saturates 4.4 % of Doyles, but relaxed 2 years under the same recharge with its own eight-way, capped routing it saturates 1.4 % (Moormans 4.5 % against 2.0 %). Plants barely notice (decision 82), but seepage and base flow at the start do. | decision 82 | Start from the relaxed state (about 2 s on Doyles), or seed the start from the layer's own routing. | S |
| 17 | The model against NLCD (check 44): after decision 59's calibration it agrees with NLCD on about 96 % of natural ground on Doyles and 95 % on Moormans (held out), but kappa stays near 0. Decision 85: most of NLCD's natural non-woody cells are valley-floor grassland next to farmland (pasture, hay or old field), now also scored as land use (96.6 %, kappa 0.01); kappa stays near 0 because 99.9 % of the rest is woody, and the disagreement left is the model's own meadow and bare ground (about 3 %) on NLCD forest. | check 44, decisions 59, 85 | Two processes recorded for later (decision 85, with sources). 1. Outcrop barrens (DCR: steep, warm-aspect pavements, minimal soil, up to about 975 m): a gap in the soil (0.66 m median at NLCD barren), for a later soil stage. 2. Beaver meadows, an option for Brad: dams on reaches of 6 % or less (unsuitable over 15 %, Allen 1983; none over 23 %, Macfarlane et al. 2017), woody food within 100 m, occupancy about 4 years (1-20), meadows open for 70+ years (Wright et al. 2003); needs dams in the water and an occupancy cycle. | M |

## Done

- Water depth rounding (was 30): the depth is a compensated pair (hi in the depth buffer, lo in the velocity buffer's spare w), added to by TwoSum; the long-run plane loses 1.2e-8 of the rain (was 4e-5), the meadow plot 5.5e-8 (was 1.3e-4); balance tolerances 1e-6 (were 1e-4 and 1e-3); decision 79, checks 11, 17, 40, 63.
- All-or-nothing cover (was 11): tree communities share ground at niche overlap 0.7, so cells where cove and oak-pine suit alike hold both (95 %); meadow and wetland still compete fully; decision 77, check 65.

- Ledger drift (was 12): the water ledger is flushed into a compensated total every 16 steps; the rain it counts is exact to 1.3e-7 (was 4.4e-5 short); decision 75, check 63. What remains is the depth updates' own rounding, item 30.

- Ponds while resting (was 23): resting is a pause of the model, documented and said in the readout, since a catch-up could not be exact when water still recedes; decision 74, check 49.

- Saved scenes on phones (was 26): a scene saved on a bigger grid opens averaged down to the device's, totals kept, with a one-line notice; decision 73, check 62.

- A trees toggle (was 27): on or off by choice, remembered, with its measured cost a frame in words under it; decision 72, check 61.

- Grass and reeds near the camera, and October meadow (were 10 and 28): tufts and reeds within about 200 m of the camera (0.26 ms), meadow's autumn sage into tan; decision 71, check 60. Reeds not yet looked at (no wetland on Doyles).

- Rain splash (was 8): the revised MMF's drop-energy detachment, sheltered by canopy and ground cover; bare plot 49 to 392 m^3 a storm, meadow / bare 0 to 0.0086 (USLE 0.003-0.013), forest still 0 (it soaks up the storm); decision 70, check 40.

- Frame time at 2048 (was 15): full power trims water steps only when frames are missed, so 2048 holds 60 frames/s (11 of 16 steps, 14.8 ms) and 1024 keeps all 16; decision 69, check 59. The remaining cost is item 29.

- Close views (were 2-4): rust autumn reds, round crowns near the camera (162 vertices in a 1.1 km square, ellipsoid normals, about 0.3 ms), and haze at the view's own scale, so the far slope in a close-up reads as distance; decision 67, check 42 (12.1 / 12.7 levels).

- Tan bare patches on the grown hills (was 21): they start with steady-state soil, 1.02 m (Heimsath et al. 1997 against the Blue Ridge 10Be rate), on slopes up to Sc = 1.25; bare ground 22-74 % to 0.8-2.7 % (Doyles 0.9 %); decision 66, check 57.

- Apple silicon and iOS (was 22 and 24): Brad's report, 2026-11-30. On his MacBook Pro M2 the live site runs with the fans quiet and goes to rest when the water settles. On his iPhone it loads and works. Frame times on Apple hardware are still unmeasured, and the governor's defaults stay as set in decision 63.

- Guide steps in the drawer on a phone (was 25): the drawer opens below the card and scrolls to the step's controls; decision 65, check 55. A first rain on phones (more water steps for 10 s) came with it, check 56.

- Hills grown by erosion (was 6): four seeds shipped under the hills button (seed 2, a single watershed, offered first); decision 60, check 48. The app opens on Doyles River (decision 61). The needles that remain to be explained stay as item 6.

- Scene files deflated (was 20): about 71 MB to 21 MB at 1024 x 1024 with the plants, still bit for bit (check 32).
- A still and the screen match (check 47), so colour management cannot drift silently again (decision 56).
- Plant state in scene files (was 18) and undo for the plant brush (was 19): decision 58, checks 32 and 46.
- Whole-map view olive and muddy (was 1): haze measured from the camera's target, and the screen drawn as the stills (it was paler than every picture reviewed); decision 56 (part 5 follow-up).
- Land use kept (was 16): managed and natural land, set from NLCD and by the plant brush; decision 54, check 46 (part 5).
- Long-term erodibility by cover (was 9; decision 46): a bounded multiplier on K_sed, decision 51, check 45 (part 4).
