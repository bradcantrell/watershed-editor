# How the ground could hold water longer: a groundwater zone under the TOPMODEL layer

**Status: built, and off by default since 2026-12-25 (Brad, decision 136), until it has a form that can fit. What follows is the record up to then: built, fitted and on by default (Brad 2026-12-10).** Approved by Brad (2026-12-06, through Claude (hub)) and built (decision 123; `GROUNDWATER_ON`). With SFBR's lumped values it overshot the recession's memory and shape, so it was first left off (decision 123, part 5). Then mgw and C were fitted on White Oak Run and held out on NF Moormans and Rush River (decision 127): mgw 6 mm, C 0.015 per hour. The dry level came nearer the gauges on both held-out basins, but the recessions are a little slow, and rule 5 missed on NF Moormans' k by 0.002. Brad turned it on all the same (2026-12-10). Written after part 5 of docs/PLAN-SUBGRID-CHANNEL.md (decision 119, open item 13).

## The gap

Part 5 checked the model against two USGS gauges. With the channel inside the cell, water no longer soaks away along the main streams. But the gauges still drain more slowly than the model does:

- White Oak Run's dry-season flow is 0.49 mm/day in the model against 0.78 at the gauge.
- The recession's memory m (from 1/q against time) is 3.0 mm in the model against 5.9 at White Oak Run's gauge, and 4.9 against 10.4 at NF Moormans.

The model's ground water is one layer: TOPMODEL's, with a power-law transmissivity (n 1.47, largest deficit 0.1 m; decision 82). It drains in days to weeks. The gauges' dry seasons carry a slower part.

## The precedent: Scanlon et al. 2000, three stores in a Blue Ridge basin

Scanlon, Raffensperger, Hornberger and Clapp 2000 (*Water Resources Research* 36(9), 2575-2586; the full text read by Claude (hub)) modelled South Fork Brokenback Run (SFBR, 237 ha, Shenandoah National Park).

- **Three components:** a root zone; a storm-flow zone (perched, macroporous, the upper 1.5 m); and a groundwater zone under it.
- **Better fit:** the three-component model fit 12.5 % better on their objective (eq. 11) than standard two-component TOPMODEL.
- **Our layer is their storm-flow zone.** Their storm-flow zone's transmissivity falls linearly with depth, giving logarithmic recessions, with Smaxsf 0.08 m. Ours is a power law with a largest deficit of 0.1 m. Their groundwater zone is the store we lack.
- **The groundwater zone is TOPMODEL-type, not a linear store.**
  - Qgw = Q0gw exp(-S̄gw / mgw) (eq. 1).
  - Its recession gives 1/Q linear in time (eq. 2). That is the same diagnostic as our m, so the slow store can be judged by the same 1/q analysis on our gauges.
- **Their values** (Table 2, lumped for the whole catchment):

  | Parameter | SFBR | What it is |
  |---|---|---|
  | mgw | 0.0401 m | the groundwater zone's decay; "derived" from the master recession and held constant |
  | Q0gw | 0.0056 m/h | its outflow per unit area at zero deficit |
  | C | 0.06 h⁻¹ | recharge transfer coefficient, "C [T⁻¹] is a simple transfer coefficient" (eq. 5, below) |
  | Q0sf, Smaxsf | 0.10 m/h, 0.08 m | the storm-flow zone (ours: T0 and mp, not to change) |
  | Srzmax, TD | 0.15 m, 21 h | the root zone and its time delay (our t_d already cites this TD) |
  | initial Qgw share | 99.9 % | almost all the flow at the start is groundwater |

- **The recharge to it** (eq. 5): Qv = Σ min[C (Smaxsf - Ssf,i), Sgw,i] A_i, summed over the topographic-index bins i of area A_i. The drainage is linear in the storm-flow zone's perched thickness (Smaxsf - Ssf,i, Ssf,i being that zone's deficit), and limited by the groundwater zone's local deficit Sgw,i.
- **How slow it is.** The text gives the groundwater recession's half-life as t1/2 = mgw / Qgw0, "an average of 471 hours" (about 20 days), against under 36 h for the storm-flow zone (p. 2578, near Figure 8).
  - Here Qgw0 is "the discharge … at the initiation of the groundwater recession" (eq. 7): the recession's starting flow, not Table 2's Q0gw. With mgw at 40.1 mm, 471 h puts that starting flow at about 0.085 mm/h, roughly 2 mm/day.
  - Table 2's Q0gw (5.6 mm/h) is the outflow at zero deficit; mgw / Q0gw would be 7 h.

