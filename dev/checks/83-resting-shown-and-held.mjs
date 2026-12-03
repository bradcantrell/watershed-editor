// Resting is shown, and a press of "running" keeps the page running (decision 99; 2026-12-02,
// Brad: "it runs to 1:04 and then stops, the running button is on").
// 1. "Rest when settled" is on by default for balanced and saver, off for full.
// 2. With it on, a settled dry page rests, the running button reads "resting" and the numbers say
//    the land is dry.
// 3. Space while resting runs it, and it does not rest again for HOLD_MS of screen time with no
//    rain, though nothing changes.
// 4. Space again pauses; the running button runs and holds again; a hidden tab and a new
//    landscape each let it rest again.
// 5. With the setting off, a settled page does not rest.
// The page runs its own loop here, with the ground stilled (a deep deficit) so it settles as 'dry'.
export const name = 'resting is shown, and pressing running keeps it running';

const HOLD_MS = 60000;         // ms of screen time after a press with no rest; chosen (the hub's 60 s)
const REST_WAIT_MS = 30000;    // ms for a stilled, drained page to rest; chosen (about 1 s here)
const OFF_WAIT_MS = 10000;     // ms a page with resting off is watched; chosen

export async function run(page) {
  const ev = (f, a) => page.evaluate(f, a);
  // 1. Defaults.
  const defaults = await ev(() => {
    const w = window.watershed, s = w.state, keep = s.power, out = {};
    for (const p of ['full', 'balanced', 'saver']) { s.power = p; out[p] = w.restWhenSettled(); }
    s.power = keep;
    return out;
  });
  if (defaults.full !== false || defaults.balanced !== true || defaults.saver !== true) throw new Error(`rest when settled by default: ${JSON.stringify(defaults)} (want off for full, on for balanced and saver)`);

  const look = () => ev(() => {
    const w = window.watershed, b = document.querySelector('[data-group="waterRun"] [data-value="run"]');
    return { asleep: w.state.sim.asleep, by: w.state.sim.restedBy, keep: w.state.keepRunning, running: w.state.waterRunning, label: b.textContent, hud: document.getElementById('hud')?.textContent ?? document.body.textContent };
  });
  const waitFor = async (want, ms, what) => {
    const t0 = Date.now();
    for (;;) { const s = await look(); if (want(s)) return s; if (Date.now() - t0 > ms) throw new Error(`${what} (after ${ms / 1000} s: ${JSON.stringify({ ...s, hud: undefined })})`); await page.waitForTimeout(200); }
  };
  try {
    await ev(() => { const w = window.watershed; w.setRestWhenSettled(true); w.subsurface.reset(1); w.setRain(false); w.water.reset(); w.resume(); w.wakeSim(); });
    // 2. Rests, and says so.
    const r = await waitFor((s) => s.asleep, REST_WAIT_MS, 'the stilled, drained page did not rest');
    if (r.label !== 'resting') throw new Error(`resting, the running button reads "${r.label}", not "resting"`);
    if (r.by === 'dry' && !r.hud.includes('the land is dry')) throw new Error('resting on dry land, the numbers do not say the land is dry');

    // 3. Space runs it and holds it.
    await page.keyboard.press('Space');
    const s1 = await look();
    if (s1.asleep || !s1.keep || !s1.running) throw new Error(`space while resting did not run and hold it (${JSON.stringify({ ...s1, hud: undefined })})`);
    if (s1.label !== 'running') throw new Error(`running again, the button reads "${s1.label}"`);
    const t0 = Date.now();
    while (Date.now() - t0 < HOLD_MS) {
      await page.waitForTimeout(1000);
      const s = await look();
      if (s.asleep) throw new Error(`after a press of space the page rested again ${((Date.now() - t0) / 1000).toFixed(0)} s later`);
    }

    // 4. Space pauses; the running button holds; a hidden tab and a new landscape release.
    await page.keyboard.press('Space');
    const p = await look();
    if (p.running || p.keep) throw new Error(`space while running did not pause (${JSON.stringify({ ...p, hud: undefined })})`);
    await page.click('[data-group="waterRun"] [data-value="run"]');
    if (!(await look()).keep) throw new Error('pressing running did not keep it running');
    await ev(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    if ((await look()).keep) throw new Error('a hidden tab did not let the page rest again');
    await waitFor((s) => s.asleep, REST_WAIT_MS, 'after the tab came back the page did not rest');
    await page.click('[data-group="waterRun"] [data-value="run"]');
    await ev(async () => { const w = window.watershed; await w.newLandscape({ kind: 'generated', seed: w.constants.DEFAULT_SEED }); w.subsurface.reset(1); w.water.reset(); w.wakeSim(); });
    if ((await look()).keep) throw new Error('a new landscape did not let the page rest again');

    // 5. Resting off: no rest.
    await ev(() => { const w = window.watershed; w.setRestWhenSettled(false); w.wakeSim(); });
    await page.waitForTimeout(OFF_WAIT_MS);
    if ((await look()).asleep) throw new Error('with "rest when settled" off the page rested');
    return { defaults: 'on for balanced and saver, off for full', rested: `by '${r.by}', the button read "resting"`, held: `${HOLD_MS / 1000} s after space with no rest`, released: 'by a pause, a hidden tab and a new landscape' };
  } finally {
    await ev(() => { const w = window.watershed; w.pause(); w.setRestWhenSettled(null); w.state.keepRunning = false; w.water.reset(); w.subsurface.startSteady(w.ecology.env); });
  }
}
