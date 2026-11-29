# Stage 2 plan: ecology

Approved 2026-11-29 (Claude (hub), delegated by Brad), with the decisions at the end (DECISIONS.md 34-37). Stage 1 gave the watershed its ground, water, sediment, creep and two clocks
(storms, long term). Stage 2 adds plants: where they grow, how they change, and what they do to
the water and the ground. As in stage 1, everything lives on the GPU, every constant has a source
or says "chosen", and each part ends with checks passing and a short report.

## What a student or designer should be able to do

- See where forest, meadow, streamside (riparian) and wetland plants grow, and why: wetter
  hollows and valley floors, drier south-facing slopes, ground disturbed by floods and erosion.
- Change the ground or the water (a dam, a channel, a cleared slope) and watch the plants respond
  over years: a wetland behind a dam, willows along a new channel, forest returning to a scar.
- See plants change the water and the ground: forest soaks up more rain and slows runoff;
  roots hold soil so gullies cut more slowly; streamside plants roughen the flow and trap
  sediment.
- See the seasons: spring green-up, summer, autumn colour, bare winter branches.

## The model

### State per cell
- Cover of four plant communities, as fractions that sum to at most 1 (the rest is bare):
  forest (Blue Ridge oak-hickory and cove hardwoods), meadow (grasses and forbs, including
  pasture), riparian (alder, willow, sycamore along streams), wetland (sedges, rushes, cattail).
- Stand age or biomass for the forest (young trees hold less soil and slow less water).
- Soil moisture: a single bucket per cell (Manabe 1969), filled by infiltration from the water
  model, emptied by evapotranspiration and drainage.

### What makes a place suit each community (suitability, 0 to 1)
- Wetness: in storms, the soil-moisture bucket and how long the cell was under water; in the long
  term, the topographic wetness index ln(a / tan b) (Beven and Kirkby 1979) from the long-term
  mode's discharge.
- Light and heat: the heat load index (McCune and Keon 2002) from slope, aspect and latitude
  (38 N), which separates the dry south-west-facing slopes from cool, moist north-east-facing
  coves, as on real Blue Ridge slopes (e.g. Whittaker 1956, Great Smoky Mountains).
- Disturbance: bed shear stress and erosion or deposition in the last years (from the storm and
  long-term models), flooding depth and duration, slope failure. Riparian and wetland plants
  tolerate flooding and fresh sediment; forest does not.
- Soil depth: thin soil favours meadow and open woodland.
Each community's suitability is a product of simple response curves (chosen, each cited where a
source exists), drawn so a student can read them in the guide.

### How cover changes
- Growth toward suitability, logistic, at a rate per community (years to establish: meadow ~1-3,
  riparian shrubs ~5, forest canopy ~30-60; cited from succession studies in the eastern US,
  e.g. Oosting 1942 on old-field succession, chosen where no source fits).
- Competition: forest shades out meadow where both suit (cover shared by a priority rule).
- Loss: disturbance removes cover in proportion to the shear stress over a threshold
  (Istanbulluoglu and Bras 2005 couple vegetation and erosion this way), burial by sediment,
  long flooding (for forest and meadow), and mass failure.
- Seed supply: a community spreads from cells that have it (a short-range diffusion), so a
  cleared area fills in from its edges.
- Time: vegetation runs on the ground clock (years of rain in storms; years of average weather in
  the long-term mode), with growing seasons in the storm mode.

### What plants do back (feedbacks)
- Infiltration: soil under forest soaks up rain several times faster than bare or compacted soil
  (e.g. Bonell 1993; Price, Jackson and Parker 2010 for the southern Appalachians). A multiplier
  on the saturated hydraulic conductivity, per community, cited.
- Roughness: Manning's n for shallow flow through vegetation (Engman 1986, overland flow; Chow
  1959 for channels and floodplains): forest litter and meadow slow sheet flow, riparian
  vegetation slows floodplain flow.
- Erodibility: roots raise the critical shear stress and reduce entrainment (the excess-shear law's
  tau_c, decision 14, was set for vegetated soil; with vegetation explicit, bare soil drops toward
  Fischenich 2001's bare values, < 12 Pa, and cover raises it toward the vegetated range, 24-190
  Pa). In the long-term mode, K_sed and creep D vary with cover (Istanbulluoglu and Bras 2005).
- Evapotranspiration: forest transpires more than meadow (Hargreaves or Priestley-Taylor form,
  chosen per community from eastern US studies), so it dries the soil-moisture bucket faster.

