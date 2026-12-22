const { test, expect, row } = require('./app-fixture.cjs');
const { documents } = require('./office-fixture.cjs');
const { createPptx } = require('./fixtures/slides.cjs');

const modal = page => page.locator('#preview-modal');
const slides = page => modal(page).frameLocator('iframe.slides-preview-frame');
const openButton = page => modal(page).getByRole('button', { name: '打开', exact: true });

test('PPTX follows presentation order, renders packaged content offline and keeps the local opener', async ({ page }) => {
  const name = '读书会 #1 ? %20.PPTX';
  const { reads, external } = await documents(page, [{ name, body: await createPptx() }]);
  await row(page, name).locator('.file-name').click();
  const deck = slides(page);
  const counter = deck.locator('.slide-counter');
  const prev = deck.getByRole('button', { name: '上一页', exact: true });
  const next = deck.getByRole('button', { name: '下一页', exact: true });
  // The first item in p:sldIdLst points to slide2.xml.
  await expect(counter).toHaveText('1 / 2');
  await expect(prev).toBeDisabled();
  await expect(next).toBeEnabled();
  const title = deck.getByText('春季读书会', { exact: true });
  await expect(title).toBeVisible();
  await expect(deck.getByText('三月共读了 12 本书。')).toBeVisible();
  await expect(deck.locator('table td')).toHaveText(['月份', '共读书目', '三月', '12 本']);
  const marker = deck.locator('img, svg image');
  await expect(marker).toBeVisible();
  await expect.poll(() => marker.evaluate(el => el instanceof HTMLImageElement
    ? el.naturalWidth === 1 : /^(blob:|data:image\/png)/.test(el.href.baseVal))).toBe(true);
  const imageBox = await marker.boundingBox();
  expect(imageBox.y).toBeGreaterThan((await title.boundingBox()).y);
  expect(imageBox.y).toBeLessThan((await deck.locator('table').boundingBox()).y);
  await expect(deck.getByText('查看书单')).toBeVisible();
  await expect(deck.locator('a[href]')).toHaveCount(0);

  await next.click();
  await expect(counter).toHaveText('2 / 2');
  await expect(deck.getByText('四月共读', { exact: true })).toBeVisible();
  await expect(title).toBeHidden();
  await expect(next).toBeDisabled();
  await prev.click();
  await expect(counter).toHaveText('1 / 2');
  await expect(title).toBeVisible();
  expect(reads).toEqual(['/work/' + name]);
  expect(external).toEqual([]);
  expect(await page.evaluate(() => fixture.calls.some(c => c.command.startsWith('plugin:opener|')))).toBe(false);
  await openButton(page).click();
  await expect.poll(() => page.evaluate(() => fixture.calls.find(c => c.command === 'plugin:opener|open_path')?.args.path))
    .toBe('/work/' + name);
  await modal(page).getByRole('button', { name: '×' }).click();
  await expect(modal(page)).toHaveCount(0);
});

test('a focused slide accepts arrow keys and Escape in a narrow window', async ({ page }) => {
  const name = '翻页.pptx';
  await page.setViewportSize({ width: 900, height: 600 });
  await documents(page, [{ name, body: await createPptx() }]);
  await row(page, name).locator('.file-name').click();
  const deck = slides(page);
  await expect(deck.getByRole('button', { name: '下一页' })).toBeInViewport();
  await expect(deck.getByText('春季读书会')).toBeInViewport();
  await deck.locator('body').click();
  await page.keyboard.press('ArrowRight');
  await expect(deck.getByText('下一次读书会定在 4 月 12 日。')).toBeVisible();
  await expect(deck.locator('.slide-counter')).toHaveText('2 / 2');
  await page.keyboard.press('ArrowLeft');
  await expect(deck.getByText('春季读书会')).toBeVisible();
  await expect(deck.locator('.slide-counter')).toHaveText('1 / 2');
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
});

test('a broken PPTX offers a local fallback and does not block the next presentation', async ({ page }) => {
  const { external } = await documents(page, [
    { name: '损坏.pptx', body: Buffer.from('broken presentation') },
    { name: '正常.pptx', body: await createPptx() },
  ]);
  await row(page, '损坏.pptx').locator('.file-name').click();
  await expect(modal(page).locator('.office-status')).toContainText(/无法|损坏|失败|错误|无效/);
  await expect(openButton(page)).toBeEnabled();
  await page.keyboard.press('Escape');
  await row(page, '正常.pptx').locator('.file-name').click();
  await expect(slides(page).getByText('春季读书会')).toBeVisible();
  expect(external).toEqual([]);
});
