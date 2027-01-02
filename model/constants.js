// Named constants for the terrain model. Every value has a unit and says
// where it comes from. "Chosen" means picked for this sandbox, not taken
// from the literature.

// Grid
export const GRID_SIZES = [1024, 2048];      // cells per side; from the stage 1 plan
export const DEFAULT_GRID_SIZE = 1024;       // cells per side; plan default
export const TEST_GRID_SIZES = [256, 512];   // cells per side; smaller grids for checks only; chosen
export const CELL_SIZE_M = 10;               // m per cell; plan (matches the USGS 3DEP 10 m DEM)

// Starting terrain
export const FLAT_SLAB_HEIGHT_M = 100;       // m; chosen, a slab to sculpt from (leaves room to dig)
export const GEN_BASE_HEIGHT_M = 60;         // m; chosen, height of the outlet edge
export const GEN_REGIONAL_RISE_M = 320;      // m; chosen, rise from the outlet (south) edge to the north edge
export const GEN_VALLEY_WALL_M = 260;        // m; chosen, how much the east and west sides stand above the central valley
export const GEN_RELIEF_M = 380;             // m; chosen, amplitude of the ridged noise (ridges and side valleys)
export const GEN_NOISE_WAVELENGTH_M = 2600;  // m; chosen, size of the largest ridges
export const GEN_OCTAVES = 6;                // count; chosen, finest detail ~2600/2^5 = 80 m
export const GEN_PERSISTENCE = 0.36;         // amplitude ratio between octaves; chosen (0.5 read as crumpled paper at 10 m cells)
export const GEN_FILL_DEPRESSIONS = true;    // make every cell drain to an open edge after generating: breach, then fill (Lindsay 2016; Barnes et al. 2014)
// Breaching limits (Lindsay 2016, constrained least-cost breaching). Chosen from check 09's
// measurements on seeds 1, 7, 23: at 10 m / 100 cells about 80 % of pits are cut through and
// 24-28 basins over 1 ha stay as lakes (fill alone left 93-108); length hardly matters (50-200).
export const BREACH_MAX_DEPTH_M = 10;        // m; deepest cut allowed along a breach path; chosen
export const BREACH_MAX_LENGTH_CELLS = 100;  // cells (1 km at 10 m); longest breach path; chosen
export const DEFAULT_SEED = 1;               // chosen; the noise generator's seed when a page opens with ?start=noise (the checks)
export const START_GROWN_SEED = 2;           // the seed the sidebar offers when the app opens, so the hills button gives the first grown single watershed (decisions 60, 61); chosen

// Height range the picker searches (m). Chosen generously; terrain outside
// this range cannot be picked with the mouse.
export const PICK_MIN_HEIGHT_M = -2000;
export const PICK_MAX_HEIGHT_M = 6000;
export const PICK_SAMPLES = 32768;           // count; chosen, samples along the pointer ray
export const PICK_STEP_CELLS = 0.5;          // cells between ray samples; chosen (5 m at 10 m cells)
export const PICK_REFINE_STEPS = 12;         // bisection steps after the first crossing; chosen (5 m / 2^12 ~ 1 mm)

// Brushes
export const BRUSH_MAX_RAISE_RATE_M_PER_S = 40;  // m/s at the brush centre at 100 % strength; chosen
export const BRUSH_MAX_SMOOTH_RATE_PER_S = 30;   // 1/s relaxation rate at 100 %; chosen
export const BRUSH_SMOOTH_PASSES = 8;            // 3x3 averaging passes per brush step; chosen
export const BRUSH_MAX_FLATTEN_RATE_PER_S = 8;   // 1/s relaxation rate toward the target height at 100 %; chosen
export const BRUSH_MAX_STEP_S = 1 / 30;          // s; chosen, longest brush step so a slow frame does not jump
export const BRUSH_MIN_RADIUS_M = 30;            // m; chosen (3 cells)
export const BRUSH_MAX_RADIUS_M = 2000;          // m; chosen
export const BRUSH_DEFAULT_RADIUS_M = 300;       // m; chosen
export const BRUSH_DEFAULT_STRENGTH = 0.4;       // fraction of the maximum rate; chosen

// Water (virtual pipes; Mei, Decaudin and Hu 2007; Stava et al. 2008).
// The pipe cross-section is the flow depth times the cell width, and pipes
// feel Manning friction, as in the inertial shallow-water scheme of Bates,
// Horritt and Fewtrell 2010 (J. Hydrology 387). With a fixed cross-section
// (Mei's choice) waves would travel at sqrt(g dx) whatever the depth; with the
// flow depth they travel at sqrt(g h), as real shallow water does.
export const GRAVITY_M_PER_S2 = 9.81;              // m/s^2; standard gravity
export const WATER_DT_S = 0.25;                    // s; chosen. Bates et al. 2010 stability, dt < 0.7 dx / sqrt(g h), holds for h up to ~80 m at 10 m cells
export const WATER_STEPS_PER_FRAME = 16;           // count; chosen default (4 s of water per frame, 240x real time at 60 frames/s)
export const WATER_MAX_STEPS_PER_FRAME = 64;       // count; chosen
export const MANNING_N_S_PER_M_1_3 = 0.035;        // s/m^(1/3); Chow 1959, Open-Channel Hydraulics, table 5-6 (as reproduced in the HEC-RAS 5.0 Hydraulic Reference Manual, Table 3-1, p. 3-14): natural main channel "clean, straight, full, no rifts or deep pools ... but more stones and weeds" (A.1.b), normal 0.035; inside the range of mountain streams with "gravels, cobbles, and few boulders" (A.3.a, 0.030 / 0.040 / 0.050). Kept at 0.035 because the erosion rates were calibrated with it (part 4 B3); 0.040, A.3.a's normal, is the mountain-stream option
export const SURFACE_SHEET_DEPTH_M = 0.03;         // m; below about this depth flow is sheet flow among litter and stems, with the sheet-flow Manning's n (TR-55 limits sheet flow to shallow depths, about 3 cm); deeper, n fades to the deeper-flow value; chosen
// Weight of a pipe's own old flow against the same pipe in its two neighbours along the flow
// (de Almeida, Bates, Freer and Souvignet 2012, Water Resources Research 48, W05528; they used
// 0.7-1). 1 is plain Bates 2010, which pulsed in surges in steep narrow channels (check 16).
// Applied here to each one-way pipe outflow rather than to a net face flow (the pipes are
// one-way, Mei et al. 2007). Chosen 0.6, from measurements (flicker = sd/mean of depth):
//   striped reach of the generated terrain: theta 1 -> 1.15, 0.9 -> 0.006, 0.7 -> 0.009
//   steep diagonal test valley (check 16):  theta 1 -> 0.99, 0.8 -> 1.4, 0.7 -> 0.032, 0.6 -> 0.000
// A smaller time step alone did not help (theta 1, dt 0.05 s -> 0.90). Steady uniform flow is
// unchanged by theta (sheet flow on a 15 % plane still matches Manning).
export const WATER_THETA = 0.6;
// Froude limit on pipe flows; 0 = off. Off: it also stopped the surges, but it made steady sheet
// flow on 10-20 % planes 35-67 % too deep, because real flow there runs at Froude 1.9-2.6.
export const WATER_FROUDE_MAX = 0;
export const WATER_MIN_FLOW_DEPTH_M = 1e-4;        // m; chosen, no flow through a pipe shallower than this
export const WATER_VELOCITY_MIN_DEPTH_M = 1e-3;    // m; chosen, speed is reported as 0 in shallower water
export const RAIN_DEFAULT_MM_PER_H = 30;           // mm/h; chosen, a heavy storm
export const RAIN_MAX_MM_PER_H = 200;              // mm/h; chosen
export const INFILTRATION_DEFAULT_MM_PER_H = 6.8;  // mm/h; saturated hydraulic conductivity of silt loam (Rawls, Brakensiek and Saxton 1982)
export const EVAPORATION_DEFAULT_MM_PER_DAY = 5;   // mm/day; chosen, warm-season open-water evaporation in the eastern US is about 3-6 mm/day
export const SPRING_DEFAULT_M3_PER_S = 2;          // m^3/s; chosen, a strong spring or a small stream entering
export const GAUGE_PARTS = 64;                     // threads per edge summing the outflow; chosen
export const LEDGER_FLUSH_STEPS = 16;               // water steps between flushes of the per-cell ledger into its compensated total (decision 75); chosen (a frame's steps)
export const SUM_PARTS = 1024;                     // threads summing a whole-grid field for the readout; chosen

