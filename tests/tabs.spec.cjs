const { test, expect, row, activeTab } = require('./app-fixture.cjs');

test('new, switch, independent history, close, reopen and last-tab protection', async ({ page }) => {
  await row(page, 'Alpha').locator('.file-name').click();
  await expect(activeTab(page)).toHaveText('Alpha');
  await expect(row(page, 'Child')).toBeVisible();
  await page.getByRole('button', { name: '新建标签页', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.getByRole('button', { name: '后退', exact: true })).toBeDisabled();
  await row(page, 'Child').locator('.file-name').click();
  await expect(row(page, 'child.txt')).toBeVisible();
  await page.getByRole('tab', { name: 'Alpha', exact: true }).click();
  await expect(row(page, 'Child')).toBeVisible();
  await page.getByRole('button', { name: '后退', exact: true }).click();
  await expect(activeTab(page)).toHaveText('Home');
  await page.getByRole('button', { name: '前进', exact: true }).click();
  await expect(activeTab(page)).toHaveText('Alpha');
  await page.getByRole('tab', { name: 'Child', exact: true }).click();
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('tab')).toHaveCount(1);
  await page.keyboard.press('Control+Shift+t');
  await expect(activeTab(page)).toHaveText('Child');
  await expect(row(page, 'child.txt')).toBeVisible();
  await page.getByRole('tab', { name: 'Alpha', exact: true }).click({ button: 'middle' });
  await expect(page.getByRole('tab')).toHaveCount(1);
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('tab')).toHaveCount(1);
  await expect(page.locator('.tab-close')).toBeDisabled();
});

test('folders open via modifier click, middle click, context menu, more menu and sidebar', async ({ page }) => {
  await row(page, 'Alpha').locator('.file-name').click({ modifiers: ['Meta'] });
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(activeTab(page)).toHaveText('Home');
  await row(page, 'Beta').locator('.file-name').click({ button: 'middle' });
  await expect(page.getByRole('tab')).toHaveCount(3);
  await expect(activeTab(page)).toHaveText('Home');
  await row(page, 'Empty').locator('.file-name').click({ button: 'right' });
  await page.getByText('在新标签页中打开', { exact: true }).click();
  await expect(activeTab(page)).toHaveText('Empty');
  await expect(page.getByText('空目录', { exact: true })).toBeVisible();
  await page.locator('.tree-root-item').filter({ hasText: 'Work' }).click({ modifiers: ['ControlOrMeta', 'Shift'] });
  await expect(activeTab(page)).toHaveText('Work');
  await expect(row(page, 'work.txt')).toBeVisible();
  await page.locator('#btnBcMore').click();
  await page.getByText('在新标签页中打开', { exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(6);
});

test('the file scrollbar starts below the address bar even when it wraps', async ({ page }) => {
  await row(page, 'Alpha').locator('.file-name').click();
  await expect(row(page, 'a49.txt')).toBeAttached();
  const pane = page.locator('.main');
  const headers = () => Promise.all(['.tabs-bar', '.topbar'].map(selector => page.locator(selector).boundingBox()));
  const heights = [];
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 600 });
    const before = await headers();
    const bar = before[1];
    heights.push(bar.height);
    const list = await pane.boundingBox();
    expect(list.y).toBeCloseTo(bar.y + bar.height, 0);
    const scrollTop = () => pane.evaluate(el => el.scrollTop);
    const initial = await scrollTop();
    await page.mouse.move(list.x + list.width / 2, list.y + list.height / 2);
    await page.mouse.wheel(0, 350);
    await expect.poll(scrollTop).toBeGreaterThan(initial);
    expect(await headers()).toEqual(before);
  }
  expect(heights[1]).toBeGreaterThan(heights[0]);
});

