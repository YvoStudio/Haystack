const { test, expect, row, activeTab } = require('./app-fixture.cjs');
const { createDocx, createCoverDocx } = require('./fixtures/docx.cjs');
const { documents } = require('./office-fixture.cjs');
const JSZip = require('jszip');

const modal = page => page.locator('#preview-modal');
const preview = page => modal(page).frameLocator('iframe.docx-preview-frame');
const openButton = page => modal(page).getByRole('button', { name: '打开', exact: true });

for (const normalFirst of [false, true]) {
  test(`DOCX cover respects paragraph, character and direct formatting with Normal ${normalFirst ? 'first' : 'last'}`, async ({ page }) => {
    const name = '苔铃岛观察手册.docx';
    await documents(page, [{ name, body: await createCoverDocx({ normalFirst }) }]);
    await row(page, name).locator('.file-name').click();
    const doc = preview(page);
    const paragraph = text => doc.locator('section.docx p').filter({ hasText: text });
    const title = paragraph('苔铃岛自然观察社');
    const credit = paragraph('FERN-704');
    for (const line of [title, credit]) {
      await expect(line).toHaveCSS('text-align', 'center');
      await expect(line).toHaveCSS('text-indent', '0px');
    }
    const runs = title.locator('span').filter({ hasText: /苔铃岛|溪谷步道/ });
    await expect(runs).toHaveCount(2);
    for (const run of await runs.all()) {
      await expect(run).toHaveCSS('font-size', '16px');
      await expect(run).toHaveCSS('font-weight', '700');
      await expect(run).toHaveCSS('color', 'rgb(0, 0, 0)');
    }
    // Count actual lines, not runs. An oversized linked font wraps the first
    // run, while losing the explicit break joins the two runs on one line.
    expect(await runs.evaluateAll(spans => {
      const tops = new Set();
      for (const span of spans) {
        const range = document.createRange();
        range.selectNodeContents(span);
        for (const rect of range.getClientRects()) if (rect.width) tops.add(Math.round(rect.top));
      }
      return tops.size;
    })).toBe(2);

    const body = paragraph('清晨沿着溪水');
    await expect(body).toHaveCSS('text-align', 'left');
    await expect(body).toHaveCSS('text-indent', '48px');
    for (const run of [credit.locator('span'), body.locator('span')]) {
      await expect(run).toHaveCSS('font-size', '14px');
      await expect(run).toHaveCSS('color', 'rgb(51, 68, 85)');
    }
    const ink = doc.getByText('观察要点', { exact: true });
    await expect(ink).toHaveCSS('color', 'rgb(18, 52, 86)');
    expect(await ink.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(26 * 96 / 72, 2);
    const direct = doc.getByText('林间路线', { exact: true });
    await expect(direct).toHaveCSS('font-size', '20px');
    await expect(direct).toHaveCSS('color', 'rgb(170, 51, 0)');
  });
}

test('DOCX renders local formatted text, a table and a packaged PNG offline', async ({ page }) => {
  const name = '会议记录 #2 ? %20.DOCX';
  const { reads, external } = await documents(page, [{ name, body: await createDocx() }]);
  await row(page, name).locator('.file-name').click();
  await expect(modal(page)).toContainText(name);
  const doc = preview(page);
  await expect(doc.getByText('中文文档预览', { exact: true })).toHaveCSS('font-weight', '700');
  await expect(doc.getByText('本地读取 Word 文件，无需联网。')).toBeVisible();
  await expect(doc.locator('table td')).toHaveText(['项目', '数量', '文件', '12']);
  await expect(doc.locator('img')).toBeVisible();
  await expect.poll(() => doc.locator('img').evaluate(img => img.naturalWidth)).toBe(1);
  await expect(doc.locator('a[href]')).toHaveCount(0);
  await doc.getByText('外部链接').click();
  await expect(doc.getByText('中文文档预览')).toBeVisible();
  expect(reads).toEqual(['/work/' + name]);
  expect(external).toEqual([]);
  expect(await page.evaluate(() => fixture.calls.some(c => c.command.startsWith('plugin:opener|')))).toBe(false);
  await openButton(page).click();
  await expect.poll(() => page.evaluate(() => fixture.calls.find(c => c.command === 'plugin:opener|open_path')?.args.path))
    .toBe('/work/' + name);
  await modal(page).getByRole('button', { name: '×' }).click();
  await expect(modal(page)).toHaveCount(0);
});

test('a focused DOCX fits a narrow window and Escape closes the preview', async ({ page }) => {
  const name = '竖版.docx';
  await page.setViewportSize({ width: 900, height: 600 });
  await documents(page, [{ name, body: await createDocx() }]);
  await row(page, name).locator('.file-name').click();
  const doc = preview(page);
  const paper = doc.locator('section.docx');
  await expect(paper).toBeVisible();
  expect(await paper.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= window.innerWidth;
  })).toBe(true);
  await doc.getByText('中文文档预览').click();
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
});

