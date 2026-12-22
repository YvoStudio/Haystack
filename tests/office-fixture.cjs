// Only the local file protocol is mocked. The browser loads the actual
// bundled renderer and parses the document with all external traffic blocked.
async function documents(page, files, folder = '/work') {
  const origin = new URL(page.url()).origin;
  const reads = [], external = [];
  await page.route(/^https?:\/\//, route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      external.push(url.href);
      return route.abort('internetdisconnected');
    }
    if (!url.pathname.startsWith('/asset/')) return route.fallback();
    const path = decodeURIComponent(url.pathname.slice('/asset/'.length));
    reads.push(path);
    const file = files.find(file => folder + '/' + file.name === path);
    if (!file?.body) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({
      body: file.body, contentType: 'application/octet-stream',
    });
  });
  const entries = files.map(({ name, body, size }) => ({ name, type: 'file', size: size ?? body?.length ?? 10, mtime: '100' }));
  await page.evaluate(({ folder, entries }) => { fixture.dirs[folder] = entries; }, { folder, entries });
  if (folder === '/work') await page.locator('.tree-root-item').filter({ hasText: 'Work' }).click();
  return { reads, external };
}

module.exports = { documents };
