const { test, expect, row, activeTab } = require('./app-fixture.cjs');

test.use({ macOS: true });

const home = { path: '/home', name: 'Home', urlBase: null };
const work = { path: '/work', name: 'Work', urlBase: null };

async function queueFinder(page, requests, notify = true) {
  await page.evaluate(({ requests, notify }) => {
    const key = 'fixture.finderRequests';
    const pending = JSON.parse(sessionStorage.getItem(key) || '[]');
    sessionStorage.setItem(key, JSON.stringify([...pending, ...requests]));
    if (notify) fixture.emit('haystack:finder-open');
  }, { requests, notify });
}

async function mockTextPreviews(page) {
  // Echo the decoded asset path to verify exact paths, including URL syntax.
  const reads = [];
  await page.route('**/asset/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice('/asset/'.length));
    reads.push(path);
    return route.fulfill({ contentType: 'text/plain', body: path });
  });
  return reads;
}

test('a queued Finder folder opens once after restoring the previous session', async ({ page }) => {
  await row(page, 'Beta').locator('.file-name').click();
  await expect(row(page, 'beta.txt')).toBeVisible();
  await queueFinder(page, [{ root: home, dir: 'Alpha/Child', file: null }], false);
  await page.reload();
  await expect(row(page, 'child.txt')).toBeVisible();
  await expect(page.getByRole('tab')).toHaveText(['Beta', 'Child']);
  await page.reload();
  await expect(activeTab(page)).toHaveText('Child');
  await expect(page.getByRole('tab')).toHaveText(['Beta', 'Child']);
});

test('a Finder file is previewed by its exact path and stays selected after closing', async ({ page }) => {
  const dir = '100% #中文 <x>';
  const file = '笔记 #1 ? %20.txt';
  await mockTextPreviews(page);
  await page.evaluate(({ dir, file }) => {
    fixture.dirs['/home/' + dir].push({ name: file, type: 'file', size: 10, mtime: '100' });
  }, { dir, file });
  await queueFinder(page, [{ root: home, dir, file }]);
  await expect(page.locator('#preview-modal code')).toHaveText('/home/' + dir + '/' + file);
  await expect(activeTab(page)).toHaveText(dir);
  await page.keyboard.press('Escape');
  await expect(page.locator('#preview-modal')).toHaveCount(0);
  await expect(row(page, file)).toHaveClass(/highlight/);
  expect(await page.evaluate(() => getFileItems()[fileSelectedIdx]?.dataset.name)).toBe(file);
  expect(await page.evaluate(() => fixture.calls.some(c => c.command === 'plugin:opener|open_path'))).toBe(false);
});

test('a Finder selection opens separate tabs and a later folder replaces the last preview', async ({ page }) => {
  const reads = await mockTextPreviews(page);
  await queueFinder(page, [
    { root: home, dir: 'Alpha', file: 'a01.txt' },
    { root: work, dir: '', file: 'work.txt' },
  ]);
  await expect(page.locator('#preview-modal code')).toHaveText('/work/work.txt');
  await expect(page.getByRole('tab')).toHaveText(['Home', 'Alpha', 'Work']);
  expect(reads).toEqual(['/work/work.txt']);
  await queueFinder(page, [{ root: home, dir: 'Beta', file: null }]);
  await expect(row(page, 'beta.txt')).toBeVisible();
  await expect(page.locator('#preview-modal')).toHaveCount(0);
});

test('an external Finder root stays out of settings, shared links and saved tabs', async ({ page }) => {
  const root = { path: '/home-other/临时', name: '临时', urlBase: null };
  const file = 'local.txt';
  await mockTextPreviews(page);
  await page.evaluate(({ root, file }) => {
    fixture.dirs[root.path] = [{ name: file, type: 'file', size: 10, mtime: '100' }];
  }, { root, file });
  await queueFinder(page, [{ root, dir: '', file }]);
  await expect(page.locator('#preview-modal code')).toHaveText(root.path + '/' + file);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(path => fixture.watched.includes(path), root.path)).toBe(true);
  await expect(page.locator('#btnStar')).toBeHidden();
  await expect(row(page, file).getByRole('button', { name: '收藏' })).toHaveCount(0);
  expect(await page.evaluate(path => window.__haystackBuildUrl(path), root.path + '/' + file)).toBeNull();
  await row(page, file).hover();
  await row(page, file).locator('.btn-more').click();
  await expect(page.locator('.more-menu')).toBeVisible();
  await expect(page.locator('.more-menu')).not.toContainText('复制地址');
  await expect(page.locator('.more-menu .color-tag-row')).toHaveCount(0);
  await page.locator('#btnSettings').click();
  await expect(page.locator('#settings-modal .st-root-row')).toHaveCount(2);
  expect(await page.evaluate(() => fixture.calls.some(c => c.command === 'set_config'))).toBe(false);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('haystack_tabs_v1')));
  expect(saved.roots).toEqual(['/home', '/work']);
  expect(saved.tabs.map(tab => tab.path)).toEqual(['0/']);
});

test('Finder requests wait for the user to finish an unsaved editor', async ({ page }) => {
  await page.locator('#btnCreate').click();
  await page.locator('#createMenu').getByText('文本文件', { exact: true }).click();
  const editor = page.locator('#preview-modal textarea');
  await editor.fill('unsaved');
  await queueFinder(page, [{ root: home, dir: 'Beta', file: null }]);
  await expect(editor).toHaveValue('unsaved');
  await expect(activeTab(page)).toHaveText('Home');
  await page.locator('#preview-modal').getByRole('button', { name: '取消' }).click();
  await expect(row(page, 'beta.txt')).toBeVisible();
});

test('a Finder path error is visible and does not prevent the next request', async ({ page }) => {
  await queueFinder(page, [{ error: '文件已移走' }]);
  await expect(page.locator('.toast')).toContainText('文件已移走');
  await expect(page.getByRole('tab')).toHaveCount(1);
  await queueFinder(page, [{ root: work, dir: '', file: null }]);
  await expect(row(page, 'work.txt')).toBeVisible();
});

test('an explicit hidden file is visible only in its Finder tab', async ({ page }) => {
  await mockTextPreviews(page);
  await page.evaluate(() => {
    fixture.dirs['/home/Beta'].push({ name: '.hidden.txt', type: 'file', size: 14, mtime: '100' });
  });
  await queueFinder(page, [{ root: home, dir: 'Beta', file: '.hidden.txt' }]);
  await expect(page.locator('#preview-modal code')).toHaveText('/home/Beta/.hidden.txt');
  await page.keyboard.press('Escape');
  await expect(row(page, '.hidden.txt')).toHaveClass(/highlight/);
  await expect(page.locator('#btnStar')).toBeVisible();
  await page.locator('#btnNewTab').click();
  await expect(row(page, 'beta.txt')).toBeVisible();
  await expect(row(page, '.hidden.txt')).toHaveCount(0);
});

test('a second Finder message during directory loading does not lose either selection', async ({ page }) => {
  await page.evaluate(() => { fixture.holdPath = '/home/Slow'; });
  await queueFinder(page, [{ root: home, dir: 'Slow', file: null }]);
  await expect.poll(() => page.evaluate(() => fixture.listResolvers.length)).toBeGreaterThan(0);
  await queueFinder(page, [{ root: home, dir: 'Beta', file: null }]);
  await page.evaluate(() => {
    fixture.holdPath = null;
    fixture.listResolvers.splice(0).forEach(resolve => resolve());
  });
  await expect(row(page, 'beta.txt')).toBeVisible();
  await expect(page.getByRole('tab')).toHaveText(['Home', 'Slow', 'Beta']);
});