test('unrelated WebView messages do not consume the DOCX listener on repeated opens', async ({ page }) => {
  await page.addInitScript(() => {
    if (window === parent) return;
    window.addEventListener('DOMContentLoaded', () => {
      window.dispatchEvent(new MessageEvent('message', { source: window, data: 'webview-init' }));
    });
  });
  const name = '连续预览.docx';
  await documents(page, [{ name, body: await createDocx() }]);
  for (let i = 0; i < 2; i++) {
    await row(page, name).locator('.file-name').click();
    await expect(preview(page).getByText('中文文档预览')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal(page)).toHaveCount(0);
  }
});

test('DOCX checks the expanded size before parsing large XML parts', async ({ page }) => {
  const name = '超大内容.docx';
  const zip = await JSZip.loadAsync(await createDocx());
  zip.file('word/extra.xml', Buffer.alloc(16 * 1024 * 1024 + 1, 32));
  const body = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await documents(page, [{ name, body }]);
  await row(page, name).locator('.file-name').click();
  await expect(modal(page).locator('.office-status')).toContainText('解压后过大');
  await expect(openButton(page)).toBeEnabled();
});

test.describe('Finder DOCX integration', () => {
  test.use({ macOS: true });
  test('a Finder request previews the exact local file and preserves selection', async ({ page }) => {
    const dir = '100% #中文 <x>';
    const file = '季度总结.docx';
    const { reads, external } = await documents(page, [{ name: file, body: await createDocx() }], '/home/' + dir);
    await page.evaluate(({ dir, file }) => {
      sessionStorage.setItem('fixture.finderRequests', JSON.stringify([{ root: fixture.cfg.roots[0], dir, file }]));
      fixture.emit('haystack:finder-open');
    }, { dir, file });
    await expect(preview(page).getByText('中文文档预览')).toBeVisible();
    await expect(activeTab(page)).toHaveText(dir);
    expect(reads).toEqual(['/home/' + dir + '/' + file]);
    expect(external).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(modal(page)).toHaveCount(0);
    await expect(row(page, file)).toHaveClass(/highlight/);
  });
});

test('an unreadable or corrupt DOCX explains the failure and keeps the system opener', async ({ page }) => {
  const files = [{ name: '损坏.docx', body: Buffer.from('broken package') }, { name: '已删除.docx' }];
  const { reads, external } = await documents(page, files);
  for (const { name } of files) {
    await row(page, name).locator('.file-name').click();
    const status = modal(page).locator('.office-status');
    await expect(status).toContainText(/无法|损坏|不支持|失败|错误|无效/);
    await expect(status).toBeVisible();
    await expect(openButton(page)).toBeEnabled();
    await page.keyboard.press('Escape');
  }
  expect(reads).toEqual(files.map(file => '/work/' + file.name));
  expect(external).toEqual([]);
});

test('DOCX larger than 32 MiB is rejected before requesting any file data', async ({ page }) => {
  const name = '超限.docx';
  const { reads } = await documents(page, [{ name, size: 32 * 1024 * 1024 + 1 }]);
  await row(page, name).locator('.file-name').click();
  await expect(modal(page).locator('.office-status')).toContainText(/32\s*Mi?B|过大|超过/);
  await expect(openButton(page)).toBeEnabled();
  expect(reads).toEqual([]);
});

test('legacy Word and PowerPoint files are identified as unsupported without a size warning', async ({ page }) => {
  const files = [{ name: '旧版.doc' }, { name: '演示.ppt' }];
  const { reads, external } = await documents(page, files);
  for (const { name } of files) {
    await row(page, name).locator('.file-name').click();
    await expect(modal(page)).toContainText(/不支持|暂不|无法预览|默认应用/);
    await expect(modal(page)).not.toContainText('文件过大');
    await expect(modal(page).locator('iframe')).toHaveCount(0);
    await expect(openButton(page)).toBeEnabled();
    await page.keyboard.press('Escape');
  }
  expect(reads).toEqual([]);
  expect(external).toEqual([]);
});
