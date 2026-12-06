// The whole water cycle is conserved with the water under the ground coupled in (decision 81). On
// the generated hills with plants acting, from the ground's steady state, a storm of RAIN_MM_PER_H
// for STORM_S and then DRY_S without: the rain that fell (worked out exactly) equals the change in
// the water on the land, in the soil buckets and under the ground (the fall in its deficits), plus
// what plants gave back to the air, what evaporated from the surface, what is between models at
// the end, and what left through the edges over and under the ground. And the hand-offs agree:
// what the buckets drained is what the ground took in as recharge (less what is still pending),
// and what came out of the ground is what the surface water took in besides the rain.
// Run twice: as the page runs today, and with the groundwater zone under the layer (decision 123),
// where the ground's change is both stores' and what the layer drained down (eq. 5) is what the zone
// took in.
export const name = 'the whole water cycle is conserved, over and under the ground';

const RAIN_MM_PER_H = 20, STORM_S = 1800, DRY_S = 2 * 3600;   // chosen
const BATCH = 400;          // water steps between the bucket's and the ground's updates (100 s); chosen
const TOLERANCE = 3e-5;     // relative to the rain, the whole balance; chosen (measured 8.5e-6: the soil buckets are float32, about 0.15 m, updated each batch without compensation, as their kernel is at WebGPU's 8 storage buffers)
const HANDOFF_TOL = 1e-6;   // relative to the rain, the hand-offs between models; chosen

export async function run(page) {
  const out = {};
  for (const zone of [false, true]) {
    const r = await one(page, zone);
    for (const [k, v] of Object.entries(r)) out[(zone ? 'zone ' : '') + k] = v;
  }
  return out;
}

