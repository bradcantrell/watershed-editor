# Plan: water moving under the ground (open item 13)

Approved by Brad (2026-11-30): built now, in the four parts below, with the plants' wetness from it (part 3) and a USGS gauge for the recession. Part 1 is done (decision 78). The layer is TOPMODEL's storage deficit, with T = T0 exp(-d / m), in place of the soil-bounded thickness below (decision 80): the soil alone cannot carry the basins' recharge. T0 comes from WSP 2457 and m from White Oak Run's recessions. Part 2 is done (decision 81): it adds TOPMODEL's unsaturated-zone drainage and canopy-scaled surface evaporation, and the outlet's base flow on Doyles is low and carried into part 3. Parts 3 and 4 are done (decision 82): against White Oak Run, with NF Moormans held out, the power law T = T0 (1 - d / mp)^n is the default; the plants' wetness comes from the deficit; and there is a "water below" overlay and a guide sentence. Findings carried in open items 13, 31 and 32. It would be a stage of its own (open
item 13 is sized L).

## What is missing today

Rain that soaks in goes into each cell's soil bucket (decision 44) and stays in that cell. It is
used by plants, or drains away out of the model. It never moves sideways under the ground.
TOPMODEL's wetness index stands in for that movement: hollows and valley floors are given less
room in their buckets, so they saturate first (decision 44, check 41). That gets the pattern
right, but three things a student or designer would expect are absent:

- **Return flow.** Water that soaked in upslope comes back out at the foot of the slope, in
  seeps and wet meadows, and keeps them wet between storms.
- **Baseflow.** Streams keep running for days and weeks after rain, fed from the ground. Today a
  stream stops soon after the rain does: the readout's outflow falls to nothing.
- **Cause and effect under the surface.** A drain, a cut slope or a dam changes where the ground
  stays wet downslope. Today it changes only the surface water.

## The model proposed

Shallow subsurface stormflow as a kinematic wave in the soil, one layer per cell, on the GPU
like the rest. This is the form used by TOPMODEL's own derivation (Beven and Kirkby 1979), by
DHSVM (Wigmosta, Vail and Lettenmaier 1994), and in hillslope hydrology texts (Beven 2012).

- **State:** the depth of saturated soil above bedrock in each cell, h (m), at most the soil
  depth the terrain already carries.
- **Lateral flow:** each cell sends water to its lower neighbours at
  q = T(h) tan(beta) per metre of contour.
  - T(h) is the transmissivity. It is Ksat times h, with Ksat falling with depth as
    Ksat_0 exp(-z / m), TOPMODEL's form.
  - tan(beta) is the slope of the ground. It is routed with the same eight-direction weights as
    the long-term mode's flow.
- **Sources and sinks:**
  - recharge from the soil bucket when it is above field capacity, in place of today's
    "drained";
  - exfiltration where h reaches the soil depth, which becomes surface water: the return flow;
  - leakage to bedrock (small, chosen), which closes the balance.
- **Channels:** where the surface water model has a stream, the saturated soil drains into it
  (baseflow), limited by the same lateral flow.
- **Time step:** lateral flow under the ground moves metres a day, not metres a second. So it
  needs a step only every few hundred water steps, which keeps it cheap: one or two small
  kernels per frame at most.
- **Sources for the constants:**
  - Ksat_0 from the values already used (Price, Jackson and Parker 2010, by cover);
  - m, the decay depth, from TOPMODEL applications in the southern Appalachians (Coweeta);
  - the soil depth from the terrain's soil.

## What it would change elsewhere

- The soil bucket (decision 44) gets its recharge and drainage from this model, and TOPMODEL's
  deficit is no longer needed, because the wetness pattern comes from the flow itself. Checks 36
  and 41 change with it.
- The water readout gains "under the ground" in its balance, and the ledgers one more term.
- The long-term mode's discharge (SPACE) is unchanged: it uses average climate, which already
  counts all the water.

## Checks it would need

- **Balance:** recharge equals storage change plus lateral outflow, exfiltration, baseflow and
  leakage, to float rounding (as checks 11 and 63).
- **A hillslope with an analytic answer:** steady recharge on a planar slope gives a known
  saturated profile and outflow under the kinematic wave.
- **A recession after rain on Doyles River:** the outflow decays over days, not minutes. Its
  recession constant can be compared with a USGS stream gauge in the Rivanna basin, if one with a
  comparable drainage area exists. If none does, with published recession constants for Blue
  Ridge streams.
- **Return flow:** after a storm, the foot of a slope stays saturated longer than its middle,
  as check 41 tests for the surface today.
- **Cost:** under 1 ms a frame at 1024 on the workstation.

## Parts

1. The saturated layer, lateral flow and its balance on test slopes (checks: balance, analytic
   slope).
2. Coupling: recharge from the bucket, exfiltration to the surface, baseflow to streams; the
   readout and ledgers.
3. Doyles River: the recession and the return-flow checks; the plants' wetness from the new
   model, retiring TOPMODEL's deficit.
4. The interface: an "under the ground" overlay (saturated depth), and a sentence in the guide.

## Questions for Brad

- **Scope:** is baseflow worth a stage now, or later? It matters most for anyone designing
  wetlands, seeps, drainage or streams that should keep running.
- **Plants:** should the plants' wetness then come only from this model, replacing TOPMODEL's
  pattern? That is cleaner, but it moves the calibration against NLCD (decision 59), which would
  be redone.
- **Validation:** a USGS gauge comparison, or published recession constants only?
