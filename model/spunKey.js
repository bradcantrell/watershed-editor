// The key of the constants a spun-up state depends on (decision 140): FNV-1a over their names and
// values. scene.json keeps it with each state (dev/analysis/spin-scenes.mjs) and the page opens a state
// only under the same key, so one made under other values is stale. No DOM and no GPU: the page, the
// checks and dev/analysis/rekey-spun.mjs share it. Check 130 holds the list to the code.

// The water, the ground's water, the plants' effects on them, the channels: whole families by name.
export const SPUN_KEY_PREFIXES = ['SUB_', 'ECO_', 'WATER_', 'INFILTRATION_', 'EVAPORATION_', 'MANNING_', 'SURFACE_', 'CELL_SIZE_', 'CHANNEL_', 'GROUNDWATER_'];
// Taken in by name: gravity, in the water's flow, and the routing's settings, which set each channel's way
// down and size (LongTerm.route; the rest of the long-term mode does not run in the spin).
export const SPUN_KEY_ALSO = ['GRAVITY_M_PER_S2', 'LT_MFD_EXPONENT', 'LT_FILL_EPS_M', 'LT_FILL_RESTART_M', 'LT_FILL_SWEEPS_PER_CELL', 'LT_COLD_SWEEPS_PER_CELL'];
// Left out by name, though a family takes them in: the spin's water never depends on them, and
// erosion work may change them. ECO_TAUC_PA, the plants' critical shear, is handed on by the plants'
// and the water's kernels but used by the erosion alone; ECO_LT_KSED_MULT, the soil's erodibility under each plant,
// by the long-term mode's erosion alone. The spin runs with both off. ECO_LASTING and ECO_LASTING_DAYS: what the
// plants grow by; no plant year passes in the spin, and at its start the mean is the moment's own wetness.
export const SPUN_KEY_LEFT_OUT = ['ECO_TAUC_PA', 'ECO_LT_KSED_MULT', 'ECO_LASTING', 'ECO_LASTING_DAYS'];
// Left out only while they do nothing: interception and the soil's law (decision 150) with both switches off.
// With either on they are in, so states made without them go stale, as they must.
export const SPUN_KEY_WATER_USE = ['ECO_INTERCEPTION', 'ECO_SOIL_LAW', 'ECO_CANOPY_MM', 'ECO_LITTER_MM', 'ECO_LITTER_FILL_MM', 'ECO_LITTER_DRY_DAYS', 'ECO_WET_SHARE_POWER', 'ECO_FREE_SHARE'];
const waterUseOff = (C) => !C.ECO_INTERCEPTION && C.ECO_SOIL_LAW === 'bucket';
export const SPUN_FORMAT = 2;   // the file's layout, in the key too: 2 adds the channel field (open item 45); a file of another layout is stale

export const spunKeyNames = (C) => Object.keys(C).filter((k) => (SPUN_KEY_PREFIXES.some((p) => k.startsWith(p)) || SPUN_KEY_ALSO.includes(k)) && !SPUN_KEY_LEFT_OUT.includes(k) && !(waterUseOff(C) && SPUN_KEY_WATER_USE.includes(k))).sort();
export const keyOf = (names, C) => {
  const text = JSON.stringify([['SPUN_FORMAT', SPUN_FORMAT], ...names.map((k) => [k, C[k]])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
};
export const spunKeyOf = (C) => keyOf(spunKeyNames(C), C);
