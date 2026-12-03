// What this device can carry, and the power modes (decision 63). Knows nothing about water.
//
// The grid: the largest per-cell buffer is a vec4 of float32 (16 bytes a cell), so the adapter's
// limits allow a grid of sqrt(min(maxBufferSize, maxStorageBufferBindingSize) / 16) cells a side
// (at WebGPU's default limits, 2048). Memory is the real limit on phones and laptops, and WebGPU
// does not report it, so the kind of device decides:
//   - compact: a coarse pointer (touch) on a small screen (shorter side under COMPACT_SIDE_PX):
//     phones and small tablets;
//   - lowPower: compact, or a graphics adapter built into the processor (Apple silicon, Intel,
//     Qualcomm, ARM, Imagination) or a fallback (software) adapter;
//   - unknown: the adapter does not say what it is (Safari can withhold it). It starts at 1024
//     and main.js times its first frames: over UNKNOWN_FRAME_MS, it drops to 512.
// Power modes: full (the whole grid, every frame), balanced (rests when settled, as all modes do;
// at most 30 frames/s while busy; water steps cut back to hold about 30 frames/s; 512 cells on
// low-power devices) and saver (512 cells, 30 frames/s, fewer water steps, no drawn trees).
// Defaults: full on a discrete graphics card, balanced elsewhere. The Battery API is not relied on
// (Safari has none): balanced caps at 30 frames/s whether or not on battery.
export const COMPACT_SIDE_PX = 900;        // px; screens whose shorter side is under this are phones or small tablets (the sediment interfaces switch to a drawer below 900 px); chosen
const BYTES_PER_CELL_LARGEST = 16;         // bytes; the largest buffer element per cell (vec4 of float32)
const INTEGRATED_VENDORS = ['apple', 'intel', 'qualcomm', 'arm', 'imagination', 'img-tec', 'mali'];
const DISCRETE_VENDORS = ['nvidia', 'amd', 'ati'];
export const SMALL_GRID = 512;             // cells a side for low-power devices and saver (20 m cells over the same 10 km); chosen
export const FALLBACK_GRID = 256;          // cells a side if the first landscape cannot be allocated; chosen
export const UNKNOWN_FRAME_MS = 12;        // ms for a 1024 water step plus draw (the default steps) above which an adapter that does not say what it is drops to 512; chosen (Claude (hub))

export const POWER_MODES = {
  // speed: the clock's speed step a mode starts at (interface/clock.js; Claude (hub), stage 4 part 4):
  // 10 minutes of water a second at full power, 1 minute in balanced and saver. Saver's step cap went
  // from 6 to 8 so its 1 min/s is reached at its 30 frames/s (8 steps of 0.25 s).
  full:     { label: 'full',     fpsCap: 0,  batteryFpsCap: 0,  steps: null, governor: false, trees: true, speed: 'tenmin' },
  balanced: { label: 'balanced', fpsCap: 30, batteryFpsCap: 30, steps: null, governor: true,  trees: true, speed: 'min' },
  saver:    { label: 'saver',    fpsCap: 30, batteryFpsCap: 30, steps: 8,    governor: true,  trees: false, grid: SMALL_GRID, speed: 'min' },
};

// Largest power-of-two grid the limits allow.
export function gridFromLimits(limits) {
  const bytes = Math.min(limits?.maxBufferSize ?? 268435456, limits?.maxStorageBufferBindingSize ?? 134217728);
  return 2 ** Math.floor(Math.log2(Math.sqrt(bytes / BYTES_PER_CELL_LARGEST)));
}

export function isCompact() {
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  return coarse && Math.min(window.screen?.width ?? innerWidth, window.screen?.height ?? innerHeight, Math.max(innerWidth, innerHeight)) < COMPACT_SIDE_PX;
}

export function classifyDevice(adapterInfo, limits) {
  const vendor = String(adapterInfo?.vendor ?? '').toLowerCase(), arch = String(adapterInfo?.architecture ?? '').toLowerCase();
  const compact = isCompact();
  const discrete = DISCRETE_VENDORS.some((v) => vendor.includes(v));
  const integrated = INTEGRATED_VENDORS.some((v) => vendor.includes(v) || arch.includes(v)) || !!adapterInfo?.isFallbackAdapter;
  const unknown = !compact && !integrated && !discrete;
  const lowPower = compact || integrated;
  const reason = compact ? 'a touch screen under 900 px' : integrated ? `a built-in graphics adapter (${vendor || arch || 'fallback'})` : unknown ? 'a graphics adapter that does not say what it is (timed on its first frames)' : `a graphics card (${vendor})`;
  return { compact, lowPower, unknown, reason, limitGrid: gridFromLimits(limits), defaultPower: discrete && !compact ? 'full' : 'balanced' };
}

// The grid a new landscape may use at most, for this device and power mode.
export function gridCap(device, mode, override = null) {
  let cap = device.limitGrid;
  if (override) cap = Math.min(cap, override);
  else if (mode === 'saver' || (mode === 'balanced' && device.lowPower)) cap = Math.min(cap, SMALL_GRID);
  return cap;
}
