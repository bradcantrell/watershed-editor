# Stage 3 plan: beaver meadows

Approved 2026-12-01 (Claude (hub), delegated by Brad; Brad approved beaver meadows as a stage), with the decisions at the end (DECISIONS.md 87). Part 1 is done (decision 88): the siting map and the "beaver sites" overlay, check 70. Part 2 is done (decision 89): dams, leakage, the yearly 2-year-flood rule and the "floods breach dams" option, checks 71-73. Part 3 is done (decision 91): the colony cycle, dispersal, decay, food, scene files, checks 74-75. Part 4 is done (decision 92): the interface, the overlays, lodges, the readout and the guide, check 76. Stage 3 is complete. Brad said yes to beaver meadows as a stage (2026-12-01, relayed by Claude (hub)); decision 85 and open item 17 recorded the idea. Every number below is either from a source I read (named, with the page or table) or marked **chosen**. Where a source was found but not read, it says so; those are on open item 14's library list.

## What a student or designer should be able to do

- Release beavers on a stream and watch them choose where to build: low, gentle reaches with trees close by, not steep runs, and not big rivers whose floods would wash a dam away.
- See a dam pond water to its crest, the pond trap sediment, and wetland plants take over the flooded ground.
- See the cycle a single wildlife study can't show: the colony leaves after a few years, the dam breaks, the pond drains to a wet meadow that stays open for decades, and beavers return later to dam the same valley again.
- Compare with their own dams (the wall tool): a beaver dam leaks, is low (about 1 m) and does not last, and the meadow it leaves is its lasting effect.

## What the model has already (and what it doesn't)

- **Water and ground.** The storm model ponds water behind raised ground. The wall tool (`lineApply` in `model/terrain.js`) raises the ground along a stroke to a level crest with sloping sides, only where the crest is above the ground, so a wall ends where it meets the valley side. Still water drops its sediment (deposition 0.05/s, `DEPOSITION_RATE_PER_S`), so a pond traps sediment with no new code.
- **Plants.** Ecology already kills upland forest and meadow under water deeper than 0.5 m (`ECO_FLOOD_M`, 10/yr loss), lets wetland plants live in it (`ECO_FLOOD_LOSS_PER_YR`), counts fresh deposition as disturbance (`ECO_DISTURB_M`), and gives wetland plants flat, soaked ground (`ECO_WETLAND_WET`, `ECO_WETLAND_SLOPE`). The water under the ground (decisions 80-82) sets the wetness. So a pond and its drained floor get wetland and meadow without new rules, if the drained floor stays wet enough. Part 3 measures whether it does.
- **Time.** The beavers' clock is years, the same clock the plants use: in the storm mode the ground clock (`erosion.yearsFor`) runs about 22 years of rain per minute at the defaults (4 s of water a frame at 60 frames/s, 30 mm/h, morphological factor 200, 1,100 mm/yr). A 4-year colony is about 11 s and a 70-year meadow about 3 minutes, which suits watching. The long-term mode steps 200 years (`LT_DT_YEARS`), too coarse for the cycle; beavers run in the storm mode only and the long-term mode pauses them (as proposed, approved).
- **Missing.** Nothing decides where beavers live, builds or removes dams on its own, lets water through a dam, or remembers how old a pond or meadow is.

## The model proposed

### 1. Where beavers can build (siting)

A map over the channel cells, recomputed every few ground years (food changes slowly) and after the ground is edited. A cell is a possible dam site when all of these hold:

- **A stream.** Drainage area from the long-term routing (already computed for the wetness index) over a minimum, **chosen**: the smallest stream that carries water through a dry summer. The baseflow test below also excludes cells with almost no water.
- **Gradient.** BRAT found no dams where the reach slope exceeded 23 %, "some sparse dams" at 17-23 %, and reduces capacity one class above 17 % (Macfarlane et al. 2017, Geomorphology 277, 72-99, section 3.1.4, p. 82). Allen (1983, HSI model, FWS/OBS-82/10.30) is used for suitability falling from optimal at 6 % or less to unsuitable at 15 % (cited in decision 85, p. 9 and 12; the USGS copy now refuses automated reads, so part 1 rechecks it by hand). Retzer (1956) "never found beaver colonies on streams where slope exceeds 15 %" in Colorado (as cited by Macfarlane et al. 2017, p. 82). Suitability (decision 2): 1 up to 6 % (Allen's optimum), falling linearly to 0.5 at 17 %, a sparse band at 17-23 % (0.25 falling to 0, BRAT's class lower), and 0 above 23 % whatever else (BRAT). Slope is the reach slope along the flow path over about 100 m, **chosen** (BRAT uses about 250 m reaches; 100 m is 10 cells here).
- **Food and building wood.** Woody cover (cove, oak-pine and riparian) near the stream. BRAT scores the vegetation within 30 m of the water ("most of the woody species utilized by beaver occur within 30 m of the edge of water") and within 100 m, its "maximum harvest distance"; it notes "Allen (1983) considered a 200 m forage buffer, but conceded that a majority of foraging occurs within 100 m", and that about 150 m was the largest distance seen at a few sites, 100 m at thousands of others (Macfarlane et al. 2017, pp. 76-77). Proposed: food = mean woody cover within 30 m (weight 1) and within 100 m (weight 0.5, **chosen**); none counts beyond 100 m, and the "200 m" is kept only in the guide's text as Allen's outer bound.
- **Baseflow: can the dam be built?** Stream power Ω = ρ g Q S (W per metre of channel; Macfarlane, Wheaton and Jensen 2014, Utah BRAT final report, Appendix A, p. 106). Statewide membership: "can build dam" 0-150 W, fading to 175; "probably can" 150-190; "cannot" from 180-190 W up (p. 106). Q is a low flow from the USGS regional equations for the Virginia Blue Ridge (Austin, Krstolic and Wiegand 2011, SIR 2011-5143, Table 10; the Blue Ridge equations exist, pseudo R² 0.93 for the first, but the coefficients are images in the PDF and were not read yet: part 1 transcribes them).
- **Flood: will the dam last?** The 2-year flood Q2 from the Blue Ridge peak-flow equation, log10 Q2 = 2.127 + 0.709 log10 DA (Q2 in ft³/s, DA in mi²; Austin, Krstolic and Wiegand 2011, SIR 2011-5144, Table 3; R² 0.98, standard error of prediction 18 (the table's percent column)). Statewide Q2 stream power membership (Utah report, Appendix A, p. 107): "dam persists" up to 1,000-1,200 W; "occasional breach" 1,000-1,400; "occasional blowout" 1,400-2,400; "blowout" from 2,000-2,400 W. The report's example: a dam on the upper Logan River breached at about 1,200-1,400 W and blew out at about 2,000-2,400 W in the 2014 spring runoff (p. 28). For scale: 1 km² of Blue Ridge drainage gives Q2 ≈ 1.9 m³/s, so 565 W at 3 % (the dam persists); 10 km² gives ≈ 9.9 m³/s, 1,940 W at 2 % (occasional blowout) and 970 W at 1 %.
- **Too large.** BRAT's drainage limit is 4,600 km² outside one Utah region (Macfarlane et al. 2017, p. 82). The largest scene drains well under 1,000 km², so the limit never binds here; stream power does the work. It is kept as a constant with its source.

The thresholds come from Utah, mostly snowmelt streams. Using them on rain-fed Blue Ridge streams is an assumption, said in the guide.

### 2. Dams

- **A dam is an object.** It records its site cell, the direction across the flow, its crest height, the cells it covers, and each cell's ground before it was built. It is applied with the wall tool's mechanism: level crest at the site's ground plus the dam height, sides of `LINE_SIDE_SLOPE`, raised only where the crest is above the ground. So its length is wherever the valley sides rise above the crest, capped at a maximum length.
- **Height.** Primary dams (with the lodge or food cache) average 1.33 m (SD 0.47), and secondary dams 0.87 m (SD 0.31), over 500 dams in Utah and Idaho (Hafen et al. 2020, Earth Surface Processes and Landforms 45, 2664-2674, p. 2669). The same paper's review table gives a typical height of 0.2-2.2 m, a mean of about 1.0 m, and crest lengths from 0.5 to 308 m, with means between 16 and 69 m (Table 1, p. 2665). Macfarlane et al. (2017, p. 82) give primary dams "roughly a meter", secondary "at least 30-50 cm". Proposed: primary 1.33 m, secondary 0.87 m, each varied by its SD and drawn per dam; maximum crest length 308 m (Hafen's range). Height grows to full over the first building season, **chosen** (one ground year).
- **How many.** A colony's complex averaged 6.1 dams (SD 4.5, range 1-21; lognormal fit, mean 4.7 and SD 2.0) (Hafen et al. 2020, pp. 2669-2670). Proposed: a colony builds its primary dam first, then adds secondary dams up and down its reach at a rate **chosen** (about one a year), drawn to the lognormal count, spaced so each new dam sits at the head of the last pond (where the backwater ends) and limited by BRAT's dam density class for the reach: occasional 1-4 dams/km, frequent 4-15, pervasive 15-40 (Macfarlane et al. 2017, pp. 76-77).
- **Material.** The dam is wood and mud, not soil from the cell. It is added to the ground as material that erodes at the rock rate (`ROCK_ERODIBILITY`), not as loose soil, so the overflow does not simply wash it out; failure is the rule below. It is counted in the sediment ledger as "built by beavers" and leaves as "washed out of dams".
- **Leakage.** Real dams leak through and under; one cell's ground can't. A small kernel over the dam cells moves water from the pond side to the downstream side at a rate in proportion to the head across the dam, **chosen** (I found Ronnquist and Westbrook 2021, Science of the Total Environment 785, on dam flow states, but could not read it; part 2 reads it for a source or keeps "chosen"). Leakage rises after the colony leaves (no repairs), **chosen**. It moves water, so the water ledger still closes.
- **Failure in floods.** The storm mode rains as one long storm (the ground clock counts years in rain), so the flow at a dam is a storm flow nearly all the time, not a baseflow or a 2-year flood. So failure follows the regional Q2 stream power, not the simulated flow: each ground year, a standing dam breaches or blows out with a probability set by the reach's BRAT class, **chosen** within the class (for example, persists 0, occasional breach 0.1/yr, occasional blowout 0.2/yr, blowout 1/yr). A breach lowers the crest part-way in a notch, and the colony repairs it the next year if it is still there; a blowout removes the dam. An opt-in "floods breach dams" toggle (decision 1) also applies the same BRAT breach and blowout thresholds to the simulated stream power over the dam, so a user can stage a flood; off by default.
- **When a dam goes**, its remaining material goes into the water as suspended sediment at its cells, so it travels downstream, and the flow through the gap then cuts into the pond's sediment by the existing erosion.

### 3. The colony cycle

A short list of colonies, each with its site, its dams, its age and its state, stepped once per ground year from a seeded random stream (same seed, same story).

1. **Release or arrive.** The "release beavers" tool, or a disperser from another colony, settles at the best free site within reach: suitable, not within one territory of another colony (spacing **chosen**, about 1 km of stream; I found no verified colony density for Virginia), and within the disperser's range. Sun, Müller-Schwarze and Schulte (2000, Canadian Journal of Zoology 78, 393-398) is cited in an abstract for 3.5 ± 0.9 km (males) and 10.2 ± 2.4 km (females), 74 % starting downstream, in New York; not yet read in full. Every map here is under 20 km across, so in practice a disperser can reach any reach on the map; the range matters for the order sites fill.
2. **Build.** The primary dam, then secondary dams as above.
3. **Leave.** Each year a colony leaves with a probability set so the mean occupancy matches the cited mean. Wright, Flecker and Jones (2003, Ecology 84, 3162-3173, p. 3163): on the Huntington Wildlife Forest (Adirondacks), "beaver remain active at a site for an average of 4 years (range 1-20 years; C. Demers, unpublished data)". Proposed: a yearly leaving probability of 1/4 (a geometric occupancy, mean 4 years), with no colony past 20 years. Alternatives found but not read in full: 2.6 years in boreal Finland and in Lithuania (search summaries). The guide says these vary with food: Wright and Jones (2002, Oecologia 132, p. 96) put Adirondack ponds at "typically occupied for <10 years".
   - **Food.** A colony thins woody cover within 100 m of its ponds while it stays, at a rate **chosen**, so the cut zone is visible. In part 3 it does not change the leaving probability (that would make the mean a result, not an input); food feeding back on leaving is left for later.
4. **Breach and drain.** After the colony leaves, dams are not repaired: each loses height over a few years, **chosen** (Wright et al. 2003, p. 3163: "Once abandoned, dams disintegrate causing ponds to drain and exposing accumulated sediments", p. 3163; areas next to the old dam "can remain under standing water for several years", p. 3164), and floods take them as above.
5. **Meadow.** The drained floor becomes wet meadow of grasses and sedges (Calamagrostis canadensis and Carex at the HWF), and "these meadows can persist for over 70 years, and rarely, if ever, revert back to the original, forested riparian zone (Remillard et al. 1987)" (Wright et al. 2003, p. 3164); "can persist for over 50 years" (Wright and Jones 2002, p. 97). Abandoned ponds also become alder swamps there (Wright and Jones 2002, p. 97), which the riparian community covers. The model's plants do this through flooding, deposition and wetness, with no beaver rule. Part 3 measures how long the meadow stays open, and reports it against "over 70 years" without tuning to it. If it falls short, part 3 reports why (for example, the drained floor drying too fast) and proposes a process for review.
6. **Return.** A site becomes free again once its colony has gone, and a disperser can settle it again, often damming the same valley floor. Hyvönen and Nummi (2008, Wildlife Biology 14) are cited in a summary for recolonisation about 9 years after abandonment (6-13, four events) in Finland; not read in full, so not used as an input: recolonisation is a result of dispersal and the free sites, and part 3 reports it.

### 4. Sediment behind dams

No new rule: ponded water is still, the existing deposition drops the load, and a breach lets the flow cut back into it. Part 2 measures the pond's accumulation in cm per ground year on test ground, and reports it against measured rates (not a target):
- 45 ponds in the southern Rocky Mountains, aged by imagery and ⁷Be, ²¹⁰Pb and ¹⁴C: median 5.7 cm/yr, mean 11.6 cm/yr, falling with pond age (Rees, Lininger, Landis and Briles 2024, Science of the Total Environment 949, 174951, doi:10.1016/j.scitotenv.2024.174951, abstract, via PubMed).
- 13 ponds at a Eurasian beaver site in Devon, England: 5.4 ± 3.0 cm/yr over the site's 5 years (Puttock et al. 2018, Earth Surface Processes and Landforms 43, 2358; results).
The model's rate depends on the storm and the morphological factor (sediment supply per ground year), which are teaching settings, so a mismatch is reported with that reason, not tuned.

## Interface

- **A beavers layer**, on and off in the sidebar ("beavers"). When on, colonies are drawn as lodges at their sites (a low mound of sticks in the pond), and abandoned sites as a broken dam line. Off hides them and pauses the cycle (dams already built stay; decision 5).
- **"release beavers" tool**, beside the wall and channel tools: tap or click a stream. If the reach can't take a dam, a notice says why, in plain words and without colons, for example "Too steep here, beavers build on gentle streams", "No trees close enough to eat or build with", "Floods here would wash a dam away", "No stream here".
- **An overlay of ponds and meadows by age**: pond now (by years since it was dammed), draining, and meadow by years since it drained (under 10, 10-30, 30-70, over 70), with a legend. It packs into the overlay value ecology already writes (`overlayData.y`), so the draw stays within WebGPU's 8 storage buffers per stage (decision 82). A second view of the same overlay shows where beavers could build (the siting map), so students can see the rules.
- **The readout** adds colonies, dams standing, pond area and meadow area while the layer is on.
- **Guide steps** (two): "Beavers build dams" (where and why, with the source places named, since the numbers come from Utah, Idaho, New York and Colorado and not Virginia), and "After the beavers leave" (the meadow and the cycle). Checked against Brad's prose rules before committing.
- **Phones.** The tool works by tap like the other tools, the layer button and overlay fit the phone sidebar, and the lodges are drawn large enough to see at phone size. Checked at a phone viewport, extending checks 51, 52 and 55 (layout, touch, guide).
- **Scenes.** A scene file saves the colonies, dams (with the ground under them), the random stream's state and the pond and meadow ages, so a saved story resumes.

## Checks

1. **Siting** (part 1): on test ground with one valley in four reaches at 3, 10, 18 and 25 % slope, and woody cover cleared on one bank downstream: sites only where the gradient rules allow (none above 23 %, suitability 1 at 3 %, between 0.5 and 1 at 10 %, sparse at 18 %), none where woody cover within 100 m is gone, none where Q2 stream power is in the blowout class (a reach given a large drainage area). Each failure names the rule.
2. **A dam ponds water to its crest** (part 2): a dam on a gentle test valley, leakage off, steady inflow: the water surface behind it settles to the crest (within 1 cm) and overtops; with leakage on it settles at or below the crest and passes the inflow through. The pond reaches upstream about height / slope (within a cell).
3. **Mass balance** (part 2): the water ledger closes through building, leakage, breach and blowout, as it does now (1e-6 of the rain, decision 79); the sediment ledger closes with the new "built by beavers" and "washed out of dams" terms.
4. **The pond traps sediment** (part 2): accumulation in cm per ground year reported against Rees et al. 2024 and Puttock et al. 2018 (not a pass or fail on the number; it fails if nothing settles).
5. **The cycle's statistics** (part 3): the colony logic run alone (no water, the same code) for 2,000 colonies: mean occupancy 4 years within its standard error (about ±0.1), none longer than 20 years; secondary dam counts follow the lognormal (mean 4.7 ± its standard error); breach and blowout rates per class as set. Recolonisation times reported.
6. **Same seed, same story** (part 3): two runs with the same seed give the same colonies, dams and ages.
7. **The meadow stays open** (part 3): one full cycle on a test valley, then the ground clock run 100 years: how long the drained floor stays meadow or wetland (cover of trees under a set share, **chosen**), reported against "over 70 years" (Wright et al. 2003). It asserts the meadow stays open for as long as the cycle sets and the plants respond; the comparison with "over 70 years" is reported, not passed on (decision 3).
8. **Plants respond** (part 3): forest dies under the pond, wetland takes the pond's edges, the cut zone thins around an active colony.
9. **Interface** (part 4): layer, tool, notices, overlay legend, readout and a phone viewport; frame time unchanged within noise with 32 colonies at 1024 and at 2048 (the beaver kernels run per ground year and per dam, not per cell per frame).
10. **Existing checks** keep passing; check 64 (bit-for-bit water kernels) is untouched because the water and erosion kernels don't change.

## Parts and costs

| Part | What | Effort |
|---|---|---|
| 1 | Siting map on the GPU: reach slope, drainage area, low flow and Q2 from the USGS Blue Ridge equations, stream power classes, food within 30 and 100 m. The "where beavers could build" overlay. Check 1. | M |
| 2 | Dams as objects: building with the wall mechanism, height and count from Hafen et al., leakage, breach and blowout, decay, ledgers. Checks 2-4. | M |
| 3 | Colonies: the seeded cycle (arrive, build, leave, decay, meadow, return), dispersal, food thinning, scene saving. Checks 5-8. | M-L |
| 4 | Interface: layer, tool and notices, lodges drawn, overlay by age, readout, two guide steps, phones. Check 9, pictures. | M |

GPU cost is small: the siting map once every few ground years (one per-cell kernel, well under 1 ms at 1024); each dam change one per-cell kernel like a wall stroke; leakage one small kernel over the dam cells per batch. The hot water and erosion kernels don't change, so their 8-buffer limit and check 64 are not touched.

Readback: the colony logic runs on the CPU (a few dozen colonies, plain JavaScript in `model/beaver.js`, no DOM) and needs the free sites from the siting map. That is a small readback (a compacted list of site cells, about 16 kB) when the map is refreshed and when a colony looks for a site, a few times a minute at most, not every frame. The project rule is to read back only for checks, probes and saving, so decision 4 accepts it a few times a minute, outside checks and saving, and never while the page rests.

## What can't be calibrated

There is no beaver dam census for the Rivanna's Blue Ridge streams that I found, and no Virginia colony density or occupancy record. So:
- The siting thresholds are BRAT's, fitted on 2,852 dams in Utah (Macfarlane et al. 2017).
- Heights and counts are from 500 dams in Utah and Idaho (Hafen et al. 2020).
- Occupancy is from one Adirondack forest (Wright et al. 2003, from unpublished data).
- Sedimentation rates are from Colorado, Wyoming and England.
None is fitted to Virginia, and none can be checked against it. The stage is a teaching and design process: it shows how beavers choose sites, what a dam does to water, sediment and plants, and how a meadow outlives the dam, with every number traced to the place it was measured, not a forecast of where beavers will build on Doyles. The guide says this plainly.

## Not in this stage

Beaver population size, trapping, predators and disease; canals and lodges as hydraulic features; beaver dam analogues (people building beaver-like dams), though the wall tool is close; the long-term mode's statistical beaver effect; changes to the water kernels.

## Decisions (2026-12-01, Claude (hub), delegated by Brad)

1. **Failure in floods: the yearly Q2 rule only**, as BRAT does. The simulated storm does not breach dams by default, since the continuous default rain would wash every dam out. An opt-in "floods breach dams" toggle uses the simulated stream power over a dam against the same BRAT breach and blowout thresholds, so a user can stage a flood. Alternative logged: storm washouts always on.
2. **Gradient: BRAT's field limits**, fitted on 2,852 dams: none over 23 %, a sparse band at 17-23 % (capacity one class lower), with Allen's 6 % optimum shaping suitability below 17 %. Alternative logged: Allen's zero at 15 %. So the siting suitability is 1 up to 6 %, falling linearly to 0.5 at 17 % (**chosen** shape between Allen's optimum and BRAT's band), held at half of that (0.25 to 0) across 17-23 %, and 0 above 23 %.
3. **The meadow check asserts internal consistency** (the meadow stays open for as long as the cycle sets, and the plants respond) and reports the comparison with Wright et al. 2003's "over 70 years", without passing on it: the source is qualitative.
4. **The free-site readback** a few times a minute is accepted. It stays out of checks and saving, and there is no readback while the page rests.

As proposed (approved with the plan): beavers in the storm mode only, the long-term mode pausing the layer with standing dams kept as ground; a fixed yearly leaving probability (mean 4 years), food depletion feeding back later if wanted; the layer off pauses the cycle and keeps the dams; lodges and dams drawn as simple shapes in the stage 2 style.

## Notes from the part 1 review (2026-12-01, Claude (hub))

For part 4: the "beaver sites" overlay is nearly invisible at full-map zoom (one-cell lines, pale colours on the light map, and no legend in the capture). Draw stream cells about 3 px wide at map zoom (a screen-space dilation in the overlay's shader), use stronger colours for "could build" against the reasons not to, and check that the legend shows in the map view.