// Soil, erosion and deposition (stage 1 part 3). A capacity model as in Mei, Decaudin and Hu
// 2007 and Stava et al. 2008: flowing water can carry sediment up to a capacity that grows with
// its speed and the slope; below capacity it picks up soil (rock far more slowly), above it
// drops sediment. The rate constants are chosen for a sandbox, not calibrated; a comparison with
// Landlab's landscape evolution models comes in a later stage.
export const SOIL_DEFAULT_THICKNESS_M = 2;        // m; chosen, loose soil over bedrock on gentle ground of a new landscape
// Soil thins with slope and is absent at the angle of repose: thickness = SOIL_DEFAULT x (1 - slope / tan(repose)),
// at least 0. The idea that upland soil thins on steeper slopes follows Heimsath et al. 1997 (Nature 388, soil production
// falls with soil depth, so steep, fast-eroding slopes keep thin soil) and Pelletier and Rasmussen 2009 (Water Resources
// Research 45, W09417, soil thickness mapped from slope and curvature); the linear form is chosen.
export const SOIL_THINS_WITH_SLOPE = true;
// Soil from a production steady state (decision 66, for the hills grown by erosion): soil is made
// from rock at P = P0 exp(-h / h*) (Heimsath et al. 1997, Nature 388, Tennessee Valley) and, on a
// landscape in steady state, lowers at the rate the ground erodes, E, so h = h* ln(P0 / E) the same
// everywhere. Soil-mantled slopes stand up to the critical gradient of nonlinear creep (Roering et
// al. 1999, Water Resources Research 35); soil thins to none over the last fifth below it.
export const SOIL_PRODUCTION_MAX_M_PER_YR = 77e-6;   // m/yr, P0 = 77 m/Myr on bare rock (Heimsath et al. 1997)
export const SOIL_PRODUCTION_DEPTH_M = 0.5;          // m, h*: production falls by e every 0.5 m of soil (Heimsath et al. 1997, 0.020 per cm)
export const SOIL_STEADY_EROSION_M_PER_YR = 10e-6;   // m/yr; the Virginia Blue Ridge, 3.0-16 m/Myr by 10Be (Duxbury et al. 2015), 10.06 m/Myr in our SPACE fit (LT_K_BR); the grown hills stand for hills like these, so their stylised uplift (time compressed) is not used
export const SOIL_STEADY_THICKNESS_M = SOIL_PRODUCTION_DEPTH_M * Math.log(SOIL_PRODUCTION_MAX_M_PER_YR / SOIL_STEADY_EROSION_M_PER_YR);   // m; about 1.02
export const SOIL_MANTLED_MAX_GRADIENT = 1.25;       // tan, Sc (about 51 degrees); Roering et al. 1999, Oregon Coast Range
export const SOIL_MANTLED_TAPER = 0.2;               // share of Sc below it over which soil thins to none; chosen
export const CAPACITY_COEFF_S_PER_M = 0.5;        // s/m; chosen: capacity concentration = coeff x speed x sin(slope), 1 % at 1 m/s on a 2 % slope
export const CAPACITY_MAX_CONCENTRATION = 0.2;    // volume fraction; chosen, about where water turns into a hyperconcentrated flow (Pierson 2005)
export const CAPACITY_MIN_SIN_SLOPE = 0.001;      // chosen; flat water still carries a little (Stava et al. 2008 use a minimum tilt)
export const EROSION_MIN_DEPTH_M = 0.001;         // m; chosen, thinner water neither erodes nor carries
export const CAPACITY_DEPTH_LIMIT_M = 1;          // m; chosen, water deeper than this carries no more (Stava et al. 2008 also limit capacity by depth)
// Capacity by excess shear stress (law 1, the default since part 4 B3). Thin sheet flow on forested
// hillslopes stays mostly below the critical shear stress; deeper channel flow exceeds it.
// The classic law above (law 0, Mei/Stava) was replaced because, calibrated to the measured basin
// rate (coefficient 1.5e-4 s/m), it inverted the pattern: hillslopes lowered everywhere and channels
// filled (rank correlation with Landlab SPACE's lowering against drainage area -0.50). It stays
// selectable as "classic", at its part 3 value 0.5 s/m.
export const CAPACITY_LAW = 1;                    // 0: classic (Mei/Stava); 1: excess shear stress, from the flow's own friction (decision 141); 2: the shear law before that, in dev only
export const WATER_DENSITY_KG_PER_M3 = 1000;      // kg/m^3
export const CRITICAL_SHEAR_PA = 50;              // Pa; Fischenich 2001 (ERDC TN-EMRRP-SR-29): bare bed and bank soils < 12 Pa, vegetated soils 24-190 Pa; 50 chosen in that range
// The bed of a stream resists as its stones do, not as the plants on the ground beside it (decision 142):
// tau_c = theta_c (rho_s - rho) g D50, one value at every cell size, from where streams begin
// (CHANNEL_HEAD_AREA_M2) down. The cell's own value is a mean over its plants and bare ground, and a river's
// 10 m cell is all bare (2.3 Pa) where a 20 m one is half forest.
export const STREAM_BED_D50_M = 0.1;              // m, median size of the bed's stones; chosen from Hack 1957 (USGS PP 294-B, table 8): mountain streams on Devonian sandstone, Virginia, 66-166 mm at 11 places, median 100. Not measured on the scenes' own rivers. The Tye River's, on granodiorite on the east slope of the Blue Ridge, are 230-630 mm
export const STREAM_BED_SHIELDS = 0.0495;         // -, the critical Shields number of Wong and Parker 2006, equation 24; it belongs with BEDLOAD_COEFF, the two were fitted together
export const SEDIMENT_DENSITY_KG_PER_M3 = 2650;   // kg/m^3, quartz
export const STREAM_BED_CRITICAL_SHEAR_PA = STREAM_BED_SHIELDS * (SEDIMENT_DENSITY_KG_PER_M3 - WATER_DENSITY_KG_PER_M3) * GRAVITY_M_PER_S2 * STREAM_BED_D50_M;   // Pa, about 80; Fischenich 2001 (ERDC TN-EMRRP-SR-29, table 1) gives 53 for small cobble and 110 for large
// How fast flowing water loosens ground outside a stream's bed (Erosion.setDetachment, decision 143):
// D_c = K_r (tau - tau_c), kg/m^2/s, WEPP's rill detachment. K_r from Wagenbrenner, Robichaud and Elliot 2010
// (Water Resources Research 46, W10507, section 3 and figure 2): undisturbed forest 1.5e-6, skid trails 1.7e-3 s/m.
// Limits: two forests in the northwestern US, plots at 17-31 Pa, and no critical shear could be fitted for the
// undisturbed plots (the plants' value, ECO_TAUC_PA, is used here). Crops fall between the two by their ground
// cover, at about 5e-6, too low: farmed soils measured 1.2e-3 to 4.5e-2 s/m (Elliot and others 1989).
export const RILL_ERODIBILITY_ROOTED_S_PER_M = 1.5e-6;   // s/m, under full forest
export const RILL_ERODIBILITY_BARE_S_PER_M = 1.7e-3;     // s/m, bare ground
// How much sediment the flow carries over a bed of loose stones: q* = 3.97 (tau* - 0.0495)^1.5, bed load, from
// Wong and Parker 2006 (J. Hydraul. Eng. 132, 1159-1168, equation 24), who corrected Meyer-Peter and Mueller 1948
// and found theirs about twice too high. In this model's terms q_s = K_t (tau - tau_c)^1.5, with
// K_t = 3.97 / (rho^1.5 (s - 1) g) and s the stones' density over water's: the stone's size cancels.
// Published, not fitted here. Their data are one size of stone on plane beds at slopes up to about 0.02; mountain
// streams are steeper. What it gives against measured erosion rates: decision 143.
export const BEDLOAD_COEFF = 3.97;                // -, Wong and Parker 2006, equation 24
export const SHEAR_TRANSPORT_COEFF = BEDLOAD_COEFF / (WATER_DENSITY_KG_PER_M3 ** 1.5 * (SEDIMENT_DENSITY_KG_PER_M3 / WATER_DENSITY_KG_PER_M3 - 1) * GRAVITY_M_PER_S2);   // m^2/s per Pa^1.5, about 7.8e-6
// How much the flow loosens and carries, times this; for the checks (decision 146).
export const NATURE_SPEEDUP_DEFAULT = 1;          // 1 = the published rate
export const NATURE_SPEEDUP_MAX = 1000;           // chosen
export const SHEAR_CAPACITY_MIN_SPEED_M_PER_S = 0.01;   // m/s; chosen, keeps q_s / speed finite in still water
export const EROSION_RATE_PER_S = 0.02;           // 1/s; chosen, how fast water picks up soil toward its capacity
export const DEPOSITION_RATE_PER_S = 0.05;        // 1/s; chosen, about the settling speed of fine sand (~1 cm/s) over a 20 cm deep flow
export const ROCK_ERODIBILITY = 1e-4;             // fraction of the soil rate; chosen, "soil erodes much faster than rock". 0.01 cut 5-8 m into rock in 0.06 years on the test plane; 0.001 cut a 79 m canyon in the 12 h run at M = 1000
export const REPOSE_ANGLE_DEG = 33;               // degrees; chosen, loose soil and sand stand at about 30-35 degrees
export const ROCK_FAILURE_ANGLE_DEG = 60;          // degrees; chosen, bare rock steeper than this over a 10 m cell falls, and lands as loose soil (talus)
export const SLUMP_RATE = 0.25;                   // fraction of the excess moved per water step; chosen
// Morphological factor (Roelvink 2006, Coastal Engineering 53; as in XBeach): each storm changes
// the ground this many times more than it would. The page opens at 1, a storm at its real strength
// (decision 146; 200 before the published erosion rate of decision 143).
export const MORPH_FACTOR_DEFAULT = 1;
export const MORPH_FACTOR_SLIDER_MAX = 20;        // the page's slider goes this far (index.html); chosen.
export const MORPH_FACTOR_BEFORE_143 = 200;       // the default of scenes saved before the published rate, to work out the rain that fell in them
export const MORPH_FACTOR_MAX = 2000;             // the model's limit, for the checks and the films; chosen; above this the bed changes faster than the water can follow (a 10x larger factor gave 45x the lowering, part 4 B3)
// The plants, the soil's creep and the beavers' storm years run on a clock of their own: a storm's rain
// stands for this many times the years it would fill at ANNUAL_RAINFALL, whatever the ground speed. Chosen:
// the default ground speed before decision 146, so they do in a session what they did.
export const LIFE_YEARS_PER_YEAR_OF_RAIN = 200;   // -
// Ground clock. The rain in the sandbox falls as one long storm, so ground time is counted in rain,
// not in hours: years = rain depth delivered x morphological factor / annual rainfall. (Dry spells
// change little, so a year of ground change is about a year's rain.)
export const ANNUAL_RAINFALL_DEFAULT_MM = 1100;   // mm/yr; Charlottesville, Virginia: NOAA 1991-2020 normals give 1,057 mm (airport) to 1,224-1,233 mm (town stations)
export const ANNUAL_RAINFALL_MIN_MM = 100;        // mm/yr; chosen, a dry steppe
export const ANNUAL_RAINFALL_MAX_MM = 4000;       // mm/yr; chosen, a very wet climate

