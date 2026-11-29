// Screenshots of the whole page (sidebar, numbers box, keys, section, guide) for reports.
//   node dev/harness.mjs "interface" --dir=dev/pictures --gpu=nvidia --logon-guard=external
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'interface screenshots';
export const viewport = { width: 1920, height: 1080 };
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');

export async function run(page) {
  await page.evaluate(async () => {
    const { pickDown } = await import('/dev/lib/helpers.js');
    const w = window.watershed;
    await w.newLandscape({ kind: 'scene', scene: '/scenes/rivanna-doyles/scene.json' });
    w.setRain(true);
    w.water.step(6000);
    w.setTool('section');
    const t = w.terrain, L = t.extent;
    await pickDown(t, L * 0.45, L * 0.55); t.lineBegin();
    await pickDown(t, L * 0.85, L * 0.62);
    w.section.sample();
    const d = await w.section.read();
    w.state.sectionData = d;
    w.sectionView.show(true); w.sectionView.draw(d, w.view.exaggeration.value);
    w.setWaterRunning(false);
    w.resume();
  });
  await page.waitForTimeout(800);
  await page.click('#stats-head');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'interface-doyles.png') });
  await page.click('#stats-head');
  await page.keyboard.press('?');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'interface-guide.png') });
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.watershed.pause());
  return { pictures: 'out/interface-doyles.png, out/interface-guide.png' };
}
