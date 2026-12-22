const { test, expect, row, activeTab } = require('./app-fixture.cjs');
const { documents } = require('./office-fixture.cjs');
const { createLongDocx, createLongPdf } = require('./fixtures/scroll.cjs');

const scrollTop = locator => locator.evaluate(el => el.scrollTop);
const modal = page => page.locator('#preview-modal');
const pdfCounter = page => modal(page).locator('.pdf-tools span');

async function openDocument(page, format) {
  const name = 'reading-40.' + format;
  const body = format === 'docx' ? await createLongDocx() : createLongPdf();
  // Opening a row in the middle of a long list leaves room for accidental
  // scrolling in either direction behind the modal.
  const files = Array.from({ length: 80 }, (_, i) => i === 40
    ? { name, body } : { name: 'reading-' + String(i).padStart(2, '0') + '.txt' });
  const { external } = await documents(page, files);
  await row(page, name).locator('.file-name').click();
  if (format === 'docx') await expect(modal(page).locator('iframe.docx-preview-frame')).toBeVisible();
  const scroller = format === 'docx'
    ? page.frameLocator('iframe.docx-preview-frame').locator('.document-scroll')
    : modal(page).locator('.pdf-scroll');
  const pages = scroller.locator(format === 'docx' ? 'section.docx' : '.page[data-page-number]');
  await expect(pages).toHaveCount(3);
  if (format === 'pdf') {
    await expect(modal(page).locator('.pdf-status')).toHaveCount(0);
    await expect(pdfCounter(page)).toHaveText('1 / 3');
  }
  await expect(pages.first()).toBeInViewport();
  await expect.poll(() => scroller.evaluate(el => el.scrollHeight / el.clientHeight)).toBeGreaterThan(2);
  const directoryTop = await scrollTop(page.locator('.main'));
  expect(directoryTop).toBeGreaterThan(0);
  return { name, scroller, pages, directoryTop, external };
}

async function closeAndCheckDirectory(page, { name, directoryTop, external }) {
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  await expect(activeTab(page)).toHaveText('Work');
  await expect(row(page, name)).toBeInViewport();
  expect(await scrollTop(page.locator('.main'))).toBe(directoryTop);
  expect(external).toEqual([]);
}

// Playwright's real mouse produces pixel deltas. Use a bubbling event from
// the document itself to also exercise line/page units used by other devices.
async function wheelOnContent(target, deltaMode, deltaY) {
  const prevented = await target.evaluate((el, { deltaMode, deltaY }) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaMode, deltaY });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  }, { deltaMode, deltaY });
  expect(prevented).toBe(true);
}

