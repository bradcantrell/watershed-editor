// The spun-up states' key covers what a state depends on (decision 140; model/spunKey.js). In Node, from
// the sources, cheaply: every constant named in the code the spin runs (the water, the channels, the
// ground's water, the plants, and the long-term mode for its routing) is in the key, or in NOT_THE_SPINS
// below with the reason it cannot change a state. A new constant there fails until it is put in one
// of the two. It does not see a constant used through another file, nor a change of the code itself.
// 1. every constant of those files is in the key or in the list, and none is in both;
// 2. what the key leaves out by name still exists and is used nowhere in the water, the channels or the
//    ground's water;
// 3. another value of any constant in the key gives another key, and one of a constant left out the same;
// 4. every state shipped has this key;
// 5. interception and the soil's law (decision 150) are left out while both are off, and with either on every
//    constant of theirs is in and changes the key.
import fs from 'node:fs';
import * as C from '../../model/constants.js';
import { spunKeyNames, spunKeyOf, SPUN_KEY_ALSO, SPUN_KEY_LEFT_OUT, SPUN_KEY_WATER_USE } from '../../model/spunKey.js';
export const name = "the spun-up states' key covers every constant the spin uses";

const ROOT = new URL('../../', import.meta.url);
const FILES = ['water', 'channel', 'subsurface', 'ecology', 'longterm'];
const NOT_THE_SPINS = {
  'sizes of buffers and batches, not of anything in the water': ['WORKGROUP_SIZE', 'GAUGE_PARTS', 'SUM_PARTS', 'LEDGER_FLUSH_STEPS'],
  'units': ['SECONDS_PER_YEAR', 'M2_PER_MI2'],
  'off in the spin: no rain, no spring, no brush': ['RAIN_DEFAULT_MM_PER_H', 'SPRING_DEFAULT_M3_PER_S', 'BRUSH_MAX_STEP_S'],
  'the storm erosion, off in the spin (the last in the flux kernel that also writes the shear, which only the erosion runs: decision 141)': ['ECO_TAUC_PA', 'CRITICAL_SHEAR_PA', 'EROSION_MIN_DEPTH_M'],
  'what the storm erosion does on paved ground and in open water (decision 145); the plants do not read it': ['PAVED_SHARE', 'OPEN_WATER_CLASS'],
  'what the plants grow by (open item 73): no plant year passes in the spin, and a day of it gives the same water bit for bit with the slow mean on': ['ECO_LASTING', 'ECO_LASTING_DAYS'],
  'rain splash, and the share of open water that evaporates, which the spin has none of': ['SPLASH_CC', 'SPLASH_GC', 'SPLASH_PH_M'],
  'divided out again: the routing carries runoff x area, and what reads it divides by the runoff': ['ANNUAL_RAINFALL_DEFAULT_MM'],
  "the long-term mode's erosion and soil, which the spin does not run (LongTerm.route alone)": ['ECO_LT_KSED_MULT', 'LT_COLD_FILL_SWEEPS_PER_CELL', 'LT_COURANT', 'LT_DT_MAX_YEARS', 'LT_DT_YEARS', 'LT_FLOODED_M', 'LT_F_F', 'LT_H_STAR', 'LT_K_BR', 'LT_K_SED', 'LT_M', 'LT_N', 'LT_PHI', 'LT_THICKNESS_LIMIT_M', 'LT_UPLIFT_M_PER_YR', 'LT_V_S', 'LT_WARM_SWEEPS_PER_CELL', 'SOIL_PRODUCTION_DEPTH_M', 'SOIL_PRODUCTION_MAX_M_PER_YR'],
};