## The recommended path (Claude (hub)): take SFBR's groundwater zone, fit nothing

Take the structure and mgw (with Q0gw and C) from SFBR, a third Blue Ridge basin. Nothing is fitted on White Oak Run, so both our gauges stay fair tests and no new held-out basin is needed.

**How the lumped values map to cells.** SFBR's values are for the whole 237 ha catchment. TOPMODEL is built for that mapping, with one caveat on scale:

- **mgw is global in TOPMODEL.** One value serves every cell, as our layer's own decay does. It maps directly: each cell's groundwater deficit follows the topographic index, D_i = S̄ + mgw (λ̄ - λ_i).
- **Q0gw is a catchment outflow.** In TOPMODEL, Q0 = T0 e^(-λ̄) per unit area, with λ̄ the catchment mean of ln(a / tan β). So a cell's transmissivity at zero deficit is T0gw = Q0gw e^(λ̄_SFBR).
  - λ̄ depends on the DEM's cell size, a known TOPMODEL effect, so it must be worked out on SFBR at the resolution Scanlon used. SFBR can be cut from the same 3DEP DEM as our gauge basins.
  - For scale: at λ̄ = 8, T0gw would be about 17 m²/h (4.6e-3 m²/s). That is an illustration, not a value.
- **C maps cell by cell, as eq. 5 is written per index bin.** In a cell, the drainage to the groundwater zone is min[C (mp - D_i), Dgw_i] over a step's hours, with D_i our layer's deficit (so mp - D_i is its perched water) and Dgw_i the groundwater zone's deficit there. C = 0.06 h⁻¹ was fitted with Smaxsf 0.08 m, against our mp 0.1 m; that is lumped too.
- **What changes in the model.** The groundwater zone would be a second instance of the layer we have, with the exponential form it already supports (`setTransmissivity({ form: 'exponential' })`). It would take mgw and T0gw, be fed by C from the first layer, and seep out where it saturates, as the first does.
- **The steady start** follows the first layer's: Qgw = recharge gives S̄gw = -mgw ln(R_gw / Q0gw), then the relaxation days.
- **A caution to state up front.** SFBR's mgw (40 mm) is about 7 times our gauges' m (5.9 mm at White Oak Run). The two are not the same measurement:
  - our m comes from the first 14 dry days, where both stores still mix;
  - Scanlon's comes from a master recession of the slow tail.
  - So the model's 14-day m should rise, but not to 40 mm. The gauge runs are the test, as in part 5.

## The alternative: a linear store with time constant τ

A second store in each cell, Q = S / τ, with τ of order 100 days. It is fed by a share of the layer's drainage and comes back up either in the same cell or at the nearest channel cell (like decision 107's return-flow gather).

- Simpler: one float per cell, no lateral routing, and an exact steady state (S = τ × inflow).
- But it has no published Blue Ridge value. τ and the share would be fitted on White Oak Run, which spends the fair test and needs a new held-out basin (Staunton River or Paine Run in the Shenandoah Watershed Study, or a third USGS gauge).
- Its recession is exponential, so it does not show the 1/q line Scanlon found.

## What the sources say about where the water is held

