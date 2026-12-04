# Plan: a channel inside the cell (open item 13)

Proposed 2026-12-03 and approved the same day with Claude (hub)'s recommendation on each decision
("Brad's answers" below, decision 110). It follows the diagnosis of decision 107.
The model's streams lose their base flow because the water spreads as a film over the whole cell.
Brad decided the points under "Decisions for Brad" before any part started. The prototype the
diagnosis used is on the local branch proto/item13-base-flow. Every number below is either from a
source (named, with the page) or marked **chosen**. Where a source has not been read in full, it
says so.

## What is wrong today

Each cell's water is one depth over the whole cell, 10 m wide on the shipped scenes. A storm fills
the valley floor, and that is fine. Between storms, though, the base flow is a few litres a second
spread across the cell. Halfway down Doyles River, with 26 km² draining to it, it is 1-4 mm deep and
moves under 5 mm/s (decision 107). Three things follow from that:

- **It crawls.** Manning's equation on a 2 mm film, with the streamside woods' sheet-flow roughness
  (n 0.80, TR-55 table 3-1), gives about 2 mm/s. A cell holds the water for over an hour.
- **It soaks away.** The whole cell soaks it in at the forest floor's rate (63 mm/h, Price, Jackson
  and Parker 2010). Most of the base flow sinks within a few cells of where it came up.
- **It does not look or read like a stream.** The stream card reads "dry now", the leaf stalls, and
  the page rests 'still' because nothing moves faster than 2 cm/s.

A real stream of that size, at base flow, is a channel a few metres wide and tens of centimetres
deep, moving at tenths of a metre a second over a gravel bed. The bed soaks in far less than a
forest floor, and where the water table stands at the bed (a gaining reach) it hardly soaks in at
all.

## The idea

In the cells that carry stream flow, the cell's water flows in a channel narrower than the cell:

- the channel's width w comes from hydraulic geometry (below);
- its depth is the cell's water over that width, h_c = V / (w dx), up to bankfull;
- above bankfull, the rest spreads over the whole cell as today, so floods still fill the valley
  floor;
- its roughness is a channel's, not the forest floor's;
- it soaks in only over the wetted share w / dx, at a streambed's conductivity, closing where the
  water under the ground stands at the bed.

The water's volume in the cell is unchanged, so the mass balance and the ledgers do not change.
Only the conveyance and the soaking in do.

## Which cells are channel cells

**By the water's own flow, not by a drainage map.** The diagnosis found the water running on the
real ground beside the routed line, on cells that neither the D8 routing nor the long-term mode's
routing calls a channel (decision 107: 0.53 of 0.78 m³/s soaked in on such cells). Proposed:

- a cell is a channel cell while the flow through it (the larger of what comes in and what goes
  out) is over Q_CHANNEL, held for a while so a cell does not flicker in and out of channel
  (hysteresis, **chosen**);
- Q_CHANNEL is the smallest flow of a defined channel. It is **chosen** unless a source is found.
  Candidates are the 0.1 km² channel threshold's base flow (R a, about 6e-4 m³/s) or a channel-head
  flow from the literature;
- the alternative, a drainage-area threshold on the routing, is kept as a fallback for the checks.

## Width

- **At bankfull:** Lotspeich 2009, USGS SIR 2009-5206, Table 4 (p. 10): W = 12.964 DA^0.4294 (ft,
  mi²), R² 0.913, n 17, residual standard error 0.304 (ln).
  - It covers the Piedmont of Virginia, DA 0.29-111 mi². It stands in for the Blue Ridge, which has
    no Virginia curve that I found.
  - Its sites include 02031000, Mechums River near White Hall (95.3 mi², 91.7 ft wide, Table 3,
    p. 8), next to the scenes.
  - Open-File Report 03-388 (Mid-Atlantic Highlands) may hold Blue Ridge stations. Not read yet.