export async function run() {
  const inKey = new Set(spunKeyNames(C)), excused = new Set(Object.values(NOT_THE_SPINS).flat()), used = new Map();
  for (const f of FILES) {
    const src = fs.readFileSync(new URL(`model/${f}.js`, ROOT), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    const names = [...[...src.matchAll(/\bC\.([A-Z][A-Z0-9_]*)\b/g)].map((m) => m[1]), ...[...src.matchAll(/\{([^{}]*)\}\s*=\s*C\s*;/g)].flatMap((m) => m[1].match(/\b[A-Z][A-Z0-9_]+\b/g) ?? [])], before = used.size;
    for (const k of names) { if (!(k in C)) throw new Error(`model/${f}.js names C.${k}, which model/constants.js does not have`); used.set(k, [...(used.get(k) ?? []), f]); }
    if (names.length < 5 || (used.size === before)) throw new Error(`model/${f}.js: only ${names.length} constants found; the check no longer reads it`);
  }
  const idle = !C.ECO_INTERCEPTION && C.ECO_SOIL_LAW === 'bucket' ? SPUN_KEY_WATER_USE : [];
  for (const k of SPUN_KEY_WATER_USE) if (!used.has(k)) throw new Error(`${k} is on the list of interception and the soil's law and no longer in the code`);
  const missing = [...used.keys()].filter((k) => !inKey.has(k) && !excused.has(k) && !idle.includes(k));
  if (missing.length) throw new Error(`used by the spin's code and neither in the key nor excused here: ${missing.map((k) => `${k} (${[...new Set(used.get(k))].join(', ')})`).join('; ')}`);
  const both = [...excused].filter((k) => inKey.has(k)), gone = [...excused, ...SPUN_KEY_ALSO, ...SPUN_KEY_LEFT_OUT].filter((k) => !used.has(k));
  if (both.length || gone.length) throw new Error(`in the key and excused: ${both.join(', ') || 'none'}; named by the lists and no longer in the code: ${gone.join(', ') || 'none'}`);
  for (const k of SPUN_KEY_LEFT_OUT) if (inKey.has(k) || used.get(k).some((f) => ['water', 'channel', 'subsurface'].includes(f))) throw new Error(`${k} is left out of the key but ${inKey.has(k) ? 'is in it' : `is used in ${used.get(k).join(', ')}`}`);
  const key = spunKeyOf(C), other = (v) => (Array.isArray(v) ? [...v, 1] : typeof v === 'number' ? v * 1.5 + 1 : typeof v === 'boolean' ? !v : `${JSON.stringify(v)} other`);
  for (const k of inKey) if (spunKeyOf({ ...C, [k]: other(C[k]) }) === key) throw new Error(`another value of ${k} gives the same key`);
  for (const k of SPUN_KEY_LEFT_OUT) if (spunKeyOf({ ...C, [k]: other(C[k]) }) !== key) throw new Error(`${k} is left out, but another value of it gives another key`);
  for (const on of [{ ...C, ECO_INTERCEPTION: true }, { ...C, ECO_SOIL_LAW: 'fao' }]) {
    const k0 = spunKeyOf(on);
    if (!C.ECO_INTERCEPTION && C.ECO_SOIL_LAW === 'bucket' && k0 === key) throw new Error('interception or the soil law switched on gives the same key: old states would pass for new ones');
    for (const k of SPUN_KEY_WATER_USE.filter((n) => n !== 'ECO_INTERCEPTION' && n !== 'ECO_SOIL_LAW')) if (spunKeyOf({ ...on, [k]: typeof on[k] === 'object' && !Array.isArray(on[k]) ? { ...on[k], more: 1 } : other(on[k]) }) === k0) throw new Error(`with the switches on, another value of ${k} gives the same key`);
  }
  let states = 0; const stale = [];
  for (const d of fs.readdirSync(new URL('scenes/', ROOT))) {
    const f = new URL(`scenes/${d}/scene.json`, ROOT); if (!fs.existsSync(f)) continue;
    for (const [n, e] of Object.entries(JSON.parse(fs.readFileSync(f, 'utf8')).spun ?? {})) { states++; if (e.key !== key) stale.push(`${d} at ${n} (${e.key})`); }
  }
  if (states < 6) throw new Error(`only ${states} spun-up states found`);
  if (stale.length) throw new Error(`the key is ${key}; stale: ${stale.join(', ')}`);
  return { key: `${key}: ${inKey.size} constants, ${used.size} used by the spin's code, ${excused.size} of them excused; ${states} states have it` };
}
