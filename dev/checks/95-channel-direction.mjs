// The channel's direction stays put (decision 113; model/channel.js, CHANNEL_DIR_MARGIN).
// 1. The rule, with flows set by hand on Doyles River at 512: a channel cell running east whose
//    south-east pipe sends out 1.4 times the east pipe's flow keeps running east; at 1.6 times it
//    turns south-east; a cell that sends out nothing keeps its direction.
// 2. Under steady base flow, from Doyles River's spun-up start at 512 with no rain, over HOURS hours
//    of the page's water (the field updated after each step of the water under the ground), read
//    every READ_S: a new landscape's directions start the steepest way down and some turn once to
//    where the water goes (reported); a channel that jumps about turns back to a direction it had.
//    The share of channel cells that turn back stays under MAX_FLIPPED.
export const name = 'the channel\'s direction: a margin before it turns, and steady under base flow';

const HOURS = 6;            // h of water watched; chosen
const READ_S = 600;         // s of water between readings of the field; chosen
const MAX_FLIPPED = 0.005;  // share of channel cells that may turn back to a direction they had; chosen (0.25 % with the margin from the relaxed start, 2026-12-04)

export async function run(page) {
  const r = await page.evaluate(async ({ HOURS, READ_S }) => {
    const w = window.watershed, C = w.constants, keep = w.state.gridCap, q = w.renderer.backend.device.queue, out = {};
    try {
      w.state.gridCap = 512;
      // 1. The rule.
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: false });
      const N = w.terrain.size, W = w.water, ch = w.channel;
      W.reset();
      if (W.cur !== 0) throw new Error('the flows are not in the first buffer after a reset');
      const { PIPES } = await import('/model/pipes.js');
      const E = PIPES.findIndex((p) => p.ox === 1 && p.oy === 0), SE = PIPES.findIndex((p) => p.ox === 1 && p.oy === 1);
      const at = (k, p) => 8 * k + (p.buf === 'A' ? 0 : 4) + 'xyzw'.indexOf(p.c);
      const y0 = N / 2, cells = [0, 1, 2].map((n) => y0 * N + 100 + 30 * n), Q = 1e-2;
      const fl = W.flux.value.array; fl.fill(0);
      const fd = ch.field.value.array; fd.fill(0);
      [[Q, 1.4 * Q], [Q, 1.6 * Q], [0, 0]].forEach(([e, se], n) => { const k = cells[n]; fl[at(k, PIPES[E])] = e; fl[at(k, PIPES[SE])] = se; fd[4 * k] = Q; fd[4 * k + 1] = 2 * E + 1; });
      W.flux.value.needsUpdate = true; ch.field.value.needsUpdate = true;
      ch.afterLayerStep(C.SUB_STEP_S); await q.onSubmittedWorkDone();
      const f = await ch.readField();
      out.rule = cells.map((k) => f.dir[k]); out.E = E; out.SE = SE;
      // 2. Steady base flow.
      await w.newLandscape({ kind: 'scene', scene: 'scenes/rivanna-doyles/scene.json', spun: true });
      w.erosion.setEnabled(false); w.water.setRain({ on: false });
      const per = Math.round(C.SUB_STEP_S / w.water.dt), every = Math.round(READ_S / C.SUB_STEP_S);
      let prev = await ch.readField();
      const n = prev.on.length, turns = new Uint16Array(n), flips = new Uint8Array(n), had = new Int16Array(n).fill(-1);
      for (let u = 1; u <= HOURS * 3600 / C.SUB_STEP_S; u++) {
        w.water.step(per); w.ecology.afterWater(per * w.water.dt, 0); w.subsurface.afterWater(per * w.water.dt);
        if (u % 4 === 0) await q.onSubmittedWorkDone();
        if (u % every) continue;
        const g = await ch.readField();
        for (let k = 0; k < n; k++) if (g.on[k] && prev.on[k] && g.dir[k] !== prev.dir[k]) { turns[k]++; if (had[k] === g.dir[k]) flips[k] = 1; had[k] = prev.dir[k]; }
        prev = g;
      }
      let on = 0, once = 0, more = 0, flipped = 0;
      for (let k = 0; k < n; k++) { if (prev.on[k]) on++; if (turns[k] === 1) once++; if (turns[k] > 1) more++; flipped += flips[k]; }
      out.steady = { spun: !!w.spun, on, once, more, flipped };
      out.updates = Math.round(ch.time / C.SUB_STEP_S);
      return out;
    } finally {
      w.state.gridCap = keep;
      await w.newLandscape({ kind: 'generated', seed: C.DEFAULT_SEED });
    }
  }, { HOURS, READ_S });
  const [a, b, c] = r.rule;
  if (a !== r.E) throw new Error(`a cell running east with its south-east pipe at 1.4 times the east's turned to ${a} (east is ${r.E})`);
  if (b !== r.SE) throw new Error(`a cell running east with its south-east pipe at 1.6 times the east's ran ${b}, not south-east (${r.SE})`);
  if (c !== r.E) throw new Error(`a cell that sends out nothing turned from east to ${c}`);
  const st = r.steady;
  if (!(st.on > 0)) throw new Error('no channel cells to watch');
  if (!(r.updates > 0)) throw new Error('the field was never updated: nothing judged');
  if (!st.spun) throw new Error('Doyles River did not open on its spun-up state');
  if (st.flipped / st.on > MAX_FLIPPED) throw new Error(`under steady base flow ${st.flipped} of ${st.on} channel cells (${(st.flipped / st.on * 100).toFixed(2)} %) turned back to a direction they had, over ${MAX_FLIPPED * 100} %`);
  return {
    rule: 'at 1.4 times the old direction\'s flow the channel keeps its way, at 1.6 it turns, with no flow it keeps',
    steady: `${HOURS} h of base flow, ${r.updates} updates of the field, ${st.on} channel cells: ${st.once} turned once (from the steepest way down to where the water goes), ${st.more} more than once, ${st.flipped} (${(st.flipped / st.on * 100).toFixed(2)} %) turned back`,
  };
}
