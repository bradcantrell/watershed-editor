// The release's version (index.html's <meta name="release">) is carried as ?v= on the stylesheet
// and on the entry module, so a browser holding an older copy fetches them again when it is bumped
// (decision 125: the amber CSS stayed cached after the cyanotype went live). Read from index.html as
// served, and from the page the harness opened.
export const name = 'the release version is on the stylesheet and the entry module';

export async function run(page) {
  const r = await page.evaluate(async () => {
    const html = await (await fetch('/index.html', { cache: 'no-store' })).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const release = doc.querySelector('meta[name="release"]')?.content ?? null;
    const sheets = [...doc.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href'));
    const entry = [...doc.querySelectorAll('script[type="module"][src]')].map((s) => s.getAttribute('src'));
    const loaded = [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.sheet ? l.href : null);
    return { release, sheets, entry, loaded };
  });
  const problems = [];
  if (!r.release || !/^[A-Za-z0-9._-]+$/.test(r.release)) problems.push(`no release version in index.html's <meta name="release"> (${r.release})`);
  const want = `?v=${r.release}`;
  if (!r.sheets.length) problems.push('index.html has no stylesheet link');
  for (const h of r.sheets) if (!h.endsWith(want)) problems.push(`the stylesheet ${h} does not carry ${want}`);
  if (!r.entry.length) problems.push('index.html has no module entry');
  for (const h of r.entry) if (!h.endsWith(want)) problems.push(`the module entry ${h} does not carry ${want}`);
  if (r.loaded.some((h) => !h)) problems.push('a stylesheet did not load with its version');
  if (problems.length) throw new Error(problems.join('; '));
  return { release: r.release, stylesheet: r.sheets.join(', '), entry: r.entry.join(', ') };
}
