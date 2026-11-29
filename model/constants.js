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

// Compute dispatch
export const WORKGROUP_SIZE = 256;           // threads; chosen so 2048^2 cells fit in 16384 workgroups
