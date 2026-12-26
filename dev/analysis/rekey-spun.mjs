// Writes the spun-up states' key again after the key's rule changed, for states whose water does not
// depend on the change (decision 140: two constants left out, six taken in; model/spunKey.js). Only
// the key in scene.json changes; the state files are read to show that they do not.
// Refuses, for any state named, unless
//   1. its present key is the one the old rule gives for today's constants (a stale state stays stale);
//   2. the constants the new rule takes in had today's values at the commit that made it.
//
//   node dev/analysis/rekey-spun.mjs rivanna-doyles rivanna-moormans
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import { fileURLToPath, pathToFileURL } from 'node:url';
import * as C from '../../model/constants.js';
import { SPUN_KEY_PREFIXES, SPUN_KEY_ALSO, keyOf, spunKeyOf } from '../../model/spunKey.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const oldNames = Object.keys(C).filter((k) => SPUN_KEY_PREFIXES.some((p) => k.startsWith(p))).sort();   // the rule before decision 140: the families alone
const was = keyOf(oldNames, C), now = spunKeyOf(C);
const sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
// Only when called itself: the harness loads every file in this folder to look for page runs.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await rekey(process.argv.slice(2));

async function rekey(names) {
  if (!names.length) throw new Error('name the scenes');
  const todo = [];
  for (const name of names) {
    const dir = path.join(ROOT, 'scenes', name), file = path.join(dir, 'scene.json'), spun = JSON.parse(fs.readFileSync(file, 'utf8')).spun;
    if (!spun || !Object.keys(spun).length) throw new Error(`${name} has no spun-up states`);
    for (const [n, e] of Object.entries(spun)) {
      if (e.key !== was) throw new Error(`${name} at ${n}: its key is ${e.key}, the old rule gives ${was} for today's constants: stale, or done already. Nothing written`);
      if (!/^[0-9a-f]{7,40}$/.test(e.commit)) throw new Error(`${name} at ${n}: no commit to read its constants at. Nothing written`);
      const text = execFileSync('git', ['show', `${e.commit}:model/constants.js`], { cwd: ROOT, encoding: 'utf8' });
      const then = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
      for (const k of SPUN_KEY_ALSO) if (then[k] === undefined || JSON.stringify(then[k]) !== JSON.stringify(C[k])) throw new Error(`${name} at ${n}: ${k} was ${JSON.stringify(then[k])} at ${e.commit}, now ${JSON.stringify(C[k])}. Nothing written`);
    }
    todo.push({ name, dir, file, spun });
  }
  for (const { name, dir, file, spun } of todo) {
    const files = Object.values(spun).map((e) => path.join(dir, e.file)), before = files.map(sha), text = fs.readFileSync(file, 'utf8');
    const parts = text.split(`"key":"${was}"`);
    if (parts.length !== files.length + 1) throw new Error(`${name}: ${parts.length - 1} keys in scene.json for ${files.length} states`);
    fs.writeFileSync(file, parts.join(`"key":"${now}"`));
    files.forEach((f, q) => { const h = sha(f); if (h !== before[q]) throw new Error(`${f} changed`); console.log(`${name} ${path.basename(f)}: key ${was} to ${now}, sha256 ${h} before and after`); });
  }
}
