# Open items

A short list of what is known and not yet done, for a quick scan. Kept current with each report;
done items move to the bottom with the commit that closed them. Effort: S (an hour or less),
M (a part-day), L (a part of its own).

| # | Item | Where seen | Suggested fix | Effort |
|---|------|------------|---------------|--------|
| 2 | Close autumn: the red crowns are a touch saturated. | `after/doyles-close-autumn.png` | Lower `AUTUMN_RED` saturation (toward rust). | S |
| 3 | Close views: crowns read as low-poly facets. | close-ups | Smooth crown normals (from the ellipsoid, not the faces), or more segments for trees nearest the camera. | S-M |
| 4 | Close views: the distant slope beyond the trees reads as a brown-olive smear, not blue-grey aerial haze. | close-ups, autumn most | Haze by distance from the camera within the close view too (start nearer, cooler), or more value contrast in the ground's canopy texture at that range. | S |
| 5 | Check 42's canopy-against-ground match: 12.1 levels on the generated hills (limit 15) after weighting the crown pick by height (it reached 15.4 when the cove evergreens changed). | check 42 report | Recalibrate `CROWN_GAIN` / `CANOPY_SHADE` against more views and scenes. | S |
| 6 | Grown hills (remainder): a few river cells keep their river's sediment while growing and stand as needles, tens to hundreds of metres tall (about 0.01 % of cells, more in the single watersheds); the shipped seeds are despiked afterwards (decision 60). More routing sweeps halved them but did not end them. | `dev/analysis/grow-landscapes.mjs`, decision 60 | Find the cells: log the routing fill and discharge at a needle as it starts (the guard now stops a seed at 100 m), likely a pit in the fill on long flats or a cell whose deposition outruns its outflow; then regrow without the despike. The despike leaves lumps under 30 m along the trunks (dark bumps in `4-grown-seed-2-3d.png`); a clean regrow removes those too. | M (needs the GPU lease) |
| 21 | Grown hills with plants show large tan/salmon patches of bare ground and meadow on sun-facing slopes. | `4-grown-seed-2-3d.png` | Likely the grown scenes' starting soil (thin or none on rock, so suitability is low): start grown scenes with a soil depth from a soil-production steady state (Heimsath et al. 1997), or a uniform 1 m. | S |
| 22 | Frame times on Apple silicon are estimated, not measured (decision 63: an M2 at about 45-60 ms a frame at 1024, 12-18 ms at 512). | decision 63 | Brad's report from the MacBook; then tune `UNKNOWN_FRAME_MS`, the 30 frames/s cap and the step governor. | S |
| 23 | While the page rests, the water clock stops, so ponds left after rain stop soaking in until something wakes it, and the water look's speed streaks stand still. | decision 63 | Accept, or wake for a moment every few minutes while water remains. | S |
| 24 | Real iOS WebKit (Safari, and Chrome on iOS) is untested: safe areas, `dvh`, touch, WebGPU limits and memory at 512. | decision 64 | Brad's phone; then fix what shows. | S-M |
| 25 | On a phone, guide steps that point at controls in the drawer do not open it, so their spotlight is off screen. | `out/phone/4-guide.png` | Open the drawer and scroll the target into view for those steps. | S |
| 26 | Saved scenes open at their own grid size, so a 1024 scene file on a phone loads at 1024 (memory). | decision 63 | Average scene files down at open, plants and all, or warn. | M |
| 27 | Drawn trees are off on phones with no control to turn them on (only full power draws them). | decision 64 | A "trees" toggle in the view section. | S |
| 7 | Speed streaks: they drift along the flow at its speed in the "water" look, but not in the "depth" overlay; the stage 1 plan pairs them ("coloured by depth, with speed shown as streaks"). | `view/terrainView.js` (streaks), stage 1 plan | Add the same streaks over the depth colours. | S |
| 8 | No rain-splash detachment: forest and meadow plots lose no soil, below the USLE cover factors (decision 47). | check 40 | A splash term from rain intensity, reduced by canopy and litter cover (e.g. the forms reviewed by Gyssels et al. 2005). | M |
| 10 | Meadow grass and wetland reeds have no geometry (ground colour only). | close-ups of meadow and wetland | Instanced tufts and blades near the camera, as the trees. | M |
| 11 | Plant cover is close to all-or-nothing per cell (competition picks one community), so stands have crisp edges. | close-ups (cove clusters) | A little coexistence in the cover model (niche overlap), or accept as a model choice. | M |
| 12 | Storm water ledgers drift by about 2e-4 over very long runs (float32 per cell; check 40 allows 1e-3). | check 40 | Compensated (Kahan) sums, or periodic flushing of the ledgers into a double total on the CPU. | S-M |
| 13 | Saturation excess has no lateral subsurface flow between cells (TOPMODEL's deficit stands in for it). | decision 44 | A subsurface flow solver, if a later stage needs return flow and baseflow. | L |
| 14 | Plot-study sources: no verified eastern-US forest against bare plot study; Maetens et al. 2012's per-land-use tables (paywalled); Chow 1959's floodplain n values used from memory. | check 40, decision 43 | Library access, then tighten check 40's bounds. | S (with access) |
| 15 | Frame time at 2048 x 2048: about 20-21 ms (no limit set; 16 ms at 1024). Most of it is the terrain mesh and water at four times the cells. | checks 07, 42 | Draw the 2048 terrain at half resolution (one vertex per 2 x 2 cells), keep the simulation at full. | M |
| 17 | The model against NLCD (check 44): after part 6's calibration (decision 59) it agrees with NLCD on about 96 % of natural ground on Doyles and 95 % on Moormans (held out), but kappa stays near 0: the few natural non-woody cells (grassland, barren, emergent wetland, under 1 %) are not placed where NLCD has them. | check 44, decision 59 | Places that stay open naturally (balds, rock outcrops, beaver meadows) need processes the model lacks (fire, grazing history, very thin soil over rock); revisit if a later stage adds them. | M |

## Done

- Hills grown by erosion (was 6): four seeds shipped under the hills button (seed 2, a single watershed, offered first); decision 60, check 48. The app opens on Doyles River (decision 61). The needles that remain to be explained stay as item 6.

- Scene files deflated (was 20): about 71 MB to 21 MB at 1024 x 1024 with the plants, still bit for bit (check 32).
- A still and the screen match (check 47), so colour management cannot drift silently again (decision 56).
- Plant state in scene files (was 18) and undo for the plant brush (was 19): decision 58, checks 32 and 46.
- Whole-map view olive and muddy (was 1): haze measured from the camera's target, and the screen drawn as the stills (it was paler than every picture reviewed); decision 56 (part 5 follow-up).
- Land use kept (was 16): managed and natural land, set from NLCD and by the plant brush; decision 54, check 46 (part 5).
- Long-term erodibility by cover (was 9; decision 46): a bounded multiplier on K_sed, decision 51, check 45 (part 4).