// Hillslope creep: soil moves downhill in proportion to slope, dz/dt = D laplacian(z) (Culling
// 1960; Roering, Kirchner and Dietrich 1999), on loose soil only and no faster than the soil there.
// D for humid temperate hillslopes is about 0.001-0.01 m^2/yr (MIT OCW 12.163, hillslope notes);
// estimates for the Appalachian Plateau are 0.0008-0.0021 m^2/yr (GSA 2022 abstract 379230).
export const CREEP_DIFFUSIVITY_M2_PER_YR = 0.002; // m^2/yr; within those ranges
// The Laplacian uses the isotropic 9-point stencil (Patra and Karttunen 2006, Numerical Methods
// for PDEs 22): (4 x sum of the 4 axis neighbours + sum of the 4 diagonal ones - 20 z) / (6 dx^2).
export const CREEP_MAX_STEP = 0.1;                // largest D dt / dx^2 per creep step (explicit diffusion with this stencil is stable below 0.15); chosen
// Creep moves very little per step (micrometres), less than float32 can add to a ground height, so it
// collects in its own buffer and moves into the ground once it reaches this much.
export const CREEP_FLUSH_M = 1e-4;                // m; chosen
export const SECONDS_PER_YEAR = 31557600;         // s; Julian year

// Compute dispatch
export const WORKGROUP_SIZE = 256;           // threads; chosen so 2048^2 cells fit in 16384 workgroups

// Long-term landscape evolution (model/longterm.js; part 4 B3b). SPACE (Shobe et al. 2017) as in
// Landlab's SpaceLargeScaleEroder, with K fitted so that Landlab SPACE on Doyles River lowers the
// basin 10.06 m/Myr over 20,000 years (tools/space_reference.py), inside the 10Be range of the
// Virginia Blue Ridge, 3.0-16 m/Myr (Duxbury et al. 2015).
export const LT_K_BR = 1.03e-7;                  // (m^3/yr)^-m per yr; fitted (tools/space_reference.py, Landlab SPACE with conserving diffusion: 10.06 m/Myr)
export const LT_K_SED = 1.03e-6;                 // loose soil 10 x bedrock; chosen
export const LT_M = 0.5;                         // discharge exponent; Shobe et al. 2017 (Landlab default)
export const LT_N = 1;                           // slope exponent; Shobe et al. 2017 (Landlab default)
export const LT_H_STAR = 0.5;                    // m; soil depth that shields bedrock; chosen (Landlab default 0.1)
export const LT_PHI = 0.3;                       // sediment porosity; Landlab default
export const LT_V_S = 1;                         // effective settling velocity (m/yr per unit runoff); Landlab default
export const LT_F_F = 0;                         // fraction of eroded bedrock lost as fine wash load; chosen
export const LT_THICKNESS_LIMIT_M = 30;          // m; above this the soil update is linear (Landlab's thickness_lim, 100 m; lower here so exp(H/H*) stays within float32)
export const LT_MFD_EXPONENT = 1.1;              // slope exponent of the flow partition; Freeman 1991 (Computers & Geosciences 17)
export const LT_DT_YEARS = 200;                  // yr per step; chosen. Stable while dt x K_br Q^m / dx < 1 (the knickpoint Courant number; under 0.01 here) and D dt / dx^2 < 0.1 for creep (dt < 5,000 yr)
export const LT_DT_MAX_YEARS = 2000;             // yr; chosen
export const LT_UPLIFT_M_PER_YR = 0;             // m/yr; chosen (today's landscape is worn down)
export const LT_WARM_SWEEPS_PER_CELL = 1;        // Jacobi sweeps per step once warm, per grid cell along a side; chosen: 16, 64 and 256 sweeps left the filled surface stale along long valley floors (conditioned flats drain by one float step per cell), so some river cells became pits and kept a whole river's sediment (hundreds of metres in a step); 1024 on the 1024 grid did not
export const LT_COLD_SWEEPS_PER_CELL = 3;        // sweeps per grid cell along a side on a cold start; chosen (flow paths are under 3 x the side)
export const LT_FILL_EPS_M = 2e-4;               // m per cell step; rise of the filled routing surface across a lake; chosen, above float32 spacing at 1,000 m (6e-5 m)
export const LT_FLOODED_M = 1e-3;                // m; a cell this far below the filled surface is under a lake; chosen
export const LT_FILL_SWEEPS_PER_CELL = 2;        // sweeps of the routing fill per step, per grid cell along a side, from above; chosen (flow paths to an edge pass through spill points, up to about 2 x the side)
// "Age the generated terrain": noise hills, then this many years of long-term mode with erosion sped
// up, baked in and conditioned again. Off by default: 20,000 years at 10x carves gullies but leaves
// the noise's enclosed basins (up to ~100 m deep), which need millions of years to fill; at about
// 90 ms per step that is minutes of GPU time on every new landscape (part 4 B3b; DECISIONS.md 19).
export const GEN_AGE_YEARS = 0;                  // yr; chosen
export const GEN_AGE_SPEEDUP = 10;               // x the long-term erodibility; chosen (30x and 100x grew needles where lakes took more sediment than a step can hold)
export const GEN_AGE_STEP_YEARS = 100;           // yr; chosen
export const LT_FILL_RESTART_M = 5;              // m; each step the routing fill restarts this far above the last one; chosen, more than any step deposits at the calibrated rates. Ground changed from outside the model (a brush, undo, the grow script's diffusion) can rise more: then LongTerm.groundChanged() restarts the fill from the top (decision 68)
export const LT_COLD_FILL_SWEEPS_PER_CELL = 3;   // routing-fill sweeps per grid cell along a side when it restarts from the top; chosen (from above it settles about one cell per sweep in from the outlets, and flow paths are under 3 x the side)
export const LT_COURANT = 0.5;                   // largest K Q^m dt / dx per sub-step; chosen (500-year steps reached 1.1 on the 2048 Moormans scene and grew a needle)
// Valley network graded into generated hills before the fill (model/fill.js carveValleys): slope
// S(A) = GEN_VALLEY_KS x A^-GEN_VALLEY_THETA (A in m^2), floors at least GEN_VALLEY_MIN_FRACTION of it.
export const GEN_CARVE_VALLEYS = true;           // chosen (part 4: fewer enclosed basins, DECISIONS.md 21)
export const GEN_VALLEY_KS = 30;                 // m^(2 theta); chosen: S = 0.03 at 1 km^2, 0.003 at 100 km^2
export const GEN_VALLEY_THETA = 0.5;             // concavity; stream power m/n (Whipple and Tucker 1999)
export const GEN_VALLEY_MIN_FRACTION = 0.2;      // chosen: basin floors rise to at least a fifth of the graded slope
export const GEN_VALLEY_MIN_AREA_M2 = 1e5;       // m^2 (0.1 km^2); chosen: graded as channels from here down; hillslopes above keep their noise shape
export const GEN_VALLEY_SIDE_SLOPE = 0.25;       // m/m (about 14 degrees); chosen: cut channels open into V-shaped valleys no steeper than this, then blended (0.35 with uncapped cuts reshaped nearly every hillside; 0.4-0.6 left ledged slots)
export const GEN_VALLEY_MAX_CUT_M = 30;          // m; chosen: no channel cell is cut deeper (uncapped, gorges reached 515 m through the noise ridges); basins still left are filled

