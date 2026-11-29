// The GPU picker finds where a ray meets the ground: straight down onto a
// slab, at a slant onto hills (the hit lies on the ray and on the surface),
// and reports no hit for a ray into the sky.
export const name = 'pointer picking on the GPU';

export async function run(page) {
  return await page.evaluate(async () => {
    const { fail, sampleHeight, pickDown } = await import('/dev/lib/helpers.js');
    const w = window.watershed, t = w.terrain, v = w.view;
    const V3 = t.u.rayOrigin.value.constructor;
    const out = {};

    t.makeFlat();
    const p = await pickDown(t, 2500, 7300);
    if (!p.hit) fail('straight-down ray onto the slab found nothing');
    const e1 = Math.max(Math.abs(p.x - 2500), Math.abs(p.y - 100), Math.abs(p.z - 7300));
    if (e1 > 0.01) fail(`straight-down pick off by ${e1} m: ${JSON.stringify(p)}`);
    out.slabError_m = e1;

    await t.generate(3);
    const h = await t.readHeights();
    let worstSurface = 0, worstRay = 0, n = 0;
    for (const [nx, ny] of [[0, 0], [0.3, -0.2], [-0.5, 0.1], [0.7, -0.6], [-0.2, -0.7]]) {
      const ray = v.rayFromNdc({ x: nx, y: ny });
      t.pickRay(ray.origin, ray.direction);
      const q = await t.readPick();
      if (!q.hit) fail(`slanted ray at screen (${nx}, ${ny}) found nothing`);
      // Distance from the hit to the ray line, and from the hit to the surface.
      const d = ray.direction, o = ray.origin;
      const rel = new V3(q.x - o.x, q.y - o.y, q.z - o.z);
      const off = rel.clone().sub(d.clone().multiplyScalar(rel.dot(d))).length();
      const surf = Math.abs(q.y - sampleHeight(h, t.size, t.cellSize, q.x, q.z));
      worstRay = Math.max(worstRay, off); worstSurface = Math.max(worstSurface, surf); n++;
    }
    if (worstSurface > 0.01) fail(`slanted pick is ${worstSurface} m off the surface`);
    if (worstRay > 0.05) fail(`slanted pick is ${worstRay} m off the ray`);
    out.slantedRays = n;
    out.worstOffSurface_m = +worstSurface.toExponential(2);
    out.worstOffRay_m = +worstRay.toExponential(2);

    t.pickRay(new V3(5000, 3000, 5000), new V3(0.2, 1, 0.1));
    const sky = await t.readPick();
    if (sky.hit) fail(`ray into the sky reported a hit at ${JSON.stringify(sky)}`);

    await t.generate(w.constants.DEFAULT_SEED);
    return out;
  });
}
