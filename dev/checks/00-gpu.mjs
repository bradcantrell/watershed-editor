// The page runs on WebGPU on a real graphics card, not a software fallback.
export const name = 'real GPU and WebGPU backend';

export async function run(page) {
  const r = await page.evaluate(() => ({
    info: window.watershed.adapterInfo,
    webgpu: window.watershed.renderer.backend.isWebGPUBackend === true,
    timestamps: window.watershed.renderer.backend.trackTimestamp === true,
  }));
  if (!r.webgpu) throw new Error('three.js is not on its WebGPU backend');
  const i = r.info;
  if (!i || i.isFallbackAdapter) throw new Error(`fallback adapter: ${JSON.stringify(i)}`);
  const desc = `${i.vendor} ${i.architecture} ${i.device} ${i.description}`;
  if (!i.vendor) throw new Error(`adapter reports no vendor: ${JSON.stringify(i)}`);
  if (/swiftshader|basic render|llvmpipe|warp/i.test(desc)) throw new Error(`software adapter: ${desc}`);
  const want = process.env.WATERSHED_REQUIRED_GPU;
  if (want && !desc.toLowerCase().includes(want.toLowerCase())) throw new Error(`adapter is "${desc.trim()}", but --gpu=${want} was asked for`);
  return { adapter: desc.trim(), gpuTimestamps: r.timestamps };
}