// Line tools (wall, channel) and undo (part 4, tools half)
export const LINE_DEFAULT_HEIGHT_M = 10;         // m; wall or dam height above the ground where the stroke starts; chosen
export const LINE_DEFAULT_DEPTH_M = 3;           // m; channel depth; chosen
export const LINE_DEFAULT_WIDTH_M = 30;          // m; flat part of a wall top or channel floor; chosen
export const LINE_SIDE_SLOPE = 1;                // m/m (45 degrees); sides of walls and channels; chosen (an earth embankment stands at about 1:2 to 1:3; steeper here so thin walls stay visible)
export const UNDO_STEPS = 10;                    // ground snapshots kept on the GPU at 1024 (3 x 4 MB each); chosen
export const UNDO_STEPS_LARGE = 4;               // at 2048 (3 x 16 MB each); chosen
export const SECTION_SAMPLES = 512;              // points along a section cut; chosen
export const GEN_VALLEY_BLEND_PASSES = 6;       // passes of 3 x 3 averaging of the valley lowering; chosen (3 left the grid steps of the flow path visible)
export const GEN_NOISE = 'ridged';               // 'billow' (valleys along the noise's zero lines; alone it creased every hilltop), 'ridged' (valleys at its round peaks: round basins, the first choice) or 'mixed' (billow for the largest octaves, ridged for the rest: big round lobes). Ridged kept; landscapes grown by erosion are the real fix (DECISIONS.md 29); chosen
export const GEN_BILLOW_OCTAVES = 2;             // largest octaves drawn as billow in 'mixed'; chosen
// Look (phase D)
export const MAP_CONTOUR_LINES = 30;             // contour lines across the height range (interval rounded to 1, 2, 2.5 or 5 x 10^k m; every fifth an index line); chosen
export const ORBIT_SECONDS = 24;                 // s for one turn of the orbit video; chosen

// Plants (stage 2 part 1; model/ecology.js). Response curves and rates are chosen unless cited.
export const ECO_BUCKET_M = 0.2;                 // m of plant-available water in the root zone: about 0.2 m per m for silt loam (Rawls, Brakensiek and Saxton 1982) over 1 m of roots (chosen)
export const ECO_FIELD_CAPACITY = 0.7;           // fraction of the bucket above which it drains; chosen. With ECO_BUCKET_M it holds 140 mm against drainage, TOPMODEL's root-zone maximum, bracketed by two Blue Ridge calibrations: White Oak Run 127-130 mm (Hornberger et al. 1985, Table 6, reduced model, SRMAX) and South Fork Brokenback Run 150 mm (Scanlon et al. 2000, Table 2, Srzmax)
export const ECO_PET_MM_PER_DAY = 4;             // mm/day; potential evapotranspiration of a Virginia summer (about 4-5 mm/day); chosen
export const ECO_KC_FOREST = 1.0;                // crop coefficients (FAO-56, Allen et al. 1998: dense forest about 1.0, grass 0.8-1.0, bare soil 0.3-0.5)
export const ECO_KC_MEADOW = 0.85;
export const ECO_KC_RIPARIAN = 1.05;
export const ECO_KC_WETLAND = 1.1;
export const ECO_KC_BARE = 0.35;
// Rain held by leaves and litter, and how the soil gives up its water (decision 150). Both off until measured.
export const ECO_INTERCEPTION = false;           // rain caught by the canopy and the litter dries off from there; off by default
export const ECO_SOIL_LAW = 'bucket';            // how evapotranspiration falls as the soil dries: 'bucket' in proportion to the water over ECO_BUCKET_M; 'fao' as FAO-56 eq. 84, on the water held at field capacity
export const ECO_CANOPY_MM = { winter: [0.508, 0.508, 0.08, 0.508, 0.08], summer: [0.914, 0.914, 0.25, 0.914, 0.25] };   // mm of rain a full cover holds: cove, oak-pine, meadow, riparian, wetland. Forest: the constants of Helvey and Patric 1965 (Water Resour. Res. 1(2), abstract; throughfall and stemflow of eastern hardwoods, 0.020 and 0.036 inch a storm). Meadow and wetland: 0.1 mm per unit of leaf and stem area, grassland, November-April and May-October means (Noah-MP's parameter table, CH2OP, LAI and SAI)
export const ECO_LITTER_MM = { winter: 1.33, summer: 1.07 };   // mm the litter of a full forest cover gives up after a soaking: 0.76 and 0.61 kg/m^2 dry (3.4 and 2.7 short tons an acre) times 1.75 (215 % water less 40 %); Helvey 1964, USFS Research Paper SE-8, figs. 2 and 4
export const ECO_LITTER_FILL_MM = 4.5;           // mm of rain reaching the litter that fill 63 % of its room; fitted by eye to Helvey 1964, fig. 4
export const ECO_LITTER_DRY_DAYS = { winter: 1.3, summer: 3.5 };   // days for the litter to dry by 63 %; fitted by eye to Helvey 1964, fig. 3
export const ECO_WET_SHARE_POWER = 2 / 3;        // the canopy's wet share = (water held / most it holds)^this; Noah-MP technical note, eq. 3.7.18 (0.667)
export const ECO_FREE_SHARE = [0.7, 0.7, 0.6, 0.7, 0.6];   // share of the water at field capacity used before evapotranspiration falls (p of FAO-56, table 22): forests as its conifers, 0.70 (it lists no broadleaved forest); meadow as its grazed pasture, 0.60; wetland as meadow, chosen
export const ECO_TWI_MIN_SLOPE = 0.001;          // m/m; tan b floor in the wetness index; chosen
export const ECO_TWI_RANGE = [4, 11];            // wetness index mapped to 0..1 over this range; chosen (on 10 m DEMs about 4 on ridges and open slopes, 6 at the median, 10-11 at the 95th-97th percentile in valley floors; measured on Doyles River)
export const ECO_BUCKET_WEIGHT = 0.3;            // share of wetness from the soil-moisture bucket (the rest from the wetness index); chosen
export const ECO_LASTING = true;                 // the plants read each place's lasting wetness, a slow mean, in place of the moment's, and hours under deep water count as hours (decision 152)
export const ECO_LASTING_DAYS = 20;              // days of water time over which that mean follows the ground by 63 %; chosen from 10, 20 and 30 after the runs (decision 152)
export const ECO_LATITUDE_DEG = 38;              // degrees north; Charlottesville
export const ECO_HLI_RANGE = [0.4, 1.0];         // heat load index mapped to 0 (cool) .. 1 (hot); at 38 N a steep NE slope is about 0.4, a steep SW slope about 1.0, flat 0.8
export const ECO_STEEP_SLOPE = [0.9, 1.4];       // m/m; plants thin out on slopes steeper than this; chosen
// Response curves (0..1 rise or fall between two values; chosen to place the communities as
// Whittaker 1956 found them on a moisture gradient that mixes topographic position (hollow to
// ridge) and aspect (cool north-east to hot south-west)).
export const ECO_MESIC_WET_WEIGHT = 0.5;         // moisture gradient = this x wetness + the rest x coolness (1 - heat); chosen
export const ECO_COVE_MESIC = [0.32, 0.5];       // cove hardwoods rise over this stretch of the moisture gradient; chosen (crossing oak near 0.46; cove then takes about a fifth of Doyles River, on north-east slopes and in hollows)
export const ECO_OAK_MESIC = [0.42, 0.62];       // oak-pine falls over this stretch (overlapping the cove's rise: mixed oak in between); chosen
export const ECO_SOAKED_WET = [0.85, 1.0];       // forest and meadow fall off on soaked ground; chosen
export const ECO_RIPARIAN_WET = [0.65, 0.85];    // riparian rises over this wetness; chosen
export const ECO_RIPARIAN_MAX_SUIT = 0.9;        // riparian's best suitability, below wetland's, so on flat soaked ground wetland plants win; chosen
export const ECO_WETLAND_WET = [0.78, 0.88];     // wetland rises over this wetness ...; chosen
export const ECO_WETLAND_SLOPE = [0.02, 0.06];   // ... and falls off on slopes steeper than this (m/m); chosen
export const ECO_SOIL_COVE_M = [0.05, 0.3];       // m of soil over which cove hardwoods rise (rich soils); calibrated on Doyles River against NLCD (was 0.1-0.5: moist, thin-soiled slopes fell between cove and oak-pine and went to meadow), tested on Moormans held out (decision 59)
export const ECO_SOIL_PLANTS_M = [0.0, 0.1];     // m of soil over which other plants rise (bare rock grows nothing); chosen
export const ECO_MEADOW_MAX_SUIT = 0.7;          // meadow's best suitability, below forest's, so forest takes over where it can (succession); chosen
export const ECO_RATE_PER_YR = [0.12, 0.15, 1.0, 0.3, 0.5];   // 1/yr: cove, oak-pine, meadow, riparian, wetland. Set so that on bare ground meadow covers half its share in 1-5 years and forest overtakes it in 20-100 (eastern old-field succession, Oosting 1942: grasses and forbs in 1-3 years, pines in 5-15, hardwoods by 50-100), riparian shrubs about 5, wetland 2-3 (check 37); chosen in those ranges
// Niche overlap (decision 77, open item 11): each tree community feels its own cover fully and the
// other tree communities' at this share (Lotka-Volterra competition, as in MacArthur and Levins
// 1967), so two whose suitabilities are within that ratio of each other coexist in a cell: an
// ecotone, such as cove into oak-pine on a mid slope. Whittaker (1956, 1967) found the Smokies' tree
// species spread in broad, overlapping bands along the moisture gradient, not in sharp zones.
// Meadow and wetland feel all cover fully, and trees feel them fully, so no grass persists under a
// closed canopy and a wetland floor stays wetland. At 1 only the best suited stays. The step solves
// each community's logistic exactly, so it is stable at any length; chosen.
export const ECO_NICHE_OVERLAP = [0.7, 0.7, 1, 0.7, 1];   // cove, oak-pine, meadow, riparian, wetland
export const ECO_SEED_NEIGHBOUR = 0.5;           // seed from the four neighbours' mean cover; chosen
export const ECO_SEED_BACKGROUND = 0.01;         // seed from afar and the soil's seed bank, everywhere; chosen
export const ECO_DISTURB_M = 0.05;               // m of ground cut or buried since the last disturbance that disturbs plants again; chosen
export const ECO_BED_COVER_MAX = 0;              // share of a stream's bankfull channel that perennial plants (trees, meadow, wetland) may cover: "On surfaces lower than the floodplain, vegetation is either absent or annual" (Harrelson, Rawlins and Potyondy 1994, Stream Channel Reference Sites, USFS GTR RM-245, p. 34). A cell's cover is held to 1 - (1 - this) W_bf / dx, W_bf its bankfull width (CHANNEL_BF_WIDTH; decision 111)
export const ECO_FLOOD_M = 0.5;                  // m of water that counts as a damaging flood; chosen
export const ECO_LOSS = [0.9, 0.9, 0.8, 0.4, 0.1];   // fraction of cover lost when the ground is cut or buried by more than ECO_DISTURB_M: forests, meadow, riparian (tolerant), wetland (very); chosen
export const ECO_FLOOD_LOSS_PER_YR = [10, 10, 10, 1, 0];   // 1/yr of cover lost under water deeper than ECO_FLOOD_M: upland forest and meadow die in weeks of flooding, riparian trees bear it for seasons, wetland plants live in it (after the flood-tolerance classes in Kozlowski 1997, Tree Physiology Monograph 1); chosen
export const ECO_MAX_STEP_YR = 0.1;              // yr; longest plant step in the storm mode (the neighbours' seed is held over a step; at 0.1 yr the cover stays within 0.03 of the equations, check 37); chosen
export const ECO_LT_STEP_YR = 10;                // yr per plant step in the long-term mode (the step is stable at any size; 10 yr keeps forest succession, ~30-60 yr, in several steps); chosen
export const ECO_TOTAL_BISECTIONS = 24;          // bisection steps for the implicit total cover in each plant step (2^-24 of the bracket); chosen
export const ECO_START_SINCE_YR = 100;           // yr since disturbance on a new landscape; chosen