## Drawing

- Ground colour from cover (replacing stage 1's proxy palette, decision 30).
- Instanced plants: trees, shrubs, grasses and reeds as simple low-poly shapes (cones and
  ellipsoids for crowns, blades for grass and reeds), placed on the GPU from the cover maps with
  a stable random scatter, with level of detail so 1024 x 1024 cells stay under 16 ms per frame.
- Seasons: colour from a day-of-year phenology for Blue Ridge deciduous forest (green-up in
  April, full summer green, autumn colour peaking in mid to late October, bare from November),
  following satellite phenology for the region (e.g. MODIS land-surface phenology). Evergreens
  (pines) keep their colour (hemlock, largely lost to the hemlock woolly adelgid, is left out: decision 57).
- Overlays: each community's cover, suitability, soil moisture, and the heat load index.

## Real scenes

- Start Doyles, Moormans and the Rivanna overview from the National Land Cover Database (NLCD,
  30 m, USGS / MRLC; the 2021 release or later) mapped onto the four communities, so the opening
  picture is today's land cover; generated hills start from suitability.
- A check that the model, run from bare ground on Doyles in the long-term mode for some decades,
  puts forest, meadow and riparian cover broadly where NLCD has them (a cover-class agreement
  score, reported, with no tuning to make it pass).

## Parts

1. Soil moisture, suitability and cover dynamics on the GPU, with the ground coloured by cover.
   Checks: soil-moisture water balance; suitability reproduces the expected patterns on test
   ground (a north and a south slope, a wet hollow, a floodplain); cover grows toward suitability
   at the set rates; disturbance removes it; same seed, same result.
2. Feedbacks: infiltration, roughness, erodibility, evapotranspiration. Checks: a forested slope
   makes less runoff and sediment than the same slope bare, by amounts matching the cited
   plot studies within their spread; the water and sediment balances still close.
3. Drawing: instanced plants with level of detail, seasons. Checks: frame time under 16 ms at
   1024 with full cover; pictures.
4. Real scenes from NLCD, and the agreement score against NLCD after a long-term run.
5. Interface and guide: plant tools (plant or clear an area), the overlays, a season control, and
   guide steps for the ideas (suitability, succession, feedbacks), checked against Brad's prose
   rules before committing.

## Not in stage 2

Fire, grazing and land use beyond clearing and planting; individual species; animals; climate
change scenarios; groundwater beyond the soil-moisture bucket (and TOPMODEL's saturation deficit,
part 2); rain-splash detachment (decision 47).

## Decisions (2026-11-29, Claude (hub), delegated by Brad)

1. Five communities: forest is split into cove (mesic) hardwoods and dry oak-pine / oak-hickory,
   which the heat load index separates (Whittaker 1956). Everything above that says "forest"
   means both.
2. Real scenes start from NLCD by default, with a "start from bare ground" option; the agreement
   check runs from bare ground.
3. Plants are drawn as stylised shapes, made beautiful (soft shaded crowns, slight colour variation
   per plant, canopy about 25-30 m, distant plants as cover colour); no photo billboards. At 2048,
   fewer plants or cover colour only; frame time reported at both sizes.
4. Seasons in the storm mode only; the long-term mode shows a fixed mid-summer state.
5. Part 2's plot-study checks name the studies and the numbers compared (e.g. forest / bare runoff
   and sediment ratios), with no tuning to pass.
6. Part 5 adds a plant / clear brush with a community choice, and the time since disturbance as a
   thin vegetation band on top of the section cut.

## Notes from the part 1 review (2026-11-29, Claude (hub))

For part 3 (drawing):
- Blend the ground colour continuously by cover fraction, with no hard class edges, on top of stage D's lighting, ambient occlusion and haze (part 1's cover colours look flat and posterised).
- Distinct, harmonious hues: cove a deep cool blue-green, oak-pine a warmer olive or grey-green, riparian a fresh bright green, wetland teal with ochre, meadow straw, bare earth warm brown. On Doyles the north/south slope contrast should be the first thing you see.
- Map view: a cover legend and a stronger palette that still prints.

For part 4 (real scenes): Doyles started from suitability has no meadow, which is right for potential natural vegetation, but the real valley (Browns Cove) has pasture, which NLCD brings in. The cover-agreement check reports both: model against NLCD, and the potential vegetation against NLCD's natural classes.
