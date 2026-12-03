// Writes a scene's compact grids for the web (interface/compact.js): heights.f32.z from
// heights.f32 (lossless) and landcover.u8.z from landcover.u8, checks that they decode bit for bit,
// and points scene.json at them. Run after tools/rivanna_scenes.py, rivanna_overview.py or
// rivanna_nlcd.py rebuild a scene:  node tools/compact_scene.mjs rivanna-moormans [more names]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { heightsToPlanes, planesToHeights, HEIGHTS_ENCODING, BYTES_ENCODING } from '../interface/compact.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BYTES = 25e6;   // bytes a file may have; chosen (half GitHub's 50 MB warning)
const names = process.argv.slice(2);
if (!names.length) { console.error('usage: node tools/compact_scene.mjs <scene name> ...'); process.exit(1); }
for (const name of names) {
  const dir = path.join(ROOT, 'scenes', name), metaFile = path.join(dir, 'scene.json');
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')), n = meta.size;
  const raw = fs.readFileSync(path.join(dir, 'heights.f32'));
  const h = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  if (h.length !== n * n) throw new Error(`${name}: ${h.length} heights for a ${n} grid`);
  const z = zlib.deflateRawSync(heightsToPlanes(h, n), { level: 9 });
  const back = planesToHeights(new Uint8Array(zlib.inflateRawSync(z)), n);
  if (Buffer.compare(Buffer.from(back.buffer), raw) !== 0) throw new Error(`${name}: the heights do not decode bit for bit`);
  if (z.length > MAX_BYTES) throw new Error(`${name}: heights.f32.z is ${z.length} bytes (at most ${MAX_BYTES})`);
  fs.writeFileSync(path.join(dir, 'heights.f32.z'), z);
  // scene.json is edited as text, so the rest of it stays as the Python tools wrote it.
  let text = fs.readFileSync(metaFile, 'utf8');
  const field = (re, to, what) => { if (!re.test(text)) throw new Error(`${name}: scene.json has no ${what} to point at the compact file`); text = text.replace(re, to); };
  // The SHA-256 of the float32 heights, so the page's decoding can be checked (check 82).
  const sha = crypto.createHash('sha256').update(raw).digest('hex');
  field(/"heights": "heights\.f32(\.z)?",(\s*"heightsEncoding": "[^"]*",)?(\s*"heightsSha256": "[^"]*",)?/, `"heights": "heights.f32.z",\n  "heightsEncoding": "${HEIGHTS_ENCODING}",\n  "heightsSha256": "${sha}",`, 'heights field');
  let lcBytes = null;
  if (meta.landcover) {
    const lc = fs.readFileSync(path.join(dir, 'landcover.u8'));
    if (lc.length !== n * n) throw new Error(`${name}: ${lc.length} land cover cells for a ${n} grid`);
    const lz = zlib.deflateRawSync(lc, { level: 9 });
    if (Buffer.compare(zlib.inflateRawSync(lz), lc) !== 0) throw new Error(`${name}: the land cover does not decode byte for byte`);
    fs.writeFileSync(path.join(dir, 'landcover.u8.z'), lz);
    field(/"file": "landcover\.u8(\.z)?",(\s*"encoding": "[^"]*",)?/, `"file": "landcover.u8.z",\n    "encoding": "${BYTES_ENCODING}",`, 'land cover file'); lcBytes = lz.length;
  }
  JSON.parse(text);   // still JSON
  fs.writeFileSync(metaFile, text);
  console.log(`${name}: heights ${(raw.length / 1e6).toFixed(1)} MB -> ${(z.length / 1e6).toFixed(2)} MB${lcBytes !== null ? `, land cover ${(n * n / 1e6).toFixed(1)} MB -> ${(lcBytes / 1e6).toFixed(2)} MB` : ''}, decoded bit for bit`);
}