// Plants acting on the water and the ground (stage 2 part 2; model/ecology.js, effects). One value
// per community, in the order cove, oak-pine, meadow, riparian, wetland, bare ground; a cell's
// value is the cover-weighted mean (the rest of the cell is bare).
export const ECO_KSAT_MM_PER_H = [63, 63, 8, 63, 6.8, 6.8];   // mm/h, field-saturated hydraulic conductivity of the top 25 cm: forest 63 and pasture 8 (geometric means, 30 sites each, southern Blue Ridge; Price, Jackson and Parker 2010, J. Hydrology 383, table 5); riparian as forest, chosen; wetland and bare ground the soil matrix's 6.8 (Rawls et al. 1982, as stage 1; Price et al.'s compacted lawns, 7)
export const ECO_N_SHEET = [0.80, 0.40, 0.24, 0.80, 0.24, 0.05];   // Manning's n for sheet flow (USDA NRCS TR-55, 1986, table 3-1): woods with dense underbrush 0.80 (cove, riparian), light underbrush 0.40 (oak-pine), dense grasses 0.24 (meadow; wetland sedges, chosen), fallow without residue 0.05 (bare)
export const ECO_N_DEEP = [0.10, 0.10, 0.035, 0.10, 0.06, 0.035];  // Manning's n once flow is deeper than the litter (Chow 1959, Open-Channel Hydraulics, table 5-6, floodplains, normal values, confirmed against the HEC-RAS 5.0 Hydraulic Reference Manual's reproduction, Table 3-1, p. 3-14): heavy stand of timber, flow below branches, 0.100 (forests; range 0.080-0.120); high grass 0.035 (meadow; 0.030-0.050); medium to dense brush in summer 0.100 (riparian; 0.070-0.160); light brush and trees in summer 0.060 (wetland, the row chosen; 0.040-0.080); bare as stage 1's 0.035
// Rain splash (decision 70, open item 8), as the revised Morgan-Morgan-Finney model (Morgan 2001,
// Catena 44, 305-322): detachment F = K x KE x exp(-0.05 h) x (1 - GC), with KE the energy of the rain
// reaching the ground, h the water depth (mm) and GC the ground's cover (litter, stems, stones).
// KE per mm of rain: open rain 11.9 + 8.7 log10(I) J/m^2/mm (Wischmeier and Smith 1978, I in mm/h,
// at most 76 mm/h; the revised MMF's table gives 11.87 + 8.73 log10 I, confirmed in Sterk 2021, Table 1,
// eq. 4a); drip from leaves 15.8 sqrt(PH) - 5.87 J/m^2/mm for plants PH metres tall (Brandt 1990, as used in
// the revised MMF: "KE(LD) = [(15.80 PH^0.5) - 5.875] LD", confirmed in Sterk 2021, Int. Soil Water Conserv.
// Res. 9(3), p. 320, eq. 5). The share CC of the rain under the canopy arrives as drip.
export const SPLASH_K_G_PER_J = 0.7;                // g of soil per J of rain energy, a loam, chosen within the range: "K values vary from 0.05 for clay to 1.2 for sand" (Sterk 2021, Int. Soil Water Conserv. Res. 9(3), p. 320-321, giving Morgan's values). The per-texture table is still unread (open item 14): two theses citing it disagree
export const SPLASH_KE_A = 11.9, SPLASH_KE_B = 8.7; // J/m^2/mm; Wischmeier and Smith 1978, metric form
export const SPLASH_KE_MAX_I_MM_PER_H = 76;         // mm/h; above this the drops' energy no longer rises (Wischmeier and Smith 1978)
export const SPLASH_WATER_DECAY_PER_MM = 0.05;      // per mm of water over the ground (Morgan 2001)
export const SOIL_BULK_DENSITY_KG_PER_M3 = 1300;    // kg/m^3, loose topsoil (a loam's 1.1-1.5 g/cm^3); chosen
// Per community, cove, oak-pine, meadow, riparian, wetland, bare: canopy cover CC, plant height PH (m),
// ground cover GC. Forest floors are nearly all litter; grass covers most of the ground at its base.
// Chosen with the USLE's descriptions (Wischmeier and Smith 1978, tables 10-11: undisturbed forest
// 90-100 % litter; pasture 80-100 % ground cover).
export const SPLASH_CC = [0.95, 0.9, 0.8, 0.9, 0.8, 0];
export const SPLASH_PH_M = [25, 20, 0.5, 15, 1.5, 0];
export const SPLASH_GC = [0.98, 0.97, 0.9, 0.95, 0.9, 0];
export const ECO_TAUC_PA = [70, 70, 40, 125, 17, 2.3];   // Pa, critical shear stress (Fischenich 2001, ERDC TN-EMRRP-SR-29, table 2): hardwood tree plantings 20-120 (forests, mid 70), short native and bunch grass 34-45 (meadow, 40), live willow stakes 101-148 (riparian, 125), reed plantings 5-29 (wetland, 17), silty loam 2.2-2.4 (bare, 2.3). Stage 1's single 50 Pa stands for vegetated ground; with plants on, it scales these (a cell's tau_c = these x CRITICAL_SHEAR_PA setting / 50)
export const ECO_SATURATION_SMOOTH_M = 0.005;    // m of deficit over which infiltration closes as the soil saturates (avoids flicker); chosen