for (const format of ['docx', 'pdf']) {
  test(`${format} scrolls under the pointer to the last page and back without a click`, async ({ page }) => {
    const doc = await openDocument(page, format);
    const { scroller, pages } = doc;
    const box = await scroller.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const steps = await scroller.evaluate(el => Math.ceil((el.scrollHeight - el.clientHeight) / 400) + 1);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => scrollTop(scroller)).toBeGreaterThan(200);
    for (let i = 1; i < steps; i++) await page.mouse.wheel(0, 400);
    await expect.poll(() => scroller.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
    await expect(pages.last()).toBeInViewport();
    if (format === 'pdf') await expect(pdfCounter(page)).toHaveText('3 / 3');
    expect(await scrollTop(page.locator('.main'))).toBe(doc.directoryTop);
    for (let i = 0; i < steps; i++) await page.mouse.wheel(0, -400);
    await expect.poll(() => scrollTop(scroller)).toBe(0);
    await expect(pages.first()).toBeInViewport();
    if (format === 'pdf') await expect(pdfCounter(page)).toHaveText('1 / 3');
    await closeAndCheckDirectory(page, doc);
  });

  test(`${format} converts line and page wheel deltas from nested content`, async ({ page }) => {
    const doc = await openDocument(page, format);
    const { scroller, pages } = doc;
    const target = pages.first().locator(format === 'docx' ? 'p' : 'canvas').first();
    const height = await scroller.evaluate(el => el.clientHeight);
    await wheelOnContent(target, 1, 3);
    const threeLines = 3 * 32;
    await expect.poll(() => scrollTop(scroller)).toBe(threeLines);
    await wheelOnContent(target, 2, 1);
    await expect.poll(() => scrollTop(scroller)).toBe(threeLines + height);
    await wheelOnContent(target, 2, -1);
    await expect.poll(() => scrollTop(scroller)).toBe(threeLines);
    await wheelOnContent(target, 1, -3);
    await expect.poll(() => scrollTop(scroller)).toBe(0);
    await closeAndCheckDirectory(page, doc);
  });

  test(`${format} forwards wheel input from both modal margins and the title`, async ({ page }) => {
    const doc = await openDocument(page, format);
    const { scroller, name } = doc;
    const box = await modal(page).locator(':scope > div').boundingBox();
    const title = await modal(page).getByText(name, { exact: true }).boundingBox();
    const y = box.y + box.height / 2;
    const right = box.x + box.width;
    for (const [x, hoverY] of [
      [box.x / 2, y],
      [(right + page.viewportSize().width) / 2, y],
      [title.x + title.width / 2, title.y + title.height / 2],
    ]) {
      const before = await scrollTop(scroller);
      await page.mouse.move(x, hoverY);
      await page.mouse.wheel(0, 240);
      await expect.poll(() => scrollTop(scroller)).toBeGreaterThan(before + 120);
    }
    await closeAndCheckDirectory(page, doc);
  });
}

test('PDF text is selectable, zoom changes the paper size and reopening restores fit width', async ({ page }) => {
  const doc = await openDocument(page, 'pdf');
  const first = doc.pages.first();
  const layer = first.locator('.textLayer');
  await expect(layer).toContainText('Page 1');
  await layer.selectText();
  expect(await page.evaluate(() => window.getSelection().toString())).toContain('Page 1');

  const pageWidth = () => first.evaluate(el => el.getBoundingClientRect().width);
  const fitted = await pageWidth();
  const viewport = await doc.scroller.evaluate(el => el.clientWidth);
  expect(fitted).toBeGreaterThan(viewport * 0.9);
  expect(fitted).toBeLessThanOrEqual(viewport + 1);
  const zoom = name => modal(page).getByRole('button', { name, exact: true }).click();
  await zoom('放大');
  await expect.poll(pageWidth).toBeGreaterThan(fitted);
  await zoom('缩小');
  await zoom('缩小');
  await expect.poll(pageWidth).toBeLessThan(fitted);
  await zoom('适应宽度');
  await expect.poll(pageWidth).toBeCloseTo(fitted, 0);

  await zoom('放大');
  await expect.poll(pageWidth).toBeGreaterThan(fitted);
  await closeAndCheckDirectory(page, doc);
  await row(page, doc.name).locator('.file-name').click();
  await expect(layer).toContainText('Page 1');
  await expect(pdfCounter(page)).toHaveText('1 / 3');
  await expect.poll(pageWidth).toBeCloseTo(fitted, 0);
  await closeAndCheckDirectory(page, doc);
});

test('a damaged PDF shows a readable error and can still open in the default application', async ({ page }) => {
  const name = '损坏 #1 %.pdf';
  const { external } = await documents(page, [{ name, body: Buffer.from('broken PDF') }]);
  await row(page, name).locator('.file-name').click();
  await expect(modal(page).locator('.pdf-status')).toContainText('无法预览此 PDF');
  await modal(page).getByRole('button', { name: '打开', exact: true }).click();
  await expect.poll(() => page.evaluate(() => fixture.calls.find(c => c.command === 'plugin:opener|open_path')?.args.path))
    .toBe('/work/' + name);
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  expect(external).toEqual([]);
});
