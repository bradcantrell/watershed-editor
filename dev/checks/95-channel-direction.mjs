// The channel's way down is the river's topology, not the flow (decision 134; model/channel.js).
// 1. The rule, on Doyles River at 512 from its relaxed start: every cell's way down is the pipe the
//    long-term routing sends the most down (its weights), or where it sends nothing on the ground's
//    steepest passable way. Flows set by hand that send a channel cell's water out of another pipe
//    do not turn it.
// 2. Under steady base flow, from Doyles River's spun-up start at 512 with no rain, over HOURS hours
//    of the page's water (the field updated after each step of the water under the ground), read
//    every READ_S: no channel cell's way down changes (the routing does not, so neither does it).
export const name = 'the channel\'s way down: the routing\'s, not the flow\'s, and steady under base flow';

const HOURS = 3;            // h of water watched; chosen
const READ_S = 600;         // s of water between readings of the field; chosen

export async function run(page) {
  const r = await page.evaluate(async ({ HOURS, READ_S }) => {
    const w = window.watershed, C = w.constants, keep = w.state.gridCap, q = w.renderer.backend.device.queue, out = {};
    try {
      w.state.gridCap = 512;
      // 1. The rule.
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: false });
      const N = w.terrain.size, W = w.water, ch = w.channel, { PIPES } = await import('/model/pipes.js');
      const lw = new Float32Array(await w.renderer.getArrayBufferAsync(w.longTerm.weights.value));
      const at = (k, p) => 8 * k + (PIPES[p].buf === 'A' ? 0 : 4) + 'xyzw'.indexOf(PIPES[p].c);
      const f0 = await ch.readField();
      let routed = 0, routedRight = 0, unrouted = 0;
      for (let k = 0; k < N * N; k++) {
        let best = 0, p0 = -1; for (let p = 0; p < 8; p++) if (lw[at(k, p)] > best) { best = lw[at(k, p)]; p0 = p; }
        if (p0 >= 0) { routed++; if (f0.dir[k] === p0) routedRight++; } else unrouted++;
      }
      out.routed = { routed, routedRight, unrouted };
      // Flows by hand: every channel cell sends all its water out of the pipe after its way down.
      W.reset();
      if (W.cur !== 0) throw new Error('the flows are not in the first buffer after a reset');
      const fl = W.flux.value.array; fl.fill(0);
      let set = 0;
      for (let k = 0; k < N * N; k++) if (f0.on[k]) { fl[at(k, (f0.dir[k] + 1) % 8)] = 1e-2; set++; }
      W.flux.value.needsUpdate = true;
      ch.afterLayerStep(C.SUB_STEP_S); await q.onSubmittedWorkDone();
      const f1 = await ch.readField();
      let turned = 0; for (let k = 0; k < N * N; k++) if (f0.on[k] && f1.dir[k] !== f0.dir[k]) turned++;
      out.byHand = { set, turned };
      // 2. Steady base flow.
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: true });
      w.erosion.setEnabled(false); w.water.setRain({ on: false });
      const per = Math.round(C.SUB_STEP_S / w.water.dt), every = Math.round(READ_S / C.SUB_STEP_S);
      const first = await ch.readField(), n = first.on.length;
      let turns = 0, reads = 0, on = 0;
      for (let u = 1; u <= HOURS * 3600 / C.SUB_STEP_S; u++) {
        w.water.step(per); w.ecology.afterWater(per * w.water.dt, 0); w.subsurface.afterWater(per * w.water.dt);
        if (u % 4 === 0) await q.onSubmittedWorkDone();
        if (u % every) continue;
        const g = await ch.readField(); reads++;
        for (let k = 0; k < n; k++) if (g.on[k] && first.on[k] && g.dir[k] !== first.dir[k]) turns++;
      }
      for (let k = 0; k < n; k++) on += first.on[k];
      out.steady = { spun: !!w.spun, on, turns, reads };
      out.updates = Math.round(ch.time / C.SUB_STEP_S);
      return out;
    } finally {
      w.state.gridCap = keep;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { HOURS, READ_S });
  const { routed, routedRight, unrouted } = r.routed;
  if (!(routed > 0)) throw new Error('the long-term routing sends nothing anywhere: the rule is not tested');
  if (routedRight !== routed) throw new Error(`${routed - routedRight} of ${routed} routed cells' way down is not the pipe the routing sends the most down`);
  if (!(r.byHand.set > 0)) throw new Error('no channel cells to set flows on');
  if (r.byHand.turned) throw new Error(`${r.byHand.turned} of ${r.byHand.set} channel cells turned to where flows set by hand sent their water`);
  const st = r.steady;
  if (!st.spun) throw new Error('Doyles River did not open on its spun-up state');
  if (!(st.on > 0) || !(st.reads > 0) || !(r.updates > 0)) throw new Error(`nothing judged under base flow (${st.on} channel cells, ${st.reads} readings, ${r.updates} updates)`);
  if (st.turns) throw new Error(`under steady base flow channel cells turned their way down ${st.turns} times`);
  return {
    rule: `${routed} cells routed, every way down the routing's; ${unrouted} the routing sends nothing on (the ground's steepest way); flows set by hand out of another pipe at ${r.byHand.set} channel cells turned none`,
    steady: `${HOURS} h of base flow, ${r.updates} updates of the field, ${st.reads} readings, ${st.on} channel cells: no way down changed`,
  };
}