// Real scenes start from the National Land Cover Database 2021 (stage 2 part 4; decision 35). Each
// NLCD class (Homer et al. 2020 / MRLC class definitions) as cover of the five communities: cove,
// oak-pine, meadow, riparian, wetland (the rest bare). 'forest' is split between cove, oak-pine and
// riparian in proportion to their suitability (NLCD does not tell them apart; its woody wetland class
// misses most narrow streamside woods). Chosen.
export const ECO_NLCD_COVER = {
  11: [0, 0, 0, 0, 0],          // open water
  21: [0, 0, 0.8, 0, 0],        // developed, open space: lawns, parks
  22: [0, 0, 0.4, 0, 0],        // developed, low intensity
  23: [0, 0, 0.15, 0, 0],       // developed, medium
  24: [0, 0, 0, 0, 0],          // developed, high
  31: [0, 0, 0, 0, 0],          // barren
  41: 'forest',                 // deciduous forest
  42: [0, 1, 0, 0, 0],          // evergreen forest: pines (oak-pine)
  43: 'forest',                 // mixed forest
  52: [0, 0.35, 0.6, 0, 0],     // shrub / scrub: young woods in old fields
  71: [0, 0, 1, 0, 0],          // grassland / herbaceous
  81: [0, 0, 1, 0, 0],          // pasture / hay
  82: [0, 0, 0.9, 0, 0],        // cultivated crops
  90: [0, 0, 0, 1, 0],          // woody wetlands: riparian
  95: [0, 0, 0, 0, 1],          // emergent herbaceous wetlands
};
// Long-term mode: plants hold the loose soil (decision 51). SPACE's K_sed (fitted to Doyles River
// under its forest) times this, per community (cove, oak-pine, meadow, riparian, wetland, bare),
// cover-weighted. Bounded, after Claude (hub)'s guidance (bare up to about 10 x forest): the USLE
// cover factors (Wischmeier and Smith 1978: undisturbed forest 0.0001-0.001, pasture with good sod
// 0.003-0.01, bare fallow 1) would make bare soil hundreds to thousands of times more erodible,
// beyond what a landscape-evolution erodibility can carry with a stable step. Chosen.
export const ECO_LT_KSED_MULT = [1, 1, 3, 1, 1, 10];

// Land use (stage 2 part 5; decision 54): each cell is natural (plants grow as the model says) or
// managed (kept as meadow at a set share, the rest bare: grazed or mown pasture, hay, crops, lawns;
// developed land kept mostly bare). Set from NLCD at load: the meadow share kept, per class; classes
// not listed are natural. Chosen (from ECO_NLCD_COVER's meadow shares).
export const ECO_MANAGED_MEADOW = { 21: 0.8, 22: 0.4, 23: 0.15, 24: 0, 81: 1, 82: 0.9 };
// The paved share of developed land, which storms do not wear away (decision 145): the middle of the impervious
// share by which NLCD defines each class (MRLC, National Land Cover Database class legend: 21 under 20 %, 22 20-49,
// 23 50-79, 24 80-100). The rest of the cell resists as grass. Kernels know a class by its kept meadow share
// (ECO_MANAGED_MEADOW), so each class here needs a share of its own there.
export const PAVED_SHARE = { 21: 0.1, 22: 0.35, 23: 0.65, 24: 0.9 };
export const OPEN_WATER_CLASS = 11;          // NLCD's open water: its bed resists as a stream's
export const ECO_BRUSH_RATE = 6;                 // per s at full strength: how fast the plant brush brings cover to its target (an exponential approach); chosen
export const ECO_BRUSH_LANDUSE_AT = 0.3;         // brush weight above which the brush sets the land use; chosen


// Water moving under the ground (open item 13; model/subsurface.js; decisions 78, 80): TOPMODEL's
// saturated zone, T = T0 exp(-d / m), with d the storage deficit.
export const SUB_T0_M2_PER_S = 230 * 0.3048 ** 2 / 86400;   // m^2/s, transmissivity when saturated to the surface: 230 ft^2/d, the median areal transmissivity of 17 Blue Ridge basins in Virginia (range 100-810; Nelms, Harlow and Hayes 1997, USGS WSP 2457, table 2, p. 21; Mechums 270, Buck Mountain Creek 290, appendix 3)
export const SUB_M_M = 0.0059;                     // m, TOPMODEL's m: the deficit over which T falls by e. Fitted on White Oak Run near Grottoes (USGS 01628060, 5.05 km^2, inside the Moormans scene; TOPMODEL's own first catchment, Hornberger et al. 1985): in a recession 1/q rises linearly at 1/m (Beven and Kirkby 1979); median of 127 dormant-season (Nov-Apr) recessions 1979-96, IQR 3.7-9.1 mm. Held out: NF Moormans near White Hall (02031500), 10.4 mm (part 3). An independent calibration on White Oak Run (Hornberger et al. 1985, Table 6, reduced model) gives 10.7 mm (SSE fits 8.6-12.9 mm, Tables 3, 5, 6); run with it, the exponential's k and BFI move further from both gauges (2026-12-02, decision 82 follow-up). Its m is a whole-hydrograph fit weighted to peaks, not the same quantity as a dormant-season 1/q slope, so 5.9 stays
export const SUB_FORM = 1;                         // the transmissivity's form: 0 exponential (TOPMODEL), 1 power law (Ambroise, Beven and Freer 1996). The power law, from part 3 (decision 82): fitted on White Oak Run, on NF Moormans (held out) its recession has the gauge's shape (b 1.44 against 1.44; the exponential 1.96) and k 0.896 against 0.867 (the exponential 0.932)
export const SUB_POWER_N = 1 / (2 - 1.32);         // the power law's n: its recession goes as q^(2 - 1/n), and White Oak Run's dormant-season (Nov-Apr) recessions go as q^1.32 (Brutsaert and Nieber 1977's -dq/dt against q, 1979-96; NF Moormans, held out, 1.44); fitted on the gauge, tested on the model in part 3
export const SUB_POWER_MAX_DEFICIT_M = 0.1;        // m, the power law's largest deficit mp; fitted on White Oak Run's dormant-season recession (part 3, decision 82: of 0.05, 0.075, 0.1, 0.2 and 0.4 m, 0.1 gives k 0.869 and b 1.33 against the gauge's 0.853 and 1.32; 0.4 breaks the recession)
export const SUB_START_DEFICIT_M = 0.05;           // m, every cell's deficit after a reset (checks); chosen (a new landscape starts from the steady state below instead)
export const SUB_START_RECHARGE_MM_PER_YR = 180;   // mm/yr, the recharge of a new landscape's steady start: effective recharge of Mechums River near White Hall 7.06 in/yr and NF Moormans 7.13 in/yr (Nelms, Harlow and Hayes 1997, USGS WSP 2457, appendix 1)
export const SUB_LEAK_MM_PER_DAY = 0;              // mm/day, leakage to deeper rock, lost to the model; none: in Blue Ridge basins the regolith's drainage is what returns as base flow (Nelms, Harlow and Hayes 1997, USGS WSP 2457: effective recharge 161-230 mm/yr); kept for designs that lose water downward; chosen
export const SUB_MAX_SLOPE = 1.25;                 // tan, steepest soil-mantled slope (SOIL_MANTLED_MAX_GRADIENT): sets the sub-step; steeper cells are held to the same Courant number
export const SUB_TD_S_PER_M = 21 * 3600;          // s per m of deficit, TOPMODEL's unsaturated-zone time delay t_d (water above field capacity drains at S_uz / (S_i t_d)): 21 h/m, Scanlon et al. 2000's for South Fork Brokenback Run, Blue Ridge (Table 2, TD 21.00 h per unit saturation deficit, calibrated there: one model's fit, not a measurement); near the low end of Hornberger et al. 1985's 4-300 h/m (Table 3, 1/UO; median 16.5). Set from the source, not from the gauges here (decision 135). 1 / t_d, 48 mm/h, is the fastest the store drains (when it fills the deficit): between the soil matrix's 6.8 mm/h (INFILTRATION_DEFAULT_MM_PER_H) and forest topsoil's 63 (ECO_KSAT_MM_PER_H). It was 960 h/m (1 mm/h) until decision 135
export const SUB_TD_MIN_DEFICIT_M = 1e-4;          // m, the deficit below which drainage counts as instant (avoids dividing by 0); chosen
export const SUB_RELAX_DAYS = 30;                  // days of the layer's own steps under the start's recharge after the steady formula (open item 32): the formula uses the long-term mode's D8 wetness index, the layer routes through eight neighbours, so the formula's state lets out 2.7 times the recharge on Doyles (2.4 on Moormans) on its first day; after 30 days what leaves is within 0.6 % of the recharge on both (2026-12-03); 0.3 s of GPU at 1024, 1 s at 2048; chosen
export const SUB_STEP_S = 60;                      // s of water time between the layer's steps on the page; chosen (it moves metres a day: at the default 4 s of water a frame, one step every 15 frames keeps its cost off most frames)
export const SUB_COURANT = 0.5;                    // Courant number of the sub-steps; chosen (explicit kinematic wave: stable at 1 or less)