test('view, sort, selection, scroll and search are isolated and restored on reload', async ({ page }) => {
  await row(page, 'Alpha').locator('.file-name').click();
  await expect(row(page, 'a49.txt')).toBeAttached();
  await page.evaluate(() => {
    fileSelectedIdx = 20;
    updateFileSelection(getFileItems(), fileSelectedIdx, false);
    document.querySelector('.main').scrollTop = 650;
  });
  await page.locator('#searchInput').fill('needle');
  await page.locator('#btnNewTab').click();
  await page.locator('#btnViewSort').click();
  await page.locator('#viewSortMenu').getByText('大缩略图', { exact: true }).click();
  await page.locator('#btnViewSort').click();
  await page.locator('#viewSortMenu').getByText('按大小', { exact: true }).click();
  await expect(page.locator('.thumb-card')).toHaveCount(51);
  await page.getByRole('tab').first().click();
  await expect(page.locator('#content .file-list')).toBeVisible();
  await expect(page.locator('#searchInput')).toHaveValue('needle');
  await expect.poll(() => page.evaluate(() => document.querySelector('.main').scrollTop)).toBeCloseTo(650, -1);
  await expect.poll(() => page.evaluate(() => fileSelectedIdx)).toBe(20);
  await page.reload();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.locator('#content .file-list')).toBeVisible();
  await expect(page.locator('#searchInput')).toHaveValue('needle');
  await expect.poll(() => page.evaluate(() => document.querySelector('.main').scrollTop)).toBeCloseTo(650, -1);
  await page.getByRole('tab').nth(1).click();
  await expect(page.locator('.thumb-card')).toHaveCount(51);
  await expect(page.locator('.thumb-card').nth(1)).toHaveAttribute('data-name', 'a49.txt');
  await expect(page.locator('#searchInput')).toHaveValue('');
});

