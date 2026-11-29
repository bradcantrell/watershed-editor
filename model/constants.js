// Named constants for the terrain model. Every value has a unit and says
// where it comes from. "Chosen" means picked for this sandbox, not taken
// from the literature.

// Grid
export const GRID_SIZES = [1024, 2048];      // cells per side; from the stage 1 plan
export const DEFAULT_GRID_SIZE = 1024;       // cells per side; plan default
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
export const DEFAULT_SEED = 1;               // chosen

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
export const MANNING_N_S_PER_M_1_3 = 0.035;        // s/m^(1/3); natural stream with some stones and weeds (Chow 1959, Open-Channel Hydraulics, table 5-6)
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
export const SUM_PARTS = 1024;                     // threads summing a whole-grid field for the readout; chosen

// Compute dispatch
export const WORKGROUP_SIZE = 256;           // threads; chosen so 2048^2 cells fit in 16384 workgroups