// The groundwater zone under the layer (decision 123; docs/PLAN-GROUNDWATER-ZONE.md): Scanlon,
// Raffensperger, Hornberger and Clapp 2000 (Water Resources Research 36(9), 2575-2586), their
// three-component TOPMODEL of South Fork Brokenback Run (SFBR, 237 ha, Shenandoah National Park),
// Table 2, lumped for that catchment; mgw and C then fitted on White Oak Run (decision 127). Our
// layer above stands for their storm-flow zone. In the spun-up states' key (SPUN_KEY_PREFIXES,
// main.js), and the spun-up states keep the zone's deficit.
export const GROUNDWATER_ON = false;                 // off by default until it has a form that can fit (Brad, 2026-12-25, decision 136): an exponential store bends the recession too much (b 2, the gauges 1.2-1.5), and over White Oak Run's three winters of real rain the model without it is nearer the gauge. It was on from 2026-12-10 (decision 127)
export const GROUNDWATER_M_M = 0.006;                // m, the zone's TOPMODEL m, mgw: fitted on White Oak Run (decision 127; grid 6-40 mm, the rule's pick); SFBR's was 0.0401 (Scanlon et al. 2000, Table 2); Qgw = Q0gw exp(-S / mgw) (eq. 1)
export const GROUNDWATER_Q0_M_PER_H = 0.0056;        // m/h, Q0gw: the zone's outflow per unit area at zero mean deficit (Table 2)
export const GROUNDWATER_C_PER_H = 0.015;            // 1/h, C: fitted on White Oak Run (decision 127; grid 0.005-0.12, the rule's pick); SFBR's 0.06. The storm-flow zone's drainage to the groundwater zone, Qv = sum min[C (Smaxsf - Ssf,i), Sgw,i] A_i (eq. 5; "C [T^-1] is a simple transfer coefficient"); here per cell, min[C (mp - d), d_gw], with mp (SUB_POWER_MAX_DEFICIT_M, 0.1 m) for their Smaxsf (0.08 m)
// The layer's drainage to the zone, patterned (stage G3, open item 41): eq. 5's C per cell, its mean
// over the grid kept at GROUNDWATER_C_PER_H. 'none': C everywhere. 'ramp': a leaky layer between
// the two stores (Hantush and Jacob 1955, Trans. AGU 36(1), 95-100: leakage through the confining
// bed in proportion to the head difference across it), C min(1, Dgw / Dc): free drainage while the
// zone's table is below the leaky layer, less as it rises into it, none at saturation. 'index':
// Scanlon et al. 2000's eq. 10, the storm-flow zone's deficit distributed by a / tan(beta) (their
// "alternative index", not its ln), so the perched water at steady state goes as a / tan(beta):
// C in proportion to tan(beta) / a.
export const GROUNDWATER_PATTERN = 'index';           // 'none' | 'ramp' | 'index'; 'index' chosen (Brad, 2026-12-12, decision 128): on Doyles River saturation spreads over 50 min in index order, against 17 min with 'none', and the dry spells come nearer all three gauges; rule 5 missed on NF Moormans' k by 0.010, recorded as Brad's decision
export const GROUNDWATER_LEAK_DC_M = 0.006;          // m, the ramp's Dc: the zone's deficit at which its table meets the leaky layer's base; chosen (G3 measured the ramp at 6, 38 and 76 mm on Doyles River, decision 128)
// SFBR's mean topographic index, ln(a / tan beta) with a in m, by multiple flow directions (Quinn et
// al. 1991, as Wolock 1993, which the paper used), on 3DEP block-averaged to each cell size, over
// the 237 ha basin (tools/sfbr_topoindex.py; decision 123): Q0gw = T0gw exp(-lambda), so T0gw =
// Q0gw exp(lambda). By cell size (m): lambda.
export const GROUNDWATER_RELAX_DAYS = 12;           // days of the relaxed start with the zone, after which its store is set to let out the recharge (Subsurface.startSteady, k.shift). The store relaxes over about mgw / R: 6 mm / 0.49 mm/day (SUB_START_RECHARGE_MM_PER_YR) = 12.2 days. 30 days was chosen for SFBR's 40 mm (81 days; decision 123), when the zone's sub-step was 174 s; at 6 mm it is 26 s, and 30 days took 19 s of GPU to open the hills at 1024. 12 days is one relaxation time, against 30 / 81 = 0.37 of one before, and the shift sets the store's total after it, so it is the pattern that relaxes here; chosen (2026-12-10, decision 127)
export const GROUNDWATER_SFBR_LAMBDA = { 10: 6.40, 20: 6.77, 30: 7.01, 38: 7.17, 76: 7.58 };   // 10 and 20 m: our 1024 and 512 grids (and balanced power's 20 m cells); 30 m: the paper's; 38 and 76 m: the overview's
export const GROUNDWATER_LAMBDA_AT_M = 'model';      // the cell size whose lambda sets T0gw: the grid's own (Claude (hub), decision 123, revisable): lambda falls on finer grids and T0 makes up for it, so the model on SFBR's own ground at its own cell size gives Scanlon's Qgw (a number of m: that cell size, e.g. 30 for the paper's DEM)

// Streams' channels: their bankfull size (decision 111: no plants on their beds) and the channel inside the cell
// (open item 13; docs/PLAN-SUBGRID-CHANNEL.md; decisions 110, 112). Part 1: the field.
// Lotspeich's units: width and depth in ft, discharge in ft^3/s, drainage area DA in mi^2.
export const CHANNEL_HEAD_AREA_M2 = 1.2e5;          // m^2, the drainage area where streams begin: NHDPlus HR's channel heads on Doyles River, measured (the median of 141 first-order heads, as the largest drainage area within 3 cells of each line's first cell on the model's D8 network: 0.118 km^2; NF Moormans, held out, 732 heads, 0.121 km^2; probe of 2026-12-03, decision 111). Near decision 101's 0.09 km^2, the area that matches NHD's line density
export const CHANNEL_Q_M3_PER_S = CHANNEL_HEAD_AREA_M2 * SUB_START_RECHARGE_MM_PER_YR * 1e-3 / SECONDS_PER_YEAR;   // m^3/s (6.8e-4), the smallest flow of a channel cell: the base flow R a at the channel heads, R the steady start's recharge (SUB_START_RECHARGE_MM_PER_YR, 180 mm/yr)
export const CHANNEL_OFF_SHARE = 0.5;               // a channel cell stops being one when its smoothed flow falls below this share of CHANNEL_Q (hysteresis); chosen
export const CHANNEL_DEM_CUT_M = 0.18;              // m, how deep the elevation model already cuts a stream's channel below its banks: NHDPlus HR's line cells on Doyles River at 10 m, the ground below the lower bank (W_bf / 2 + dx / 2 across the line) against the thalweg, the median of 20,435 cells (0.178; NF Moormans, held out, 78,741 cells, 0.179; decision 113). The channel's bed lies the bankfull depth less this below the ground
export const CHANNEL_FILL_MIN_SLOPE = 1e-3;         // m/m, the least slope a spin-up's filling of the channels uses (filled flats are tilted by float32's smallest steps; as LEAF_MIN_SLOPE); chosen
export const CHANNEL_NHD_BEDS = true;              // a scene that ships its rivers' beds along NHD's lines (nhdBeds in scene.json, tools/nhd_beds.py) opens on them (decision 137): the Rivanna overview, whose averaged ground cuts the rivers' bends and dams them; false: the bankfull rule everywhere. In the spun-up states' key
export const CHANNEL_HOLD_S = 86400;                // s, the time scale the flow is smoothed over before it is set against CHANNEL_Q: a storm of a few hours does not make a channel on a hillslope, and a channel keeps through a dry day; chosen
export const CHANNEL_BF_WIDTH = [12.964, 0.4294];   // W_bf = a DA^b (ft, mi^2): Lotspeich 2009, USGS SIR 2009-5206, Table 4, p. 10, the Piedmont of Virginia (R^2 0.913, n 17, DA 0.29-111 mi^2; extrapolated below 0.29). Stands in for the Blue Ridge, which has no Virginia curve (decision 110)
export const CHANNEL_BF_DEPTH = [0.892, 0.3721];    // D_bf = a DA^b (ft, mi^2): the same table (mean bankfull depth)
export const CHANNEL_BF_Q = [43.895, 0.9472];       // Q_bf = a DA^b (ft^3/s, mi^2): the same table (R^2 0.949)
export const CHANNEL_WIDTH_EXPONENT = 0.26;         // b in w = W_bf (Q / Q_bf)^b at a station: Leopold and Maddock 1953, USGS PP 252, p. 9 ("b = 0.26, f = 0.40, m = 0.34", averages "biased toward semiarid conditions")
export const CHANNEL_WIDTH_FOLLOW_S = 1800;         // s, the time scale a channel's width follows its flow over; chosen (decision 138: at 0 the Rivanna's gentle reaches slosh, 41 % of the links over 1,000 km2 on the flattest at 512; 600 leaves 10 %, 1800 2 %, 3600 2 %; a storm's peak moves by 1-7 %)
export const CHANNEL_N_S_PER_M_1_3 = MANNING_N_S_PER_M_1_3;   // s/m^(1/3), Manning's n in the channel inside the cell (part 2, decision 113): Chow's main channel, 0.035, as the water's deeper flow; the top of Lotspeich 2009's bankfull slope-area roughness on the Piedmont, 0.012-0.034, mostly 0.030-0.033 (USGS SIR 2009-5206, Table 3, p. 8)
export const CHANNEL_BED_K_M_PER_S = 1e-7;          // m/s, the streambed's hydraulic conductivity, through which a channel's water soaks in (part 3, decision 114). Unsourced (Brad's answer 4, decision 110): the bottom of the band riverbed conductivities are "concentrated in", 1.0e-7 to 1.0e-3 m/s (Calver 2001, Ground Water 39(4) 546-553, abstract only; the full text is on Brad's fetch list, open item 38), and the best value of decision 107's sweep; to be replaced when Calver is read