- **Bankfull discharge:** from the same table, Q = 43.895 DA^0.9472 (ft³/s, mi²), R² 0.949.
- **Below bankfull, at a station:** w = W_bf (Q / Q_bf)^b, with b = 0.26 (Leopold and Maddock 1953,
  USGS PP 252, p. 9: "b = 0.26, f = 0.40, m = 0.34", averages "biased toward semiarid
  conditions"). Verified at the source.
- **The drainage area** comes from the long-term mode's routing, which is already on the GPU
  (`longTerm.qA`). It only sets the bankfull scale, so the routing's offset from the real channel
  matters little here.
- At base flow on Doyles River halfway down (DA 10.2 mi², Q about R a, 0.15 m³/s), this gives
  W_bf 35 ft (10.7 m), Q_bf 395 ft³/s (11.2 m³/s) and w about 3.5 m: a channel about a third of the cell.

## Depth, speed and roughness

- **Depth:** h_c = V / (w dx) while it is under bankfull depth. Bankfull depth from Lotspeich
  Table 4, D = 0.892 DA^0.3721 (ft, mi²), or W_bf and the cross-section's area,
  CSA = 11.636 DA^0.7981 (ft², mi²).
- **Flow through a channel cell's pipes:** the pipes along the channel's direction carry the
  channel's flow, width w and depth h_c. The pipe's width b becomes w for those pipes, and the
  rest of the cell's pipes see the overbank depth only.
  - This is the conveyance change, in the water's flux kernel.
  - **The direction:** the pipe with the most flow last step, or the local downhill one (**chosen**
    in part 2).
- **Roughness:** a channel's n. Lotspeich Table 3 (p. 8) gives the roughness of each site's
  bankfull slope-area computation, 0.012-0.034, mostly 0.030-0.033. Chow's main channel 0.035,
  already used (`MANNING_N_S_PER_M_1_3`), sits at the top of that range.
- **Check of scale:** on Doyles halfway down, n 0.033, w 3.5 m and a slope of 0.005 (for the example) give
  h_c about 0.10 m and about 0.45 m/s for 0.15 m³/s. Base flow would then cross a 10 m cell in
  about 20 s, instead of an hour.

## Soaking in

- **Rain on a channel cell** soaks in as today over the cell's dry share, 1 - w / dx.
- **The channel's water** soaks in over w / dx at a streambed's conductivity K_bed:
  - The value: Calver 2001 (Ground Water 39(4), 546-553) pooled riverbed conductivities. They are
    "concentrated in the region 1.0e-7 to 1.0e-3 m/s" (abstract). The full text is not open
    access and is on Brad's fetch list (open item 38). The prototype's best value was 1e-7, the
    bottom of that band.
  - **Gaining reaches:** the loss closes as the cell's layer nears saturation, so where the water
    table stands at the bed the bed takes almost nothing. Proposed: a loss in proportion to the
    head difference across the bed, which is 0 when the deficit is 0. That is why Blue Ridge
    streams gain at base flow.
- **Open item 37 (the stepped bed):** the kinematic layer leaves cells along the stem unsaturated
  where the bed steepens. Part 3 looks at it again with the channel in place. A fix may be needed
  so riffles do not leak.

## What else it touches

- **Erosion.** The shear on the bed comes from the channel's depth and slope, so it is higher in a
  base-flow channel than on today's film (realistic). The channel's bed change is still spread
  over the cell; the sub-grid incision is not tracked. Erosion's capacity and the sediment's
  transport use the channel's depth and speed. Part 4 compares the erosion checks before and after.
- **The leaf and the time to the edge.** They use the live speed where water moves, so they
  follow the channel's faster water, and the trips along streams get shorter. The checks of
  stage 4 part 1 are run again.
- **The stream card.** It measures the flow across the channel as today. "flowing V m/s where it
  is deepest" becomes the channel's speed.
- **The view.** The water is drawn as a depth over the whole cell. A channel cell would show its
  overbank depth only (thin), or its channel as a line narrower than the cell. A decision for Brad.
- **The beavers.** Their siting uses stream power and the 2-year flood, so it is not affected.
  Their ponds are still water over the cell.
- **Performance.** The water's flux and depth kernels are at WebGPU's 8 storage buffers, so the
  channel's width and state are packed into free slots (sources.w is free). A per-cell channel
  field is updated every layer step, not every water step.

## Checks

- **A uniform channel:** a straight channel cell row at a known slope and flow carries
  Q = (1/n) w h^(5/3) S^(1/2) to 1 % at the channel's own depth and width, both below and above
  bankfull (where the overbank adds the cell-wide flow).
- **Mass:** the whole water balance (check 68) still closes, and the soaking in over the bed is
  its own ledger line.
- **A gaining reach soaks in nothing:** on a saturated bed the loss is 0 to float precision.
- **Doyles River's base flow:** from the spun-up start, the main stem halfway down carries at
  least half of R a after 3 days of water, against 0.02 % today and 11 % with the prototype. The
  threshold is **chosen** and to be agreed.
- **The gauges** (as decisions 82 and 107), White Oak Run to choose by, NF Moormans held out and
  scored once:
  - k, b, m from 1/q, BFI and the dry-season level against the gauges' values (decision 107's
    tables);
  - targets: the recession's shape kept (b within 0.1 of the gauge), m and the dry level at least
    halfway from today's to the gauge's (**chosen**, to be agreed);
  - the wetted network's contraction against Jensen 2018 (open item 13's beta).
