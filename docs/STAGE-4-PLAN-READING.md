# Stage 4 plan: reading the watershed

Approved 2026-12-03 by Brad, all seven decisions as recommended (relayed by Claude (hub); DECISIONS.md 100). Part 1 is built (decision 100): the leaf, check 84. Part 2 is built (decision 101): the time to the edge, stream order and streams on the map, check 85; 0.1 km² matches NHD's network density to about 10 %. Part 3 is built (decision 102): the stream card and the names, check 86; the start's main stem reads "dry now", a true reading (open item 13). Part 4 is built (decision 104): the date clock and speed steps, 10 min/s at full power and 1 min/s in balanced and saver, check 87. Part 5 is built (decision 105): the long profile from the card's "follow downstream", check 88. Part 6 is built (decision 106): four guide steps and the seasons step amended. All six parts are built. Part 1 corrected two things here after reading TR-55: sheet flow runs up to 300 ft, not 100, and on hillsides the walk uses TR-55's speeds even where the model's water is wet (decision 100). Brad said yes to the stage (2026-12-03, relayed by Claude (hub)). The ideas come from a Hudson River watershed simulator Brad saw; we borrow ideas only, not its look or its code. Every number below is either from a source (named, with where in it) or marked **chosen**. Where a source is named but has not been read here yet, it says so, and the part that uses it reads it first (open item 14's list).

## What a student or designer should be able to do

- Drop a leaf anywhere and watch where the water from that spot goes, and how long it takes to leave the map. Then build a dam, let beavers flood the valley, or clear a slope, drop the leaf again, and see the trip change ("3 h 10 min before your dam, 5 h 40 min now").
- Click a stream and read what it is: how much land drains to it, how much water it carries, how fast, its order in the network, how long its water takes to reach the edge, how it compares with its normal flow, and, on the Rivanna scenes, its name.
- See the whole map coloured by how long water takes to leave it, or by stream order, and on the map view see the stream network drawn by how much it carries.
- Read the time as a date and an hour, and set the speed in plain steps (a minute a second, an hour a second, a day a second), with the season following the calendar when it runs fast enough to matter.
- Draw the long profile of a stream from a clicked point down to the edge: ground, water surface, flow and travel time along its length.

## What the model has already (and what it doesn't)

- **Live flow.** The water's depth and velocity per cell (`water.depth`, `water.velocity`, decision 79), read back for checks and probes. Where it is wet, the velocity is the trip's speed.
- **Routing over the filled surface.** The long-term mode's D8 routing and drainage area (`model/longterm.js`), and the wetness index from it (`ecology.env`, decision 82). It covers dry ground, where the live flow has nothing to say.
- **The section panel** (`view/sectionView.js`): a profile drawn along a straight line sampled on the GPU. The long profile reuses its style, not its sampling.
- **Base flow at steady state** (decisions 81, 96): TOPMODEL's steady flow at a cell is R a, with R the steady start's recharge (180 mm/yr) and a the drainage area. That is the "normal" flow the card compares with.
- **Missing.** No travel time anywhere, no stream order, no names, no calendar, no downstream walk.

## The model proposed

### 1. Drop a leaf: the path and its travel time

**The walk.** A CPU walk on one readback (depth, velocity, the D8 receivers and drainage area), at the clicked cell:
- **Wet** (depth over SETTLED_DEPTH_M, 1 mm): move with the live velocity, a semi-Lagrangian step of at most half a cell, bilinear velocity, time += length / speed.
- **Dry, or a film:** follow the D8 receiver over the filled surface (the routing the long-term mode uses), with the speed of the flow that would run there:
  - **Sheet flow** for the first stretch from a divide: TR-55's kinematic sheet-flow travel time, Tt = 0.007 (n L)^0.8 / (P2^0.5 S^0.4) in hours (L in ft, P2 the 2-year 24-hour rain in inches; USDA SCS 1986, Technical Release 55, chapter 3, eq. 3-3; Manning's n for sheet flow, Table 3-1), over at most 100 ft (30 m), TR-55's limit (chapter 3).
  - **Shallow concentrated flow** after that: V = 16.1345 S^0.5 ft/s unpaved (TR-55, Figure 3-1 and Appendix F).
  - **Channel** where the drainage area passes the channel threshold (below): Manning's equation with the hydraulic geometry of the next item, or the live velocity where wet.
  - TR-55 has not been read here yet. Part 1 reads it (chapter 3, Table 3-1, Figure 3-1, Appendix F) and transcribes the constants with their pages.