test('slow directory and per-file path results cannot overwrite another tab', async ({ page }) => {
  await row(page, 'Beta').locator('.file-name').click({ modifiers: ['ControlOrMeta'] });
  await page.evaluate(() => { fixture.delays['/home/Slow'] = 400; });
  await row(page, 'Slow').locator('.file-name').click();
  await page.getByRole('tab', { name: 'Beta', exact: true }).click();
  await expect(row(page, 'beta.txt')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(row(page, 'slow.txt')).toHaveCount(0);
  await expect(page.locator('#breadcrumb')).toContainText('Beta');
  await page.evaluate(() => {
    const original = window.__haystackAbs;
    window.__haystackAbs = async path => {
      if (path.includes('Slow')) await new Promise(resolve => setTimeout(resolve, 400));
      return original(path);
    };
  });
  await page.getByRole('tab', { name: 'Slow', exact: true }).click();
  await page.getByRole('tab', { name: 'Beta', exact: true }).click();
  await page.waitForTimeout(600);
  await expect(row(page, 'beta.txt')).toBeVisible();
  await expect(row(page, 'slow.txt')).toHaveCount(0);
});

test('non-cancellable search results do not leak across tabs or reappear after clearing', async ({ page }) => {
  await row(page, 'Beta').locator('.file-name').click({ modifiers: ['ControlOrMeta'] });
  await page.evaluate(() => { fixture.holdSearch = true; fixture.searchResolvers = []; });
  await page.locator('#searchInput').fill('old');
  await expect.poll(() => page.evaluate(() => fixture.searchResolvers.length)).toBe(1);
  await page.getByRole('tab', { name: 'Beta', exact: true }).click();
  await page.evaluate(() => fixture.searchResolvers.splice(0).forEach(resolve => resolve()));
  await page.waitForTimeout(50);
  await expect(page.locator('#searchResults')).toBeEmpty();
  await page.locator('#searchInput').fill('cleared');
  await expect.poll(() => page.evaluate(() => fixture.searchResolvers.length)).toBe(1);
  await page.locator('#searchClear').click();
  await page.evaluate(() => fixture.searchResolvers.splice(0).forEach(resolve => resolve()));
  await page.waitForTimeout(50);
  await expect(page.locator('#searchResults')).toBeEmpty();
  await expect(page.locator('#searchInput')).toHaveValue('');
});

test('special folder names are safe in tabs, breadcrumbs, hash and restored sessions', async ({ page }) => {
  await page.locator('#content [data-nav-path="0/100% #中文 <x>/"] .file-name').click();
  await expect(activeTab(page)).toHaveText('100% #中文 <x>');
  await expect(row(page, 'special.txt')).toBeVisible();
  await expect(page.locator('#breadcrumb x')).toHaveCount(0);
  await page.locator('#breadcrumb a').last().click({ modifiers: ['ControlOrMeta', 'Shift'] });
  await expect(page.getByRole('tab')).toHaveCount(2);
  await page.reload();
  await expect(activeTab(page)).toHaveText('100% #中文 <x>');
  await expect(row(page, 'special.txt')).toBeVisible();
});

test('tab shortcuts work from search but never discard a modal editor', async ({ page }) => {
  await page.locator('#searchInput').focus();
  await page.keyboard.press('Meta+t');
  await expect(page.getByRole('tab')).toHaveCount(2);
  await page.keyboard.press('Control+Shift+Tab');
  await expect(page.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Meta+9');
  await expect(page.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true');
  await page.locator('#btnCreate').click();
  await page.locator('#createMenu').getByText('文本文件', { exact: true }).click();
  await page.locator('#preview-modal textarea').fill('unsaved');
  await page.keyboard.press('Meta+w');
  await page.keyboard.press('Meta+t');
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.locator('#preview-modal textarea')).toHaveValue('unsaved');
});

test('folder bookmarks support new tabs; file Open still uses the system opener', async ({ page }) => {
  await row(page, 'Beta').locator('.file-name').click();
  await expect(row(page, 'beta.txt')).toBeVisible();
  await page.locator('#btnStar').click();
  await row(page, 'beta.txt').hover();
  await row(page, 'beta.txt').locator('.btn-more').click();
  await page.locator('.more-menu').getByText('打开', { exact: true }).click();
  await expect.poll(() => page.evaluate(() => fixture.calls.filter(c => c.command === 'plugin:opener|open_path').length)).toBe(1);
  await page.locator('#btnBookmarks').click();
  await page.locator('.bm-item').click({ modifiers: ['ControlOrMeta', 'Shift'] });
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(activeTab(page)).toHaveText('Beta');
});

test('native macOS menu events use the same tab actions and modal protection', async ({ page }) => {
  const action = detail => page.evaluate(detail => window.dispatchEvent(new CustomEvent('haystack:tab-action', { detail })), detail);
  await action('new');
  await expect(page.getByRole('tab')).toHaveCount(2);
  await action('close');
  await expect(page.getByRole('tab')).toHaveCount(1);
  await action('reopen');
  await expect(page.getByRole('tab')).toHaveCount(2);
  await page.locator('#btnSettings').click();
  await expect(page.locator('#settings-modal')).toBeVisible();
  await action('close');
  await action('new');
  await expect(page.getByRole('tab')).toHaveCount(2);
});

test('crowded tabs expand to their own label width with the close button on the right', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const list = page.locator('#tabList');
  const tabs = list.locator('.folder-tab');
  const names = ['作业', '特别长的文件夹名称应该按照可用宽度自动显示省略号'];
  await page.evaluate(names => {
    for (const name of names) {
      fixture.dirs['/home/' + name] = [];
      openTab('0/' + name + '/', { background: true });
    }
  }, names);
  const natural = await tabs.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
  expect(natural[1]).toBeLessThan(115);
  expect(natural[2]).toBeGreaterThan(natural[1]);
  expect(natural[2]).toBeLessThanOrEqual(190);
  const clipped = index => tabs.nth(index).locator('.tab-label').evaluate(el => el.scrollWidth > el.clientWidth);
  expect(await clipped(1)).toBe(false);
  expect(await clipped(2)).toBe(true);
  const shortTab = tabs.nth(1);
  await shortTab.hover();
  await expect.poll(async () => (await shortTab.boundingBox()).width).toBeCloseTo(natural[1], 0);
  await page.mouse.move(450, 300);

  await page.evaluate(([short, long]) => {
    for (let i = 3; i < 17; i++) openTab('0/' + (i === 16 ? long : short) + '/', { background: true });
  }, names);
  const checkLayout = () => expect.poll(() => list.evaluate(list => {
    const bounds = list.getBoundingClientRect();
    const boxes = Array.from(list.querySelectorAll('.folder-tab'), tab => tab.getBoundingClientRect());
    return {
      overflow: list.scrollWidth - list.clientWidth,
      oneRow: boxes.every(box => box.top === boxes[0].top && box.width > 0 &&
        box.left >= bounds.left - 1 && box.right <= bounds.right + 1),
    };
  })).toEqual({ overflow: 0, oneRow: true });

  await expect(tabs).toHaveCount(17);
  await checkLayout();
  // Icon-only tabs should share the row, not bunch up at the left edge.
  const strip = await list.boundingBox();
  const last = await tabs.last().boundingBox();
  expect(strip.x + strip.width - last.x - last.width).toBeLessThan(32);
  await page.keyboard.press('Control+9');
  await expect(page.getByRole('tab').last()).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#btnNewTab')).toBeInViewport();
  await expect(activeTab(page)).toBeInViewport();
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(900);
  await page.keyboard.press('Control+1');
  await expect(page.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  await expect(activeTab(page)).toBeInViewport();

  for (const [index, target] of [[0, natural[0]], [8, natural[1]], [16, natural[2]]]) {
    const tab = tabs.nth(index);
    const before = (await tab.boundingBox()).width;
    expect(before).toBeLessThan(target);
    await tab.hover();
    await expect.poll(async () => (await tab.boundingBox()).width).toBeCloseTo(target, 0);
    await checkLayout();
    const close = tab.locator('.tab-close');
    await expect(close).toBeVisible();
    const label = await tab.locator('.tab-label').boundingBox();
    expect((await close.boundingBox()).x).toBeGreaterThanOrEqual(label.x + label.width - 1);
    if (index === 16) {
      // Move onto the expanded label, then deliberately aim for the close button.
      await tab.locator('.tab-label').hover();
      await close.click();
      await expect(tabs).toHaveCount(16);
      await expect(page.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
    }
    await page.mouse.move(450, 300);
    if (index !== 16) await expect.poll(async () => (await tab.boundingBox()).width).toBeCloseTo(before, 0);
    await checkLayout();
  }
});

test('clicking the original center of a compressed tab selects it even after expansion', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const tabs = page.locator('.folder-tab');
  await page.evaluate(() => openTab('0/', { background: true }));
  const natural = (await tabs.first().boundingBox()).width;
  await page.evaluate(() => { for (let i = 2; i < 17; i++) openTab('0/', { background: true }); });
  for (const index of [16, 8, 0]) {
    const tab = tabs.nth(index);
    const box = await tab.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await expect.poll(async () => (await tab.boundingBox()).width).toBeCloseTo(natural, 0);
    await page.mouse.click(x, y);
    await expect(tabs).toHaveCount(17);
    await expect(tab.getByRole('tab')).toHaveAttribute('aria-selected', 'true');
    await page.mouse.move(450, 300);
    await expect.poll(async () => (await tab.boundingBox()).width).toBeCloseTo(box.width, 0);
  }
});

test('inaccessible restored folders show an error without blocking other tabs', async ({ page }) => {
  await page.evaluate(() => {
    openTab('0/Removed/');
    saveTabs();
  });
  await expect(page.locator('#content')).toContainText('加载失败');
  await page.reload();
  await expect(activeTab(page)).toHaveText('Removed');
  await expect(page.locator('#content')).toContainText('加载失败');
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await expect(row(page, 'Alpha')).toBeVisible();
});