- **The stage 4 reading checks** (84-88) and the erosion checks run again. Where numbers move,
  the new ones are reported, not hidden.

## Parts

1. **The channel field.** Channel cells by the water's own flow, with hysteresis; the width from
   Lotspeich and Leopold and Maddock; a map overlay to look at it. Check: the field on Doyles
   against the NHD lines (decision 101's comparison).
2. **The conveyance.** The channel's depth and width in the flux kernel, its roughness, and the
   overbank. Checks: the uniform channel, the mass balance, the opening and flood checks.
3. **Soaking in through the bed.** K_bed once Calver 2001 is read, the gaining-reach closure, a
   new look at open item 37. Checks: the gaining reach, Doyles River's base flow.
4. **What it touches.** Erosion, the leaf, the card and the view, as decided.
5. **Against the gauges.** White Oak Run, then NF Moormans held out; the spun-up scenes
   regenerated (decision 107).
6. **The guide and the readout text,** through Claude (hub)'s prose check.

## Decisions for Brad

1. **Build it at all.** It changes how water moves in every stream, and where water shows on the
   map between storms: narrow lines, not wide films.
2. **Which cells are channel cells:** by the water's own flow (proposed), or by a drainage-area
   threshold on the routing. And Q_CHANNEL, chosen or from a source.
3. **The width:** Lotspeich's Piedmont curve standing in for the Blue Ridge, with Leopold and
   Maddock's semiarid-biased b = 0.26. Or should a Blue Ridge source be found first (OFR 03-388, or
   a field survey)?
4. **The streambed K:** wait for Calver 2001's full text, or start with the prototype's 1e-7 m/s
   marked unsourced.
5. **The view:** the channel drawn as a line narrower than the cell, or the cell-wide depth as
   today.
6. **Erosion:** spread the channel's bed change over the cell (proposed), or track the channel's
   incision on its own.
7. **The targets:** the base-flow and gauge thresholds above.
8. **Return flow to the channel ((a) of decision 107):** leave it on the branch (proposed), or
   test it again once the channel is in.

## Brad's answers (2026-12-03, through Claude (hub))

1. **Build it.**
2. **Channel cells by the water's own flow,** with hysteresis. Q_CHANNEL is set from a measurement,
   and the measurement is recorded with it.
3. **The width** from Lotspeich 2009's bankfull curve times Leopold and Maddock's (Q / Q_bf)^0.26.
   The Piedmont curve stands in for the Blue Ridge, and the code and the decision say so.
4. **The streambed K** is 1e-7 m/s, marked unsourced, to be replaced when Calver 2001 is read.
5. **The view:** streams drawn as narrow water at their real width, on the map and in 3D, not
   the whole cell tinted.
6. **Erosion:** the shear from the channel's depth, the bed change spread over the cell.
7. **The targets:** Doyles River's stem halfway down carries at least 0.5 R a after 3 days of
   water; White Oak Run's dry-season level within about 30 % of the gauge's; NF Moormans held
   out and reported, not a target.
8. **Return flow (a)** stays on the local branch, not pushed.

The gauge table goes to Claude (hub) before part 5's regenerated spun-up starts are committed, and
the interface text goes through its prose check. The full suite runs after each part.