async function one(page, zoneOn) {
  return await page.evaluate(async (P) => {
    const { fail } = await import('/dev/lib/helpers.js');
    const W = await import('/dev/lib/water-helpers.js');
    const w = window.watershed, C = w.constants;
    w.setGroundwater(P.zoneOn);
    try {
    await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    const t = w.terrain, water = w.water, eco = w.ecology, sub = w.subsurface, A = t.cellSize ** 2, n = t.cellCount;
    const Z = sub.below;
    if (P.zoneOn !== !!Z) fail(`the groundwater zone is ${Z ? 'built' : 'not built'} with the switch ${P.zoneOn ? 'on' : 'off'}`);
    const dev = w.renderer.backend.device;
    W.quiet(water);
    eco.setFeedbacks(true);
    water.setInfiltration(C.INFILTRATION_DEFAULT_MM_PER_H);
    water.setEvaporation(C.EVAPORATION_DEFAULT_MM_PER_DAY);
    eco.reset(); await eco.refreshWetness(); eco.start();
    sub.startSteady(eco.env);
    const sum = (a, k = 1, c = 0) => { let s = 0; for (let i = c; i < a.length; i += k) s += a[i]; return s; };
    const [b0, d0, z0] = await Promise.all([eco.readBucket(), sub.readDeficit(), Z ? Z.readDeficit() : null]);
    const bucket0 = sum(b0, 2), deficit0 = sum(d0) + (z0 ? sum(z0) : 0);
    let steps = 0;
    const runFor = async (seconds) => {
      for (let s = 0; s < seconds; s += P.BATCH * water.dt) {
        water.step(P.BATCH); eco.afterWater(P.BATCH * water.dt, 0); sub.afterWater(P.BATCH * water.dt); steps += P.BATCH;
        await dev.queue.onSubmittedWorkDone();
      }
    };
    water.setRain({ on: true, mmPerH: P.RAIN_MM_PER_H });
    await runFor(P.STORM_S);
    const stormSteps = steps;
    water.setRain({ on: false });
    await runFor(P.DRY_S);
    const r = await water.readout();
    const [surf, b1, d1, el, sl, wl, pend] = await Promise.all([water.readDepthExact(), eco.readBucket(), sub.readDeficit(), eco.readLedger(), sub.readLedger(), water.readLedger(), sub.readPending()]);
    const u = await sub.readout();
    const [zd1, zl, zp] = Z ? await Promise.all([Z.readDeficit(), Z.readLedger(), Z.readPending()]) : [null, null, null];
    W.restore(w);
    const rain = P.RAIN_MM_PER_H * 1e-3 / 3600 * stormSteps * water.dt * n;   // m over a cell, summed
    const onLand = sum(surf), dBucket = sum(b1, 2) - bucket0, dGround = deficit0 - sum(d1) - (zd1 ? sum(zd1) : 0);
    const et = sum(el, 4, 1), drained = sum(el, 4, 2), evap = sum(wl, 4, 2), outOver = sum(wl, 4, 3), inOver = sum(wl, 4, 0), soaked = sum(wl, 4, 1);
    const recharged = sum(sl, 4, 0), leakedDown = sum(sl, 4, 2);
    // With the zone: what the layer leaked went to the zone (pend.w pending), so it leaves the model
    // only through the zone; the zone's own seepage and outflow under the edges join the layer's.
    const zRech = zl ? sum(zl, 4, 0) : 0, zRet = zl ? sum(zl, 4, 1) : 0, zLeak = zl ? sum(zl, 4, 2) : 0, zOut = zl ? sum(zl, 4, 3) : 0;
    const pendW = Z ? sum(pend, 4, 3) : 0, zPendX = zp ? sum(zp, 4, 1) : 0;
    const returned = sum(sl, 4, 1) + zRet, leaked = Z ? zLeak : leakedDown, outUnder = sum(sl, 4, 3) + zOut;
    const pendR = sum(pend, 4, 0) + pendW, pendX = sum(pend, 4, 1) + zPendX;
    if (Z) {
      if (!(leakedDown > 0)) fail(`the layer drained nothing down to the groundwater zone`);
      const handDown = (leakedDown - zRech - pendW) / rain;
      if (Math.abs(handDown) > P.HANDOFF_TOL) fail(`the layer drained ${(leakedDown * A).toFixed(0)} m3 down but the zone took in ${(zRech * A).toFixed(0)} m3 (+ ${(pendW * A).toFixed(0)} pending)`);
    }
    if (!(returned > 0) || !(outUnder >= 0) || !(drained > 0)) fail(`a path did nothing (drained ${drained}, recharged ${recharged}, came out ${returned})`);
    const resid = (rain - (onLand + dBucket + dGround + et + evap + outOver + outUnder + leaked + pendR + pendX)) / rain;
    const handRecharge = (drained - recharged - pendR) / rain, handReturn = (inOver - rain - returned + pendX) / rain;
    if (Math.abs(handRecharge) > P.HANDOFF_TOL) fail(`the buckets drained ${(drained * A).toFixed(0)} m3 but the ground took in ${(recharged * A).toFixed(0)} m3 (+ ${(pendR * A).toFixed(0)} pending)`);
    if (Math.abs(handReturn) > P.HANDOFF_TOL) fail(`the surface took in ${((inOver - rain) * A).toFixed(0)} m3 besides the rain, but ${(returned * A).toFixed(0)} m3 came out of the ground (${(pendX * A).toFixed(0)} pending)`);
    if (Math.abs(resid) > P.TOLERANCE) fail(`the whole balance is off by ${resid.toExponential(2)} of the rain`);
    const m3 = (v) => Math.round(v * A).toLocaleString();
    return {
      m3: `rain ${m3(rain)}: on the land ${m3(onLand)}, buckets ${m3(dBucket)}, under the ground ${m3(dGround)}, plants to the air ${m3(et)}, evaporated ${m3(evap)}, out over the ground ${m3(outOver)}, out under ${m3(outUnder)}; soaked in ${m3(soaked)}, drained ${m3(drained)}, came out of the ground ${m3(returned)}`,
      afterTheStorm: `${(P.DRY_S / 3600).toFixed(0)} h after the rain: ${r.discharge.total.toFixed(2)} m3/s out at the edges; readout ${Math.round(u.returned).toLocaleString()} m3 come out of the ground`,
      residual: `${resid.toExponential(2)} of the rain (hand-offs ${handRecharge.toExponential(1)}, ${handReturn.toExponential(1)})`,
      ...(Z ? { down: `drained down to the zone ${m3(leakedDown)}, the zone took in ${m3(zRech)}; came out of the zone ${m3(zRet)}, out under the edges from it ${m3(zOut)}` } : {}),
    };
    } finally {
      w.setGroundwater(C.GROUNDWATER_ON);
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { RAIN_MM_PER_H, STORM_S, DRY_S, BATCH, TOLERANCE, HANDOFF_TOL, zoneOn });
}
