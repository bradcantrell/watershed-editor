# Open items

A short list of what is known and not yet done, for a quick scan. Kept current with each report;
done items move to the bottom with the commit that closed them. Effort: S (an hour or less),
M (a part-day), L (a part of its own).

| # | Item | Where seen | Suggested fix | Effort |
|---|------|------------|---------------|--------|
| 1 | The whole-map 3D view has gone olive and muddy compared with phase D round 2's luminous 3D; the north-south (cove / oak-pine) contrast is moderate. Likely cause, found in part 5: aerial haze starts at a fixed 5 km from the camera (`HAZE_NEAR_M`), and the default camera stands 10-14 km from Doyles (farther with the sidebar's narrower canvas), so most of the land is hazed 30-40 % toward pale blue-grey. | `after/doyles-3d.png` (part 3 round 2); `out/interface-doyles.png` (part 5) | Measure haze from the camera's target (haze beyond what you look at), then restore round 2's value range if still needed, keeping the cove / oak-pine hue split; judge on Doyles. | S |
| 2 | Close autumn: the red crowns are a touch saturated. | `after/doyles-close-autumn.png` | Lower `AUTUMN_RED` saturation (toward rust). | S |
| 3 | Close views: crowns read as low-poly facets. | close-ups | Smooth crown normals (from the ellipsoid, not the faces), or more segments for trees nearest the camera. | S-M |
| 4 | Close views: the distant slope beyond the trees reads as a brown-olive smear, not blue-grey aerial haze. | close-ups, autumn most | Haze by distance from the camera within the close view too (start nearer, cooler), or more value contrast in the ground's canopy texture at that range. | S |
| 5 | Check 42's canopy-against-ground match is within 14.5 levels in summer on the generated hills (limit 15): close to the limit. | check 42 report | Recalibrate `CROWN_GAIN` / `CANOPY_SHADE` against more views and scenes. | S |
| 6 | Generated hills: the erosion-grown generator (pre-ageing offline, then shipped as a starting landscape). | stage 1 look, decision 29 | A long, heavy GPU run (needs the GPU lease; ask Claude (hub) when ready). | M |
| 7 | Speed streaks: they drift along the flow at its speed in the "water" look, but not in the "depth" overlay; the stage 1 plan pairs them ("coloured by depth, with speed shown as streaks"). | `view/terrainView.js` (streaks), stage 1 plan | Add the same streaks over the depth colours. | S |
| 8 | No rain-splash detachment: forest and meadow plots lose no soil, below the USLE cover factors (decision 47). | check 40 | A splash term from rain intensity, reduced by canopy and litter cover (e.g. the forms reviewed by Gyssels et al. 2005). | M |
| 10 | Meadow grass and wetland reeds have no geometry (ground colour only). | close-ups of meadow and wetland | Instanced tufts and blades near the camera, as the trees. | M |
| 11 | Plant cover is close to all-or-nothing per cell (competition picks one community), so stands have crisp edges. | close-ups (cove clusters) | A little coexistence in the cover model (niche overlap), or accept as a model choice. | M |
| 12 | Storm water ledgers drift by about 2e-4 over very long runs (float32 per cell; check 40 allows 1e-3). | check 40 | Compensated (Kahan) sums, or periodic flushing of the ledgers into a double total on the CPU. | S-M |
| 13 | Saturation excess has no lateral subsurface flow between cells (TOPMODEL's deficit stands in for it). | decision 44 | A subsurface flow solver, if a later stage needs return flow and baseflow. | L |
| 14 | Plot-study sources: no verified eastern-US forest against bare plot study; Maetens et al. 2012's per-land-use tables (paywalled); Chow 1959's floodplain n values used from memory. | check 40, decision 43 | Library access, then tighten check 40's bounds. | S (with access) |
| 15 | Frame time at 2048 x 2048: about 20-21 ms (no limit set; 16 ms at 1024). Most of it is the terrain mesh and water at four times the cells. | checks 07, 42 | Draw the 2048 terrain at half resolution (one vertex per 2 x 2 cells), keep the simulation at full. | M |
| 17 | The model against NLCD (check 44): from bare ground it agrees less than calling everything forest (82 % against 86 %, kappa about 0); on natural ground it puts meadow and bare rock on thin soils where NLCD has forest. | check 44, decision 53 | Revisit the soil and steepness limits on forest (`ECO_SOIL_PLANTS_M`, `ECO_STEEP_SLOPE`) against NLCD, as a calibration with its own held-out scene (Moormans). | M |
| 18 | The plant state (cover, land use, soil moisture) is not saved in scene files: an opened scene starts its plants again from the land cover or suitability. | `saveScene` / `openScene` in `main.js` | Save the cover, wetland, land use and bucket buffers in the .zip (like the water). | S |
| 19 | The plant brush has no undo (undo covers the ground only). | part 5 | Snapshot the cover and land use at the start of a plant stroke, as the terrain's undo does. | S |

## Done

- Land use kept (was 16): managed and natural land, set from NLCD and by the plant brush; decision 54, check 46 (part 5).
- Long-term erodibility by cover (was 9; decision 46): a bounded multiplier on K_sed, decision 51, check 45 (part 4).
