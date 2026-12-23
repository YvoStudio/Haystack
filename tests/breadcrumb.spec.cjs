const { test, expect, row, activeTab } = require('./app-fixture.cjs');

const deepPath = ['100% #中文 <x>', 'Garden Atlas 2026', 'Maps & metadata', '原始采集资料', '季度复核', 'Archive', '定稿'];
const links = page => page.locator('#breadcrumb .bc-path a:visible');
const ellipsis = page => page.locator('#breadcrumb .bc-path .bc-ellipsis:visible');
const tooltip = page => page.locator('#breadcrumb [role="tooltip"]');

async function openPath(page, parts) {
  await page.evaluate(parts => {
    let path = '/home';
    for (const name of parts) {
      const items = fixture.dirs[path] ??= [];
      if (!items.some(item => item.name === name)) items.push({ name, type: 'directory', size: 0, mtime: '100' });
      path += '/' + name;
    }
    fixture.dirs[path] = [{ name: 'report.txt', type: 'file', size: 10, mtime: '100' }];
  }, parts);
  await page.locator('#btnGotoPath').click();
  await page.locator('#gotoPathInput').fill('/home/' + parts.join('/') + '/');
  await page.locator('#gotoPathInput').press('Enter');
  await expect(row(page, 'report.txt')).toBeVisible();
}

test('a short path shows every link without a path tooltip', async ({ page }) => {
  await row(page, 'Alpha').locator('.file-name').click();
  await row(page, 'Child').locator('.file-name').click();
  await expect(links(page)).toHaveText(['Home', 'Alpha', 'Child']);
  await links(page).nth(1).hover();
  await expect(ellipsis(page)).toHaveCount(0);
  await expect(tooltip(page)).toBeHidden();
  await links(page).nth(1).click();
  await expect(row(page, 'Child')).toBeVisible();
  await expect(activeTab(page)).toHaveText('Alpha');
});

test('one ellipsis replaces consecutive intermediate folders and only the path shows its absolute address', async ({ page }) => {
  await openPath(page, deepPath);
  await expect(ellipsis(page)).toHaveText(['...']);
  await expect(links(page).first()).toHaveText('Home');
  await expect(links(page).last()).toHaveText('定稿');
  const all = ['Home', ...deepPath];
  const shown = await page.locator('#breadcrumb .bc-path').locator('a:visible, .bc-ellipsis:visible').allTextContents();
  const gap = shown.indexOf('...');
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(shown.length - 1);
  expect(shown.length).toBeLessThan(all.length);
  expect(shown.slice(0, gap)).toEqual(all.slice(0, gap));
  expect(shown.slice(gap + 1)).toEqual(all.slice(gap + 1 - shown.length));
  await expect(links(page).first()).toBeInViewport({ ratio: 1 });
  await expect(links(page).last()).toBeInViewport({ ratio: 1 });
  await expect(tooltip(page)).toBeHidden();
  await ellipsis(page).hover();
  await expect(tooltip(page)).toBeVisible();
  expect((await tooltip(page).textContent()).replace(/\/$/, '')).toBe('/home/' + deepPath.join('/'));
  await expect(page.locator('#breadcrumb x')).toHaveCount(0);
  for (const id of ['btnStar', 'btnCreate', 'btnBcMore']) {
    await links(page).last().hover();
    await expect(tooltip(page)).toBeVisible();
    await page.locator('#' + id).hover();
    await expect(tooltip(page)).toBeHidden();
  }
  await page.locator('#btnBcMore').click();
  await expect(page.locator('.more-menu').getByText('在新标签页中打开', { exact: true })).toBeVisible();
  await expect(tooltip(page)).toBeHidden();
});