// Beavers (stage 3, docs/STAGE-3-PLAN-BEAVER.md; decision 87). Part 1: where a dam could be built.
// Units for the USGS equations: Q in ft^3/s, drainage area DA in mi^2.
export const BEAVER_MIN_AREA_M2 = 5e5;              // m^2 of drainage area for a stream that can hold a pond; chosen (0.5 km^2)
export const BEAVER_REACH_M = 100;                  // m of flow path downstream over which the reach slope is taken; chosen (BRAT uses reaches of about 250 m, Macfarlane et al. 2017 p. 82; 100 m is 10 cells here)
export const BEAVER_GRADIENT_OPTIMAL = 0.06;        // m/m; suitability 1 up to here: Allen 1983, HSI models, beaver, FWS/OBS-82/10.30 (pp. 9 and 12, as in decision 85)
export const BEAVER_GRADIENT_SPARSE = 0.17;         // m/m; above this BRAT lowers dam capacity a class ("some sparse dams were found between 17% and 23%"; Macfarlane et al. 2017, Geomorphology 277, p. 82)
export const BEAVER_GRADIENT_MAX = 0.23;            // m/m; "No beaver dams occurred at streams where slope was >23%" (same, p. 82)
export const BEAVER_SUIT_AT_SPARSE = 0.5;           // suitability at BEAVER_GRADIENT_SPARSE from below, halved across the sparse band; chosen (decision 87)
export const BEAVER_STREAMSIDE_M = 30;              // m; "most of the woody species utilized by beaver occur within 30 m of the edge of water" (Macfarlane et al. 2017, pp. 76-77)
export const BEAVER_HARVEST_M = 100;                // m; BRAT's "maximum harvest distance"; "a majority of foraging occurs within 100 m" (same; Allen 1983 considered 200 m)
export const BEAVER_HARVEST_WEIGHT = 0.5;           // weight of the 100 m woody cover against the 30 m one (1); chosen
export const BEAVER_FOOD_RANGE = [0.05, 0.4];       // food score (woody cover share) over which suitability rises from 0 to 1; chosen
export const BEAVER_BASE_POWER_W = [150, 177.5, 190];   // W per m of channel: baseflow stream power where building is sure (1), probable (0.5) and impossible (0). Utah BRAT statewide memberships, "Can Build Dam" [0 0 150 175], "Probably Can Build Dam" [150 175 180 190], "Can Not Build Dam" [180 190 ...] (Macfarlane, Wheaton and Jensen 2014, Appendix A, p. 106)
export const BEAVER_Q2_POWER_W = [1200, 2000, 2400];    // W per m: 2-year flood stream power up to which a dam lasts (1; "occasional breach" peaks at 1200 and is repaired), where it is halved ("occasional blowout" peaks at 2000) and where it is 0 ("blowout" full from 2400) (same, p. 107)
export const BEAVER_Q2_EQ = [2.127, 0.709];         // log10 Q2 = a + b log10 DA, Virginia Blue Ridge (Austin, Krstolic and Wiegand 2011, USGS SIR 2011-5144, Table 3; R^2 0.98)
export const BEAVER_LOWFLOW_EQ = [-1.049, 1.198];   // log10 Q = a + b log10 DA, the 30-day low flow at annual non-exceedance 0.5, Virginia Blue Ridge (Austin, Krstolic and Wiegand 2011, USGS SIR 2011-5143, Table 10); standing in for BRAT's lowest-month Qp80
export const M2_PER_MI2 = 2.589988e6;               // m^2 per square mile
export const M3S_PER_CFS = 0.0283168;               // m^3/s per ft^3/s
// Part 2: dams (decision 89).
export const BEAVER_PRIMARY_HEIGHT_M = [1.33, 0.47];     // m, mean and SD of primary dams (the lodge or food cache behind them), 75 of 500 dams in Utah and Idaho (Hafen et al. 2020, Earth Surface Processes and Landforms 45, p. 2669)
export const BEAVER_SECONDARY_HEIGHT_M = [0.87, 0.31];   // m, mean and SD of secondary dams, 425 of the 500 (same)
export const BEAVER_MAX_LENGTH_M = 308;                  // m, longest crest in Hafen et al. 2020's review table (Table 1, range 0.5-308 m)
export const BEAVER_DAM_HALF_THICK_CELLS = 0.75;         // cells; a dam takes the cells whose centre is this close to its line, so it has no diagonal gaps; chosen (real crests are 1-2 m thick, a cell is 10 m)
export const BEAVER_MAX_DAMS = 128;                      // dams at once on a map; chosen
export const BEAVER_LEAK_M2_PER_S = 0.02;                // m^3/s through a dam per m of water-surface drop across it; chosen (pending Ronnquist and Westbrook 2021, open item 14): a 1 m drop passes 0.02 m^3/s, the Blue Ridge 30-day low flow from about 18 km^2
export const BEAVER_BREACH_ODDS = [[1000, 1200, 2000], [0, 0.1, 0.1]];    // per year, against 2-year flood stream power (W/m): BRAT's "occasional breach" class (peaks at 1200 W); the rates chosen
export const BEAVER_BLOWOUT_ODDS = [[1400, 2000, 2400], [0, 0.2, 1]];     // per year, the same: "occasional blowout" (peaks at 2000 W) to "blowout" (from 2400 W); the rates chosen
export const BEAVER_BREACH_SHARE = 0.5;                  // share of the crest height a breach cuts out ("only part of the height of the dam is breached", Macfarlane et al. 2017, p. 81); chosen
export const BEAVER_NOTCH_M = 10;                        // m, half-width of a breach's notch either side of the channel; chosen (about one cell)
export const BEAVER_FLOOD_HOLD_S = 3600;                 // s of water time a storm's stream power over a dam must stay above BRAT's breach or blowout level to breach or blow it out ("floods breach dams" on); chosen
// Part 3: colonies (decision 91).
export const BEAVER_LEAVE_PER_YR = 0.25;            // chance a year that a colony leaves its site, so occupancy is geometric with a mean of 4 years: "beaver remain active at a site for an average of 4 years" (Wright, Flecker and Jones 2003, Ecology 84, p. 3163; Adirondacks, from C. Demers' unpublished data)
export const BEAVER_MAX_STAY_YR = 20;               // years; no colony stays longer ("range 1-20 years", same)
export const BEAVER_COMPLEX = [4.7, 2.0];           // dams per colony's complex, primary included: lognormal with this mean and SD, fitted to 82 complexes of 1-21 dams (Hafen et al. 2020, p. 2670)
export const BEAVER_COMPLEX_MAX = 21;               // dams; the largest complex there (same)
export const BEAVER_HEIGHT_RANGE_M = [0.2, 2.2];    // m; dam heights drawn from the means and SDs are kept in the usual range (Hafen et al. 2020, p. 2665)
export const BEAVER_SECONDARY_PER_YR = 1;           // secondary dams a colony adds a year until its complex is built; chosen
export const BEAVER_DISPERSE_AGE_YR = 2;            // years a colony has stood before it sends out young; chosen
export const BEAVER_DISPERSE_PER_YR = 0.5;          // chance a year that a colony old enough sends a disperser that settles; chosen
export const BEAVER_DISPERSAL_M = 3500;             // m; a disperser's choice of site falls off as exp(-distance / this); chosen (an abstract of Sun, Muller-Schwarze and Schulte 2000 gives 3.5 km for males and 10.2 km for females; unread, open item 14)
export const BEAVER_TERRITORY_M = 1000;             // m; no colony settles closer than this to another's site; chosen (no Virginia colony density found)
export const BEAVER_SETTLE_SUIT = 0.5;              // suitability a disperser needs to settle at a site; chosen
export const BEAVER_MAX_COLONIES = 32;              // colonies at once on a map; chosen
export const BEAVER_RELEASE_SNAP_M = 50;            // m; "release beavers" takes the best site within this of where it is clicked; chosen
export const BEAVER_REUSE_M = 100;                  // m; a colony settling this close to an abandoned dam still standing takes it over and repairs it; chosen
export const BEAVER_LEAK_ABANDONED = 5;             // x leakage once a dam is no longer kept up; chosen
export const BEAVER_DECAY_PER_YR = 0.25;            // share of its height an untended dam loses a year; chosen ("Once abandoned, dams disintegrate causing ponds to drain", Wright et al. 2003, p. 3163; near the old dam water "can remain ... for several years", p. 3164)
export const BEAVER_DECAY_GONE_M = 0.1;             // m; an untended dam lower than this is gone; chosen
export const BEAVER_FOOD_CUT_PER_YR = 0.05;         // share of the woody cover within BEAVER_HARVEST_M of an active colony's site cut a year; chosen
export const BEAVER_SITE_REFRESH_YR = 10;           // ground years between refreshes of the free-site list (food changes slowly); chosen
export const BEAVER_MAX_SITES = 32768;              // sites read back at most; chosen (Doyles has about 9,000)
// Part 4: ponds and meadows by age (decision 92).
export const BEAVER_POND_DEPTH_M = 0.05;            // m of water that makes a cell part of a beaver pond (behind a standing dam, below its crest); chosen
export const BEAVER_POND_REACH_M = 400;             // m upstream of a dam within which its pond is looked for; chosen (a 2.2 m dam at 0.6 % backs water up about 370 m)