- USGS describes Blue Ridge ground water as moving through the regolith (colluvium, alluvium and saprolite) and through fractures in the bedrock. In crystalline terrain most of the storage is in the saprolite, and storage in the fractured rock itself is limited, which keeps ground water young (USGS Virginia hydrogeology pages; Ground Water Atlas HA 730-L; search excerpts).
- At Coweeta in the southern Blue Ridge the weathering profile averages about 6 m to bedrock (Swank and Douglass 1975, as cited by a USDA Forest Service paper). No Virginia Blue Ridge figure yet.
- In the upper Potomac, base runoff from fractured rock under thick regolith is about three times that under thin regolith (USGS).
- **Ages.** Plummer et al. 2001 (*Chemical Geology* 179, 93-111) dated water from 34 springs and 15 wells in Shenandoah National Park.
  - Most spring water is 0-3 years old, and base flow to the high streams flushes in under 3 years.
  - δ18O gives about 5 years' mean residence (Plummer 2004).
  - SF6 ages swing from about 0 in January to about 3 years in late summer.
- **My estimate, to be checked:** water staying 1-3 years at about 1 mm/day of base flow is a moving store of roughly 0.4-1.1 m of water. At a drainable porosity of 0.05-0.1 that is a few metres to about 20 m of saturated saprolite and weathered rock. Today's layer recedes with an m of 3-5 mm.

## What it would cost

- **GPU:** the recommended path runs a second copy of the layer's step, so about as much again as the layer costs now (to be measured; the layer steps every 100 s of water, not every frame). The linear store is one small kernel.
- **Bindings:** the layer's kernels are near WebGPU's 8 storage buffers per stage. The second zone may need kernels of its own, as `chanDepth` did for erosion.
- **New constants:** mgw, Q0gw (as T0gw through SFBR's λ̄) and C, all from Scanlon 2000 Table 2 and marked as lumped for SFBR. mp, T0 and K_bed stay as they are.
- **Checks:** the water balance (check 68) gets a groundwater-zone line. The gauge runs are repeated on both gauges as fair tests. The spun-up scenes are regenerated, with one more field in the stored starts. A check on made ground has the zone's recession give 1/q linear in time with slope 1/mgw.
- **On the page:** streams would keep running through a dry month and shrink slowly, rather than shrinking within days. The ground-water readout would gain a "deep water" line.
- **Size:** about one part of a stage.

## Brad's answers (2026-12-06, through Claude (hub))

1. **Yes:** a groundwater zone with SFBR's values from Scanlon 2000, fitted to nothing (the recommended path).
2. Not the linear store.
3. Not answered by Brad. Claude (hub) chose Scanlon's own form: the zone seeps out where it saturates, by the topographic index (TOPMODEL's way), not gathered to the channels. This is revisable.

## Questions for Brad (as asked)

1. Should a groundwater zone be added, taking SFBR's values from Scanlon 2000 with nothing fitted?
2. Or the linear store instead, fitted on White Oak Run, with a new held-out basin?
3. Under either path, where the deep water comes back up: where it saturates (TOPMODEL's way) or at the streams.

## Sources

- Scanlon, T.M., Raffensperger, J.P., Hornberger, G.M., Clapp, R.B. 2000. Shallow subsurface storm flow in a forested headwater catchment: observations and modeling using a modified TOPMODEL. *Water Resources Research* 36(9), 2575-2586. doi:10.1029/2000WR900125. (Table 2, eqs. 1, 2, 11, p. 2578; read in full by Claude (hub).)
- Plummer, L.N., Busenberg, E., Böhlke, J.K., Nelms, D.L., Michel, R.L., Schlosser, P. 2001. *Chemical Geology* 179, 93-111. https://pubs.usgs.gov/publication/70023721
- Busenberg and Plummer, 17-year tracer record of SNP springs. https://www.usgs.gov/publications/a-17-year-record-environmental-tracers-spring-discharge-shenandoah-national-park
- Nelms, D.L., Harlow, G.E., Hayes, D.C. 1997. USGS WSP 2457. https://pubs.usgs.gov/publication/wsp2457
- USGS Virginia, Blue Ridge hydrogeology. https://va.water.usgs.gov/va123/4strat-BR.html ; Ground Water Atlas HA 730-L. https://pubs.usgs.gov/ha/ha730/ch_l/L-text4.html
- Coweeta weathering depth (Swank and Douglass 1975, as cited). https://research.fs.usda.gov/download/treesearch/25402.pdf
- Two-store recession theory: HESS 26, 4391, 2022. https://hess.copernicus.org/articles/26/4391/2022/