test('widening the window restores clickable links including literal path characters', async ({ page }) => {
  await openPath(page, deepPath);
  await expect(ellipsis(page)).toBeVisible();
  await links(page).first().hover();
  await expect(tooltip(page)).toBeVisible();
  await page.setViewportSize({ width: 1920, height: 800 });
  await expect(links(page)).toHaveText(['Home', ...deepPath]);
  await expect(ellipsis(page)).toHaveCount(0);
  await links(page).nth(1).hover();
  await expect(tooltip(page)).toBeHidden();
  await links(page).nth(1).click({ modifiers: ['ControlOrMeta', 'Shift'] });
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(activeTab(page)).toHaveText(deepPath[0]);
  await expect(row(page, 'special.txt')).toBeVisible();
  expect(await page.evaluate(() => decodeURIComponent(location.hash))).toBe('#/0/' + deepPath[0] + '/');
  await links(page).first().click();
  await expect(row(page, 'Alpha')).toBeVisible();
});

test('dragging the sidebar folds and restores the same path without resizing the window', async ({ page }) => {
  await page.setViewportSize({ width: 1480, height: 800 });
  const parts = ['Alpha', 'Field survey notes', 'Archive 2026', 'Draft reviews', 'Beta'];
  await openPath(page, parts);
  async function dragTo(width) {
    await page.locator('#resizeHandle').hover();
    await page.mouse.down();
    await page.mouse.move(width, 350, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.sidebar')).toHaveCSS('width', width + 'px');
  }
  await dragTo(190);
  await expect(links(page)).toHaveText(['Home', ...parts]);
  await dragTo(590);
  await expect(ellipsis(page)).toHaveText(['...']);
  await expect(links(page).first()).toHaveText('Home');
  await expect(links(page).last()).toHaveText('Beta');
  await dragTo(190);
  await expect(links(page)).toHaveText(['Home', ...parts]);
  await expect(ellipsis(page)).toHaveCount(0);
  await links(page).last().hover();
  await expect(tooltip(page)).toBeHidden();
  await expect(row(page, 'report.txt')).toBeVisible();
});

test('a long single name is shortened without inventing a missing parent', async ({ page }) => {
  const name = '一个很长的目录名'.repeat(9);
  await openPath(page, [name]);
  await expect(links(page)).toHaveText(['Home', name]);
  await expect(ellipsis(page)).toHaveCount(0);
  const clipped = () => links(page).evaluateAll(items => items.map(a => a.scrollWidth > a.clientWidth));
  await expect.poll(clipped).toEqual([false, true]);
  await links(page).last().hover();
  await expect(tooltip(page)).toHaveText('/home/' + name);
  await page.setViewportSize({ width: 2400, height: 800 });
  await expect.poll(clipped).toEqual([false, false]);
  await expect(tooltip(page)).toBeHidden();
});

test('counts, search focus and a wide sidebar leave both ends and actions accessible', async ({ page }) => {
  await openPath(page, deepPath);
  await page.locator('#bcStats').evaluate(el => { el.textContent = '136 个文件夹 · 1088 个文件'; });
  await page.locator('#btnStar').click();
  await expect(page.locator('#bcStats')).toContainText('1088');
  await page.locator('#searchInput').focus();
  for (const [width, sidebar] of [[1280, 320], [990, 320], [900, 600]]) {
    await page.setViewportSize({ width, height: 600 });
    await page.locator('.sidebar').evaluate((el, value) => { el.style.width = value + 'px'; }, sidebar);
    await expect(ellipsis(page)).toBeVisible();
    await expect(links(page).first()).toHaveText('Home');
    await expect(links(page).last()).toHaveText('定稿');
    await expect.poll(() => page.evaluate(() =>
      ['.topbar', '#breadcrumb', '.bc-path'].every(selector => {
        const el = document.querySelector(selector);
        return el.scrollWidth <= el.clientWidth;
      }))).toBe(true);
    for (const id of ['btnBcMore', 'btnStar', 'btnCreate']) {
      await expect(page.locator('#' + id)).toBeInViewport({ ratio: 1 });
    }
    await links(page).first().hover();
    await expect(tooltip(page)).toBeInViewport({ ratio: 1 });
  }
});
