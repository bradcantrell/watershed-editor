// A graphics card error that nothing caught is written to the console with a clear prefix, kept
// in window.watershedGpuErrors, and said once in the page (added 2026-12-02, so that a report from
// another machine says what failed). The error here is a buffer asked for as both mappable for reading and storage, which
// WebGPU rejects as a validation error.
export const name = 'a graphics card error is logged and shown';
export const expectedConsoleErrors = /^console error: watershed GPU error 1 \(GPUValidationError\)/;   // the one this check makes

export async function run(page) {
  const logged = [];
  const onConsole = (m) => { if (m.type() === 'error' && m.text().startsWith('watershed GPU error')) logged.push(m.text()); };
  page.on('console', onConsole);
  try {
    const r = await page.evaluate(async () => {
      if (!Array.isArray(window.watershedGpuErrors)) return { missing: true };
      const before = window.watershedGpuErrors.length;
      const d = window.watershed.renderer.backend.device;
      d.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.STORAGE });
      // The browser hands the error over once the queue has work done (the page is paused here).
      const t0 = performance.now();
      while (window.watershedGpuErrors.length === before && performance.now() - t0 < 5000) { d.queue.submit([]); await d.queue.onSubmittedWorkDone(); await new Promise((res) => setTimeout(res, 50)); }
      const el = document.getElementById('notice');
      const out = { before, after: window.watershedGpuErrors.length, last: window.watershedGpuErrors.at(-1), shown: !el.hidden, text: el.textContent };
      window.watershedGpuErrors.length = before; el.hidden = true;   // put it back
      return out;
    });
    if (r.missing) throw new Error('window.watershedGpuErrors is not there: the page does not collect GPU errors');
    if (r.after !== r.before + 1) throw new Error(`the error was not collected (${r.before} before, ${r.after} after)`);
    if (r.before !== 0) throw new Error(`the page had ${r.before} GPU errors already: ${JSON.stringify(r.last)}`);
    if (!r.shown || !/graphics card reported an error/.test(r.text)) throw new Error(`the notice was not shown (shown ${r.shown}, text "${r.text}")`);
    await page.waitForTimeout(200);
    if (!logged.length) throw new Error('nothing starting with "watershed GPU error" reached the console');
    return { collected: r.last.type, console: logged[0].slice(0, 160) };
  } finally { page.off('console', onConsole); }
}