- **Through a pond** (a beaver pond, or water behind a wall): when the walk enters still water (speed under SETTLED_SPEED, 2 cm/s, over a connected body deeper than 0.1 m, **chosen**), the time added is the pond's volume over its outflow, V / Q. That is the mean residence time of a well-mixed pond, and the right one for a plug-flow pond too. The walk then jumps to the pond's outlet cell. The volume and outflow come from the same readback: the pond's cells flood-filled from the entry, and the flux leaving them.
- **The end:** an open edge (time to the edge), a closed basin (a pond with no outflow: "stays here"), or a cap of 20,000 steps, **chosen** (a 2048 map's longest path is about 6,000 cells).

**GPU tracer or CPU walk?** A CPU walk, as proposed:
- One leaf needs one path. A GPU tracer pays for many particles to answer one question, and its path is harder to read back as a line and a time.
- The readback is the cost: depth and velocity at 2048 are 16 + 64 MB, about 0.1-0.3 s here, once per drop. It goes through `guarded()` (decision 97).
- The walk itself is a few thousand steps in JavaScript, under 10 ms.
- A GPU tracer stays the option for "drop a thousand leaves", which is not in this stage.

**On screen:** a leaf marker moving down the path at a speed set so the trip takes about 10 s of screen time whatever its length (**chosen**), and a line drawn behind it. A card at the end: "reached the edge after 5 h 40 min, 8.2 km". The last path stays as a faint ghost, so the next drop from the same spot shows "3 h 10 min before, 5 h 40 min now" and the lines differ where the change is.

### 2. The stream card

On a click with the look tool over a cell whose drainage area passes the channel threshold, or a long press on phones (the long press shows the value under the finger today, decision 73; over a stream it shows the card instead):
- **Drainage area:** from the routing (km²).
- **Discharge:** the live flow through the cell, summed across the channel (the cells either side along the flow-normal line where wet), m³/s.
- **Mean speed:** the live speed at the deepest cell of that cross-section, m/s.
- **Stream order:** Strahler's (Strahler 1957, Transactions of the American Geophysical Union 38, 913-920), on the D8 network above the channel threshold.
  - **Channel threshold:** the drainage area over which a cell counts as a stream. Proposed 0.1 km², **chosen** for now. Part 2 compares the orders it gives on the Rivanna scenes with NHDPlus HR's StreamOrde at the gauges and reports it, and then the threshold may be set to match NHD's network density instead (a choice for Brad, decision 3).
- **Time to the edge:** the leaf walk from this cell.
- **Against normal:** the discharge over R a, the steady base flow at this cell (decisions 81, 82), said in words: "about normal", "2 times normal", "20 times normal (a flood)". The bands are **chosen**.
- **Name** (Rivanna scenes): from NHDPlus High Resolution flowlines (USGS, HU4 0208; the GNIS_Name attribute), rasterised at import by a Python tool onto the scene grid, and snapped to the model's channel within 3 cells (**chosen**). They are stored as a small index grid (u16, deflated as decision 98) plus a name table in `scene.json`. The data source is recorded in `scene.json` as the scenes' DEM and NLCD sources are. Unnamed reaches say "unnamed tributary of" the next named reach downstream.

#### Part 3 in detail (2026-12-03, while the final videos render from f707024)

- **The names, as built** (`tools/nhd_names.mjs`; `scenes/<scene>/names.u16.z` and a `names` entry in `scene.json`). The plan said a Python tool. The fetch is one (`tools/nhd_flowlines.py`, part 2), but the snap is in Node, because it routes with the page's own code (`model/leaf.js`: the filled heights, D8 with every edge open, channels over 0.1 km²). A change to the plan, agreed with Claude (hub).
  - Each named NHD line's cells snap within 3 cells to the channel cell whose drainage area is nearest NHD's (by ratio). The name then runs down the model's channel from the line's top snapped cell to its lowest.
  - Lines are taken largest first, and a cell keeps the first name it gets, so main stems keep their names at confluences. A name's stretches that do not meet are joined down the channel, up to 80 cells.
  - Doyles: 9 names on 2,555 cells. Moormans: 39 names on 17,771 cells.
  - One name in each has no cell: Big Branch (Doyles) and Stony Run (Moormans). Both NHD lines start at the map's edge, and their catchments are outside it. The model takes no water in at its edges, so these streams are not on the model's map. `names.json` lists them as "from beyond the map". The check excludes them and says so.
  - Stored as `names.u16.z` (u16 a cell, 0 no name; deflate-raw, as decision 98): 5 KB for Doyles, 31 KB for Moormans. The table, the source and what was placed go in `scene.json`'s `names` entry.
- **The card** (a click with the look tool on a channel cell; a long press on phones). Its lines, for the prose check:
  - the name: "Doyles River", or "unnamed tributary of Doyles River" (the first named cell down the D8 channel), or "unnamed stream" (none downstream, or made-up ground);
  - "drains 12.3 km²";
  - "carrying 0.42 m³/s, about normal", or "dry now" under 0.001 m³/s (chosen);
  - "flowing 0.35 m/s where it is deepest" (since decision 138 "strongest");
  - "stream order 3";
  - "water from here reaches the edge in 5 h 20 min" (the leaf's walk), or "water from here has no way out";
  - a button, "follow downstream", for part 5's long profile.
- **Against normal** is the discharge over R a, with R the steady recharge, 180 mm/yr (`SUB_START_RECHARGE_MM_PER_YR`); "a flood" is set by the site's 2-year flood instead, Q2 from its drainage area by the Blue Ridge regression already used for the beavers (`BEAVER_Q2_EQ`: Austin, Krstolic and Wiegand 2011, USGS SIR 2011-5144, Table 3; Claude (hub)). The words:
  - under 0.5 R a: "less than half of normal";
  - 0.5 to 1.5 R a: "about normal";
  - from 1.5 R a up to Q2: "N times normal", N rounded (the bands of R a chosen);
  - Q2 and over: "N times normal, a flood", the high water of a typical year or two.
  - On Doyles River at 12.3 km², R a is 0.07 m³/s and Q2 11.4 m³/s, about 160 times normal.
- **The discharge across the channel**: from the clicked cell, along the line across the flow (normal to its velocity), out to 10 cells each side (chosen) while the cells are wet. It sums depth × the speed across that line × the cell width. The mean speed is that of the deepest cell.

### 3. New colourings, and the network on the map

- **Time to the edge:** every cell's travel time to the map's edge, from the same speeds as the walk. It is computed on the CPU in one pass in reverse topological order of the D8 network: each cell's time is its receiver's plus its own step. Live speeds are used where wet. About 0.3-0.6 s at 2048 in JavaScript (an estimate; part 2 measures it), so it is computed when the overlay is chosen and again a few seconds after the ground or the water changes. It is shown on a log colour scale with hour and day marks.
- **Stream order:** cells above the channel threshold coloured by Strahler order, the rest left as ground.
- **Streams on the map view:** cells drawn with width and brightness by discharge (log scale). Width by dilating the stream mask in the shader by a few pixels for the largest flows, as the "beaver sites" overlay does on the map (decision 92). This is a map-view setting, not a separate overlay, so it combines with contours for a print look.

### 4. A date-and-season clock and plain speed steps

- **The date.** The water clock becomes a date and an hour from a start date. The start is the season setting's day at 06:00 (**chosen**), so the opening reads "15 July, 06:00". The readout shows the date, and the elapsed time stays beside it ("15 July, 08:40 · 2 h 40 min").
- **Speed steps:** real time, 1 min/s, 10 min/s, 1 h/s, 6 h/s, 1 day/s, 1 week/s. Each maps to water seconds per second of screen; at the frame rate reached that gives the water steps per frame (0.25 s of water a step, `WATER_DT_S`). The governor (decisions 63, 95) still cuts the steps when frames run slow. The readout then says the speed reached ("asked 1 day/s, running 3 h/s"), so the steps stay honest.
  - **What each costs:** at 30 frames/s, 1 h/s is 480 steps a frame, against 16 today. 1 day/s and 1 week/s are far beyond any GPU at 1024 in the storm mode. Above what the GPU reaches the clock says so plainly.
  - Proposed: the steps replace the "water speed" slider, with the slider kept under "more" for fine control (decision 5).
- **The season follows the clock** at 1 day/s and faster, so a week a second runs a year in under a minute and the trees turn. Slower than that the season stays where it is set, since a few hours do not change it.
- **The ground clock** (`erosion.yearsFor`) is not changed. It still runs years of rain per water second through the morphological factor, and the readout keeps saying so.

### 5. The long profile

From a clicked point, the leaf walk's path down to the edge, sampled every cell along its length:
- the ground, the water surface, and the bed change;
- the discharge, and the travel time from the start, along the length.

It is drawn in the section panel's style and place, with distance on x, a second axis for flow, and travel time marks along the top. It replaces the straight section while shown, and the section tool's line stays the way to draw a straight one.

## Parts

1. **The leaf.** The walk, travel times (TR-55 read and transcribed), ponds by V / Q, the marker and its ghost. Checks:
   - on a tilted plane, the dry walk's time matches TR-55's formulas by hand;
   - on a uniform wet channel, time = length / speed to 1 %;
   - a pond of known volume and outflow adds V / Q to 5 %;
   - a wall across a valley lengthens the trip, and removing it gives the old time back;
   - the walk ends at an edge on every shipped scene from 100 random seeds.
2. **The colourings and the map network.** Time to the edge, stream order, and streams by discharge on the map. Checks:
   - time to the edge at a cell equals the leaf walk's from it (dry, to 1 %);
   - Strahler order on a synthetic binary tree;
   - orders on Doyles River against NHDPlus HR at a few named reaches (reported).
   - Performance: the overlay's CPU pass at 2048 under 1 s, and no readback per frame.
3. **The stream card and names.** A Python tool for NHDPlus HR names (fetch, rasterise, snap, compact), and the card. Checks:
   - the card's discharge equals the flux across the section;
   - the steady start's card reads "about normal";
   - every named Rivanna reach in NHD gets its name on at least one snapped cell;
   - phones: a long press over a stream shows the card.
4. **The clock and speed steps.** Checks:
   - each step's water seconds per second at a fixed frame rate;
   - the governor's cut is reported;
   - the season follows at 1 day/s;
   - the date readout across midnight and the year's end.
5. **The long profile.** Check: the profile's ground equals the heights along the walk, and its travel time equals the leaf's.
6. **The guide and the readout text.** All of it goes to Claude (hub) for the prose check before it is committed.

## Phones

- **The leaf:** a "leaf" tool on the tool row, used with a tap.
- **The card:** a long press over a stream.
- **The long profile:** from the card's "follow downstream" button.
- **The speed steps:** a row of buttons in the drawer.
- **Readbacks:** at 512 they are small (1 + 4 MB).

## Performance

- Nothing new runs per frame except drawing the leaf and its line.
- Readbacks only on a drop, a card, a profile, or an overlay refresh, each through `guarded()`.
- The overlays' CPU passes run off the frame (after a readback), and their results are uploaded once.

## Decisions for Brad

1. A CPU walk on one readback, not a GPU tracer (as proposed).
2. Dry-ground speeds from TR-55 (sheet flow, then shallow concentrated flow, then Manning in channels), not a single speed for all dry ground.
3. The stream threshold: 0.1 km² (chosen), or set to match NHD's network density after part 2's comparison.
4. Names from NHDPlus HR (the 1:24,000-scale network), not NHD Medium Resolution (1:100,000, fewer small streams).
5. The speed steps replace the slider, with the slider kept under "more".
6. The season follows the clock at 1 day/s and faster.
7. The calendar starts at the season setting's day, 06:00.

## Later (not in this stage)

- Place names and USGS gauge markers with their live flow for the Rivanna scenes (the USGS water data API).
- "Typical month" conditions from NOAA's 1991-2020 climate normals: rain, temperature and evaporation by month.
